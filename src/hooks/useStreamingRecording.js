import { useState, useRef, useCallback, useEffect } from 'react';
import { useModelStatus } from './useModelStatus';
import { convertText, useTranslation } from '../i18n';
import {
  resampleWithAntiAliasSync,
  float32ToInt16Pcm,
  int16PcmToBase64,
} from '../utils/audioResample.mjs';

/**
 * Two-Pass 串流語音輸入 Hook（路線 A 實驗性功能：語音輸入時即時字幕預覽）
 * - 第一階段：串流 Zipformer 邊講邊出草稿
 * - 第二階段：停頓或放開按鍵時自動以 SenseVoiceSmall / Paraformer + 個人詞庫精修定稿
 * - 全程使用選定麥克風與抗混疊 16kHz 降採樣，並同步投影到即時輔助字幕浮窗
 */
export const useStreamingRecording = () => {
  const { t } = useTranslation();
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isInitializing, setIsInitializing] = useState(false);
  const [error, setError] = useState(null);

  // partialText = 目前尚未定稿的草稿句；fullText = 已完成 Pass-2 精修的累積定稿
  const [partialText, setPartialText] = useState('');
  const [fullText, setFullText] = useState('');

  const streamRef = useRef(null);
  const audioContextRef = useRef(null);
  const processorRef = useRef(null);
  const sourceRef = useRef(null);
  const muteGainRef = useRef(null);

  const streamingActiveRef = useRef(false);
  const feedInFlightRef = useRef(false);
  const audioBufferRef = useRef([]);
  const sendIntervalRef = useRef(null);
  const micPermissionRef = useRef('unknown');

  const modelStatus = useModelStatus();

  useEffect(() => {
    const checkMicPermission = async () => {
      if (navigator.permissions) {
        try {
          const result = await navigator.permissions.query({ name: 'microphone' });
          micPermissionRef.current = result.state;
          result.onchange = () => {
            micPermissionRef.current = result.state;
          };
        } catch (_e) { /* ignore */ }
      }
    };
    checkMicPermission();
  }, []);

  const pushOverlayPreview = useCallback((payload) => {
    try {
      window.electronAPI?.pushDictationCaptionPreview?.(payload);
    } catch (_e) { /* ignore */ }
  }, []);

  const cleanup = useCallback(() => {
    if (sendIntervalRef.current) {
      clearInterval(sendIntervalRef.current);
      sendIntervalRef.current = null;
    }
    if (processorRef.current) {
      try { processorRef.current.disconnect(); } catch (_e) { /* ignore */ }
      processorRef.current = null;
    }
    if (muteGainRef.current) {
      try { muteGainRef.current.disconnect(); } catch (_e) { /* ignore */ }
      muteGainRef.current = null;
    }
    if (sourceRef.current) {
      try { sourceRef.current.disconnect(); } catch (_e) { /* ignore */ }
      sourceRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    audioBufferRef.current = [];
    streamingActiveRef.current = false;
    feedInFlightRef.current = false;
  }, []);

  const drainPendingChunks = useCallback(async (isFinal = false) => {
    if (!window.electronAPI || audioBufferRef.current.length === 0) return null;
    const chunks = audioBufferRef.current.splice(0, audioBufferRef.current.length);
    const totalLength = chunks.reduce((sum, arr) => sum + arr.length, 0);
    if (totalLength === 0) return null;

    const merged = new Int16Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    const b64 = int16PcmToBase64(merged);
    return await window.electronAPI.streamingFeed(b64, isFinal);
  }, []);

  const startStreaming = useCallback(async () => {
    try {
      setError(null);
      setPartialText('');
      setFullText('');
      setIsInitializing(true);

      if (!modelStatus.isReady) {
        if (modelStatus.isLoading) {
          throw new Error(t('errors.asrStarting'));
        } else {
          throw new Error(t('errors.asrNotReady'));
        }
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error(t('errors.browserNoRecording'));
      }

      if (micPermissionRef.current === 'granted') {
        setIsRecording(true);
      }

      // 尊重使用者在設定頁選擇的指定麥克風、模型與辨識語言（與標準錄音路徑一致）
      let savedDeviceId = 'default';
      let asrProfile = 'auto';
      let asrLanguage = 'auto';
      if (window.electronAPI?.getSetting) {
        try {
          savedDeviceId = (await window.electronAPI.getSetting('mic_device_id', 'default')) || 'default';
          const prof = await window.electronAPI.getSetting('asr_profile', 'standard');
          asrProfile = prof === 'sensevoice' ? 'sensevoice' : 'auto';
          asrLanguage = (await window.electronAPI.getSetting('asr_language', 'auto')) || 'auto';
        } catch (_e) { /* ignore */ }
      }

      const audioConstraints = {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };
      if (savedDeviceId && savedDeviceId !== 'default') {
        audioConstraints.deviceId = { ideal: savedDeviceId };
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      if (micPermissionRef.current !== 'granted') {
        micPermissionRef.current = 'granted';
        setIsRecording(true);
      }
      streamRef.current = stream;

      // 使用硬體原生採樣率（如 48kHz）搭配 FIR 抗混疊降採樣至 16kHz，避免強制 16kHz 產生高頻混疊失真
      const audioContext = new (window.AudioContext || window.webkitAudioContext)();
      audioContextRef.current = audioContext;
      const nativeRate = audioContext.sampleRate || 48000;

      const source = audioContext.createMediaStreamSource(stream);
      sourceRef.current = source;

      const processor = audioContext.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      // 靜音節點：避免 ScriptProcessor 接 destination 時放出任何回授微聲
      const muteGain = audioContext.createGain();
      muteGain.gain.value = 0;
      muteGainRef.current = muteGain;

      processor.onaudioprocess = (e) => {
        if (!streamingActiveRef.current) return;
        const inputData = e.inputBuffer.getChannelData(0);
        const downsampled = resampleWithAntiAliasSync(inputData, nativeRate, 16000);
        const pcm16 = float32ToInt16Pcm(downsampled);
        if (pcm16.length > 0) {
          audioBufferRef.current.push(pcm16);
        }
      };

      source.connect(processor);
      processor.connect(muteGain);
      muteGain.connect(audioContext.destination);

      if (window.electronAPI) {
        const startResult = await window.electronAPI.streamingStart({
          twoPass: true,
          allowVadOnly: true,
          refineProfile: asrProfile,
          language: asrLanguage,
        });
        if (!startResult.success) {
          throw new Error(startResult.error || t('errors.cannotStartStreamingSession'));
        }
      }

      streamingActiveRef.current = true;
      setIsInitializing(false);
      pushOverlayPreview({
        active: true,
        committedText: '',
        draftText: '',
      });

      sendIntervalRef.current = setInterval(async () => {
        if (!streamingActiveRef.current || feedInFlightRef.current || audioBufferRef.current.length === 0) {
          return;
        }
        feedInFlightRef.current = true;
        try {
          const result = await drainPendingChunks(false);
          if (result && result.success && streamingActiveRef.current) {
            let committed = result.full_text || '';
            let draft = result.draft_text ?? '';
            if (committed && window.electronAPI?.applyDictionary) {
              try {
                committed = (await window.electronAPI.applyDictionary(committed)) || committed;
              } catch (_e) { /* ignore */ }
            }
            if (draft && window.electronAPI?.applyDictionary) {
              try {
                draft = (await window.electronAPI.applyDictionary(draft)) || draft;
              } catch (_e) { /* ignore */ }
            }
            setFullText(committed);
            setPartialText(draft);
            pushOverlayPreview({
              active: true,
              committedText: committed,
              draftText: draft,
              rms: result.rms || 0,
            });
          }
        } catch (err) {
          console.error('Two-Pass 串流辨識錯誤:', err);
        } finally {
          feedInFlightRef.current = false;
        }
      }, 170);
    } catch (err) {
      setError(t('errors.cannotStartStreaming', { error: err.message }));
      setIsRecording(false);
      setIsInitializing(false);
      pushOverlayPreview({ active: false, committedText: '', draftText: '' });
      cleanup();
    }
  }, [modelStatus.isReady, modelStatus.isLoading, cleanup, drainPendingChunks, pushOverlayPreview, t]);

  const stopStreaming = useCallback(async () => {
    if (!streamingActiveRef.current) return;

    streamingActiveRef.current = false;
    setIsProcessing(true);

    try {
      // 等進行中的單次 feed 收尾
      let waitLoops = 0;
      while (feedInFlightRef.current && waitLoops < 20) {
        await new Promise((r) => setTimeout(r, 25));
        waitLoops += 1;
      }

      if (audioBufferRef.current.length > 0) {
        await drainPendingChunks(true);
      }

      if (window.electronAPI) {
        const endResult = await window.electronAPI.streamingEnd();

        if (endResult.success && endResult.final_text) {
          let finalText = endResult.final_text;

          const targetLang = await window.electronAPI.getSetting('language', 'zh-TW');
          const shouldConvert = await window.electronAPI.getSetting('convert_transcription', true);
          const asrLang = (await window.electronAPI.getSetting('asr_language', 'auto')) || 'auto';
          const isNonChineseAsr = ['en', 'ja', 'ko'].includes(asrLang);

          if (shouldConvert && targetLang === 'zh-CN' && !isNonChineseAsr) {
            finalText = convertText(finalText, 'zh-CN');
          } else {
            try {
              const guarded = await window.electronAPI.applyDictionary(finalText);
              if (guarded) finalText = guarded;
            } catch (_e) { /* ignore */ }
          }

          setFullText(finalText);
          setPartialText('');
          pushOverlayPreview({
            active: false,
            committedText: finalText,
            draftText: '',
            finalized: true,
          });

          if (window.onTranscriptionComplete) {
            window.onTranscriptionComplete({
              success: true,
              text: finalText,
              streaming: true,
            });
          }

          await window.electronAPI.saveTranscription({
            raw_text: finalText,
            text: finalText,
            confidence: 0,
            language: targetLang,
            duration: endResult.duration || 0,
            file_size: 0,
          });
        } else {
          pushOverlayPreview({ active: false, committedText: '', draftText: '' });
        }
      }
    } catch (err) {
      setError(t('errors.stopStreamingFailed', { error: err.message }));
      pushOverlayPreview({ active: false, committedText: '', draftText: '' });
    } finally {
      cleanup();
      setIsRecording(false);
      setIsProcessing(false);
    }
  }, [cleanup, drainPendingChunks, pushOverlayPreview, t]);

  const cancelStreaming = useCallback(() => {
    streamingActiveRef.current = false;
    cleanup();
    try { window.electronAPI?.streamingEnd?.(); } catch (_e) { /* ignore */ }
    pushOverlayPreview({ active: false, committedText: '', draftText: '' });
    setIsRecording(false);
    setIsProcessing(false);
    setPartialText('');
    setFullText('');
    setError(null);
  }, [cleanup, pushOverlayPreview]);

  useEffect(() => {
    return () => {
      cleanup();
    };
  }, [cleanup]);

  return {
    isRecording,
    isProcessing,
    isInitializing,
    error,
    partialText,
    fullText,
    startStreaming,
    stopStreaming,
    cancelStreaming,
  };
};
