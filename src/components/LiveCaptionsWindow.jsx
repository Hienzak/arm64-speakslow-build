import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Play,
  Square,
  Pause,
  RefreshCw,
  Copy,
  Download,
  Trash2,
  X,
  Lock,
  Unlock,
  ChevronDown,
  ChevronUp,
  Volume2,
  Mic,
  Monitor,
  Users,
  SlidersHorizontal,
  Check,
} from 'lucide-react';
import { useTranslation } from '../i18n';
import {
  resampleWithAntiAliasSync,
  float32ToInt16Pcm,
  int16PcmToBase64,
} from '../utils/audioResample.mjs';
import { buildSrtContent, buildTxtTranscript } from '../utils/srtFormatter.mjs';

const MIN_FONT_PX = 12;
const MAX_FONT_PX = 36;
const DEFAULT_FONT_PX = 19;
const LEGACY_FONT_MAP = { sm: 15, md: 19, lg: 24 };
const VALID_CAPTION_LANGS = ['auto', 'zh', 'en', 'ja', 'ko', 'yue'];
const VALID_SENSITIVITIES = ['sensitive', 'standard', 'strict'];

function clampFontPx(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return DEFAULT_FONT_PX;
  return Math.max(MIN_FONT_PX, Math.min(MAX_FONT_PX, Math.round(num)));
}

/**
 * 將同音源且時間相近的連續定稿合併為流式段落群組，讓文字自然吃滿整個視窗寬度並隨拉大視窗自動重新折行；
 * 只有在雙軌會議切換講者或間隔超過 8 秒時才另起新段。
 */
function groupSegmentsForFlow(segments) {
  const groups = [];
  for (const seg of segments) {
    const prev = groups[groups.length - 1];
    const sameSource = prev && (prev.source || '') === (seg.source || '');
    const gap = prev ? (Number(seg.start) || 0) - (Number(prev.lastEnd) || 0) : 999;
    if (sameSource && gap < 8) {
      prev.items.push(seg);
      prev.lastEnd = Number(seg.end) || prev.lastEnd;
    } else {
      groups.push({
        key: seg.id,
        source: seg.source || '',
        firstStart: Number(seg.start) || 0,
        lastEnd: Number(seg.end) || Number(seg.start) || 0,
        items: [seg],
      });
    }
  }
  return groups;
}

export default function LiveCaptionsWindow() {
  const { t } = useTranslation();

  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [sourceMode, setSourceMode] = useState('system'); // 'system' | 'app' | 'mic' | 'dual'
  const [apps, setApps] = useState([]);
  const [appsLoading, setAppsLoading] = useState(false);
  const [helperAvailable, setHelperAvailable] = useState(true);
  const [selectedPid, setSelectedPid] = useState(0);
  const [selectedAppName, setSelectedAppName] = useState('');

  const [segments, setSegments] = useState([]);
  const [drafts, setDrafts] = useState({ loopback: '', mic: '' });
  const [dictationPreview, setDictationPreview] = useState(null);
  const [rmsLevel, setRmsLevel] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedFlash, setCopiedFlash] = useState(false);

  const [dock, setDock] = useState('bottom'); // 'bottom' | 'top' | 'free'
  const [expanded, setExpanded] = useState(false);
  const [fontPx, setFontPx] = useState(DEFAULT_FONT_PX);
  const [showHistory, setShowHistory] = useState(true);
  const [captionLang, setCaptionLang] = useState('auto'); // 'auto' | 'zh' | 'en' | 'ja' | 'ko' | 'yue'
  const [sensitivity, setSensitivity] = useState('standard'); // 'sensitive' | 'standard' | 'strict'
  const [filterFillers, setFilterFillers] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selectedText, setSelectedText] = useState('');
  const [selectionCopiedFlash, setSelectionCopiedFlash] = useState(false);
  const [clickLocked, setClickLocked] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [pinnedToBottom, setPinnedToBottom] = useState(true);

  const [pass1Available, setPass1Available] = useState(true);
  const [streamingInstalled, setStreamingInstalled] = useState(true);
  const [downloadingPass1, setDownloadingPass1] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);

  const scrollRef = useRef(null);
  const rendererCleanupRef = useRef([]);
  const runningRef = useRef(false);
  const sourceModeRef = useRef('system');
  const selectedPidRef = useRef(0);
  const selectedAppNameRef = useRef('');
  const captionLangRef = useRef('auto');
  const sensitivityRef = useRef('standard');
  const filterFillersRef = useRef(true);
  const initializedRef = useRef(false);
  const pendingAutoStartRef = useRef(false);

  useEffect(() => { runningRef.current = running; }, [running]);
  useEffect(() => { sourceModeRef.current = sourceMode; }, [sourceMode]);
  useEffect(() => { selectedPidRef.current = selectedPid; }, [selectedPid]);
  useEffect(() => { selectedAppNameRef.current = selectedAppName; }, [selectedAppName]);
  useEffect(() => { captionLangRef.current = captionLang; }, [captionLang]);
  useEffect(() => { sensitivityRef.current = sensitivity; }, [sensitivity]);
  useEffect(() => { filterFillersRef.current = filterFillers; }, [filterFillers]);

  const stopRendererAudioStreams = useCallback(() => {
    for (const fn of rendererCleanupRef.current) {
      try { fn(); } catch (_e) { /* ignore */ }
    }
    rendererCleanupRef.current = [];
  }, []);

  const refreshApps = useCallback(async () => {
    if (!window.electronAPI?.listLiveCaptionApps) return [];
    setAppsLoading(true);
    try {
      const res = await window.electronAPI.listLiveCaptionApps();
      if (res) {
        setHelperAvailable(res.helperAvailable !== false);
        const list = Array.isArray(res.apps) ? res.apps : [];
        setApps(list);
        const curPid = selectedPidRef.current;
        const stillExists = curPid && list.some((a) => a.pid === curPid);
        if (!stillExists && list.length > 0) {
          const playing = list.find((a) => a.isPlaying) || list[0];
          setSelectedPid(playing.pid);
          setSelectedAppName(playing.name || playing.exe);
          selectedPidRef.current = playing.pid;
          selectedAppNameRef.current = playing.name || playing.exe;
        } else if (!stillExists && list.length === 0) {
          setSelectedPid(0);
          setSelectedAppName('');
          selectedPidRef.current = 0;
          selectedAppNameRef.current = '';
        }
        return list;
      }
      return [];
    } catch (_e) {
      return [];
    } finally {
      setAppsLoading(false);
    }
  }, []);

  // 建立渲染端音訊管線（麥克風 或 無原生 helper 時的 DisplayMedia 系統音訊後備）
  const attachRendererStream = useCallback((mediaStream, channel) => {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const nativeRate = audioCtx.sampleRate || 48000;
    const src = audioCtx.createMediaStreamSource(mediaStream);
    const proc = audioCtx.createScriptProcessor(4096, 1, 1);
    const mute = audioCtx.createGain();
    mute.gain.value = 0;

    let bucket = [];
    proc.onaudioprocess = (e) => {
      const ch0 = e.inputBuffer.getChannelData(0);
      const down = resampleWithAntiAliasSync(ch0, nativeRate, 16000);
      const pcm = float32ToInt16Pcm(down);
      if (pcm.length > 0) bucket.push(pcm);
    };

    src.connect(proc);
    proc.connect(mute);
    mute.connect(audioCtx.destination);

    const timer = setInterval(() => {
      if (bucket.length === 0) return;
      const chunks = bucket.splice(0, bucket.length);
      const total = chunks.reduce((s, a) => s + a.length, 0);
      if (total === 0) return;
      const merged = new Int16Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.length;
      }
      const b64 = int16PcmToBase64(merged);
      window.electronAPI?.feedLiveCaptionsAudio?.(channel, b64).catch(() => {});
    }, 180);

    rendererCleanupRef.current.push(() => {
      clearInterval(timer);
      try { proc.disconnect(); } catch (_e) { /* ignore */ }
      try { mute.disconnect(); } catch (_e) { /* ignore */ }
      try { src.disconnect(); } catch (_e) { /* ignore */ }
      audioCtx.close().catch(() => {});
      mediaStream.getTracks().forEach((tr) => tr.stop());
    });
  }, []);

  const handleStart = useCallback(async (overrideMode = null, overridePid = null, overrideAppName = null, opts = {}) => {
    setErrorMsg('');
    stopRendererAudioStreams();

    let mode = overrideMode || sourceModeRef.current || 'system';
    let pid = overridePid !== null ? overridePid : selectedPidRef.current;
    let appName = overrideAppName !== null ? overrideAppName : selectedAppNameRef.current;

    // 自動啟動時，若先前選「指定軟體」但該軟體目前已關閉，自動切回「全系統聲音」以免卡住
    if (mode === 'app' && !pid) {
      if (opts.fallbackToSystem) {
        mode = 'system';
        setSourceMode('system');
        sourceModeRef.current = 'system';
      } else {
        setErrorMsg(t('liveCaptions.selectAppPrompt'));
        return;
      }
    }

    let asrProfile = 'auto';
    try {
      const savedProf = await window.electronAPI?.getSetting?.('asr_profile', 'standard');
      if (savedProf === 'sensevoice') asrProfile = 'sensevoice';
    } catch (_e) { /* ignore */ }

    const lang = opts.language || captionLangRef.current || 'auto';
    const sens = opts.sensitivity || sensitivityRef.current || 'standard';
    const fillers = opts.filterFillers !== undefined ? opts.filterFillers : filterFillersRef.current;

    const res = await window.electronAPI?.startLiveCaptions?.({
      sourceMode: mode,
      targetPid: mode === 'system' ? 0 : pid,
      targetAppName: mode === 'system' ? '' : appName,
      refineProfile: asrProfile,
      language: lang,
      sensitivity: sens,
      filterFillers: fillers,
    });

    if (!res || !res.success) {
      setErrorMsg(res?.error || t('liveCaptions.startFailed'));
      return;
    }

    try {
      if (res.useRendererSystemLoopback) {
        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
        displayStream.getVideoTracks().forEach((tr) => tr.stop());
        if (displayStream.getAudioTracks().length === 0) {
          throw new Error(t('liveCaptions.noLoopbackTrack'));
        }
        attachRendererStream(displayStream, 'loopback');
      }

      if (res.needsMicInRenderer) {
        const savedMic = (await window.electronAPI?.getSetting?.('mic_device_id', 'default')) || 'default';
        const constraints = {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        };
        if (savedMic !== 'default') {
          constraints.deviceId = { ideal: savedMic };
        }
        const micStream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
        attachRendererStream(micStream, 'mic');
      }
    } catch (err) {
      setErrorMsg(err.message || t('liveCaptions.audioAccessFailed'));
      await window.electronAPI?.stopLiveCaptions?.();
      stopRendererAudioStreams();
    }
  }, [attachRendererStream, stopRendererAudioStreams, t]);

  const triggerAutoStartIfIdle = useCallback(async () => {
    if (runningRef.current) return;
    await refreshApps();
    if (!runningRef.current) {
      await handleStart(null, null, null, { fallbackToSystem: true });
    }
  }, [refreshApps, handleStart]);

  // 初始化讀取設定、狀態、軟體清單與串流草稿模型狀態
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const savedFontPx = await window.electronAPI?.getSetting?.('live_captions_font_px', null);
        if (mounted) {
          if (savedFontPx != null && Number.isFinite(Number(savedFontPx))) {
            setFontPx(clampFontPx(savedFontPx));
          } else {
            const legacySize = await window.electronAPI?.getSetting?.('live_captions_font_size', 'md');
            setFontPx(LEGACY_FONT_MAP[legacySize] || DEFAULT_FONT_PX);
          }
        }

        const savedShowHistory = await window.electronAPI?.getSetting?.('live_captions_show_history', true);
        if (mounted) setShowHistory(savedShowHistory !== false);

        const savedCaptionLang = await window.electronAPI?.getSetting?.('live_captions_language', null);
        const globalAsrLang = await window.electronAPI?.getSetting?.('asr_language', 'auto');
        const resolvedLang = VALID_CAPTION_LANGS.includes(savedCaptionLang)
          ? savedCaptionLang
          : (VALID_CAPTION_LANGS.includes(globalAsrLang) ? globalAsrLang : 'auto');
        if (mounted) {
          setCaptionLang(resolvedLang);
          captionLangRef.current = resolvedLang;
        }

        const savedSens = await window.electronAPI?.getSetting?.('live_captions_sensitivity', 'standard');
        if (mounted && VALID_SENSITIVITIES.includes(savedSens)) {
          setSensitivity(savedSens);
          sensitivityRef.current = savedSens;
        }

        const savedFilterFillers = await window.electronAPI?.getSetting?.('live_captions_filter_fillers', true);
        if (mounted) {
          const ff = savedFilterFillers !== false;
          setFilterFillers(ff);
          filterFillersRef.current = ff;
        }

        const savedMode = await window.electronAPI?.getSetting?.('live_captions_source_mode', 'system');
        if (mounted && ['system', 'app', 'mic', 'dual'].includes(savedMode)) {
          setSourceMode(savedMode);
          sourceModeRef.current = savedMode;
        }

        const st = await window.electronAPI?.getLiveCaptionsState?.();
        if (mounted && st?.success) {
          if (st.dock) {
            setDock(st.dock.dock || 'bottom');
            setExpanded(Boolean(st.dock.expanded));
          }
          if (st.state) {
            setRunning(Boolean(st.state.running));
            runningRef.current = Boolean(st.state.running);
            setPaused(Boolean(st.state.paused));
            setHelperAvailable(st.state.helperAvailable !== false);
            setSegments(st.state.segments || []);
            setDrafts(st.state.drafts || { loopback: '', mic: '' });
            setPass1Available(Boolean(st.state.pass1Available));
          }
        }

        const streamCheck = await window.electronAPI?.checkStreamingModelFiles?.();
        if (mounted && streamCheck?.success) {
          setStreamingInstalled(Boolean(streamCheck.models_downloaded));
        }
      } catch (_e) { /* ignore */ }

      if (mounted) {
        await refreshApps();
        initializedRef.current = true;
        if (pendingAutoStartRef.current) {
          pendingAutoStartRef.current = false;
          triggerAutoStartIfIdle();
        }
      }
    })();

    return () => {
      mounted = false;
      stopRendererAudioStreams();
    };
  }, [refreshApps, stopRendererAudioStreams, triggerAutoStartIfIdle]);

  // 監聽後端字幕事件、主行程懸浮偵測、開啟自動開跑與路線 A 聽寫預覽
  useEffect(() => {
    const offEvent = window.electronAPI?.onLiveCaptionsEvent?.((payload) => {
      if (!payload) return;
      if (payload.state) {
        setRunning(Boolean(payload.state.running));
        runningRef.current = Boolean(payload.state.running);
        setPaused(Boolean(payload.state.paused));
        setSegments(payload.state.segments || []);
        setDrafts(payload.state.drafts || { loopback: '', mic: '' });
        setPass1Available(Boolean(payload.state.pass1Available));
      }
      if (typeof payload.rms === 'number') {
        setRmsLevel(Math.min(1, payload.rms * 14));
      }
      if (payload.type === 'error' && payload.error) {
        setErrorMsg(payload.error);
      }
      if (payload.type === 'stopped') {
        stopRendererAudioStreams();
        setRmsLevel(0);
      }
    });

    const offDictation = window.electronAPI?.onLiveCaptionsDictationPreview?.((payload) => {
      if (!payload) return;
      if (payload.active) {
        setDictationPreview({
          committedText: payload.committedText || '',
          draftText: payload.draftText || '',
        });
        if (typeof payload.rms === 'number') {
          setRmsLevel(Math.min(1, payload.rms * 14));
        }
      } else {
        setRmsLevel(0);
        if (payload.finalized && payload.committedText) {
          setDictationPreview({
            committedText: payload.committedText,
            draftText: '',
            done: true,
          });
          setTimeout(() => {
            setDictationPreview((cur) => (cur?.done ? null : cur));
          }, 1800);
        } else {
          setDictationPreview(null);
        }
      }
    });

    const offHover = window.electronAPI?.onLiveCaptionsHover?.((hovered) => {
      setIsHovered(Boolean(hovered));
    });

    const offAutoStart = window.electronAPI?.onLiveCaptionsAutoStart?.(() => {
      if (initializedRef.current) {
        triggerAutoStartIfIdle();
      } else {
        pendingAutoStartRef.current = true;
      }
    });

    const offDl = window.electronAPI?.onStreamingModelDownloadProgress?.((p) => {
      if (typeof p?.progress === 'number') {
        setDownloadProgress(Math.round(p.progress));
      }
    });

    return () => {
      if (offEvent) offEvent();
      if (offDictation) offDictation();
      if (offHover) offHover();
      if (offAutoStart) offAutoStart();
      if (offDl) offDl();
    };
  }, [stopRendererAudioStreams, triggerAutoStartIfIdle]);

  // 追蹤使用者是否主動往上捲動回看舊紀錄
  const handleCaptionScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setPinnedToBottom(distanceFromBottom < 36);
  }, []);

  // 追蹤字幕文字選取，支援 Ctrl+C、右鍵立即複製與浮動複製鈕
  const syncSelectionState = useCallback(() => {
    const sel = window.getSelection?.();
    const txt = (sel ? sel.toString() : '').trim();
    if (txt && scrollRef.current && sel?.anchorNode && scrollRef.current.contains(sel.anchorNode)) {
      setSelectedText(txt);
    } else {
      setSelectedText('');
    }
  }, []);

  const copySelectedCaptionText = useCallback(async (explicitText = null) => {
    const txt = (explicitText ?? window.getSelection?.()?.toString() ?? selectedText).trim();
    if (!txt) return false;
    try {
      await window.electronAPI?.copyText?.(txt);
    } catch (_e) {
      try { await navigator.clipboard?.writeText?.(txt); } catch (_err) { /* ignore */ }
    }
    setSelectionCopiedFlash(true);
    setTimeout(() => setSelectionCopiedFlash(false), 1400);
    return true;
  }, [selectedText]);

  useEffect(() => {
    const onSelChange = () => syncSelectionState();
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        const txt = (window.getSelection?.()?.toString() || '').trim();
        if (txt) {
          e.preventDefault();
          copySelectedCaptionText(txt);
        }
      }
    };
    document.addEventListener('selectionchange', onSelChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('selectionchange', onSelChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [syncSelectionState, copySelectedCaptionText]);

  // 新句子進入時，若使用者停在底部（或隱藏歷史）就自動捲到最新字幕
  useEffect(() => {
    if ((pinnedToBottom || !showHistory) && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [segments, drafts, dictationPreview, expanded, pinnedToBottom, showHistory]);

  const handleStop = useCallback(async () => {
    stopRendererAudioStreams();
    await window.electronAPI?.stopLiveCaptions?.();
  }, [stopRendererAudioStreams]);

  const handleTogglePause = useCallback(async () => {
    await window.electronAPI?.pauseLiveCaptions?.(!paused);
  }, [paused]);

  const handleSourceModeChange = useCallback(async (nextMode) => {
    setSourceMode(nextMode);
    sourceModeRef.current = nextMode;
    setErrorMsg('');
    window.electronAPI?.setSetting?.('live_captions_source_mode', nextMode).catch(() => {});
    if (nextMode === 'app' || nextMode === 'dual') {
      await refreshApps();
    }
    if (runningRef.current) {
      if (nextMode === 'app' && !selectedPidRef.current) {
        await handleStop();
      } else {
        await handleStart(nextMode, selectedPidRef.current, selectedAppNameRef.current);
      }
    }
  }, [refreshApps, handleStart, handleStop]);

  const handleAppSelect = useCallback(async (e) => {
    const pid = Number(e.target.value) || 0;
    const found = apps.find((a) => a.pid === pid);
    const name = found ? (found.name || found.exe) : '';
    setSelectedPid(pid);
    setSelectedAppName(name);
    selectedPidRef.current = pid;
    selectedAppNameRef.current = name;
    if (runningRef.current && (sourceModeRef.current === 'app' || sourceModeRef.current === 'dual')) {
      if (sourceModeRef.current === 'app' && !pid) return;
      await handleStart(sourceModeRef.current, pid, name);
    }
  }, [apps, handleStart]);

  const handleDockChange = useCallback(async (nextDock) => {
    setDock(nextDock);
    await window.electronAPI?.setLiveCaptionsDock?.(nextDock);
  }, []);

  const handleToggleExpand = useCallback(async () => {
    const next = !expanded;
    setExpanded(next);
    setPinnedToBottom(true);
    await window.electronAPI?.setLiveCaptionsExpanded?.(next);
  }, [expanded]);

  const handleFontPxChange = useCallback((nextVal) => {
    const clamped = clampFontPx(nextVal);
    setFontPx(clamped);
    window.electronAPI?.setSetting?.('live_captions_font_px', clamped).catch(() => {});
  }, []);

  const handleToggleShowHistory = useCallback((checked) => {
    const next = Boolean(checked);
    setShowHistory(next);
    if (!next) {
      setPinnedToBottom(true);
    }
    window.electronAPI?.setSetting?.('live_captions_show_history', next).catch(() => {});
  }, []);

  const handleLanguageChange = useCallback(async (nextLang) => {
    if (!VALID_CAPTION_LANGS.includes(nextLang)) return;
    setCaptionLang(nextLang);
    captionLangRef.current = nextLang;
    window.electronAPI?.setSetting?.('live_captions_language', nextLang).catch(() => {});
    if (runningRef.current) {
      await handleStart(sourceModeRef.current, selectedPidRef.current, selectedAppNameRef.current, {
        language: nextLang,
      });
    }
  }, [handleStart]);

  const handleSensitivityChange = useCallback(async (nextSens) => {
    if (!VALID_SENSITIVITIES.includes(nextSens)) return;
    setSensitivity(nextSens);
    sensitivityRef.current = nextSens;
    window.electronAPI?.setSetting?.('live_captions_sensitivity', nextSens).catch(() => {});
    if (runningRef.current) {
      await handleStart(sourceModeRef.current, selectedPidRef.current, selectedAppNameRef.current, {
        sensitivity: nextSens,
      });
    }
  }, [handleStart]);

  const handleFilterFillersChange = useCallback(async (nextVal) => {
    const next = Boolean(nextVal);
    setFilterFillers(next);
    filterFillersRef.current = next;
    window.electronAPI?.setSetting?.('live_captions_filter_fillers', next).catch(() => {});
    if (runningRef.current) {
      await handleStart(sourceModeRef.current, selectedPidRef.current, selectedAppNameRef.current, {
        filterFillers: next,
      });
    }
  }, [handleStart]);

  const handleToggleLock = useCallback(async (nextLocked) => {
    setClickLocked(nextLocked);
    if (nextLocked) setSettingsOpen(false);
    await window.electronAPI?.setLiveCaptionsIgnoreMouse?.(nextLocked, true);
  }, []);

  const handleCopyAll = useCallback(async () => {
    const txt = buildTxtTranscript(segments, { includeTimestamps: false, includeSource: sourceMode === 'dual' });
    const draftTail = [drafts.loopback, drafts.mic].filter(Boolean).join(' ');
    const full = [txt.trim(), draftTail].filter(Boolean).join('\n');
    if (!full) return;
    await window.electronAPI?.copyText?.(full);
    setCopiedFlash(true);
    setTimeout(() => setCopiedFlash(false), 1400);
  }, [segments, drafts, sourceMode]);

  const handleExport = useCallback(async (format) => {
    if (segments.length === 0) return;
    const content = format === 'srt'
      ? buildSrtContent(segments, { includeSource: sourceMode === 'dual' })
      : buildTxtTranscript(segments, { includeTimestamps: true, includeSource: true });
    await window.electronAPI?.saveLiveCaptionsFile?.({ content, format });
  }, [segments, sourceMode]);

  const handleDownloadStreamingDraftModel = useCallback(async () => {
    if (downloadingPass1) return;
    setDownloadingPass1(true);
    setDownloadProgress(0);
    try {
      const res = await window.electronAPI?.downloadStreamingModel?.();
      if (res?.success) {
        setStreamingInstalled(true);
        await window.electronAPI?.preloadStreamingModel?.();
        if (runningRef.current) {
          await handleStart();
        }
      } else if (res?.error) {
        setErrorMsg(res.error);
      }
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setDownloadingPass1(false);
    }
  }, [downloadingPass1, handleStart]);

  const handleClose = useCallback(async () => {
    stopRendererAudioStreams();
    await window.electronAPI?.closeLiveCaptions?.();
  }, [stopRendererAudioStreams]);

  // 隱藏歷史時僅顯示最新 1 句定稿＋即時草稿（背景仍完整保留 2500 句供匯出或重新勾選）；
  // 開啟歷史時精簡模式可往上捲看最近 200 句、展開歷史顯示全部 2500 句。
  const visibleSegments = useMemo(() => {
    if (!showHistory) return segments.slice(-1);
    return expanded ? segments : segments.slice(-200);
  }, [showHistory, expanded, segments]);

  const flowedGroups = useMemo(
    () => groupSegmentsForFlow(visibleSegments),
    [visibleSegments]
  );

  const activeDrafts = [
    drafts.loopback
      ? {
          key: 'lb',
          label: sourceMode === 'dual' ? (selectedAppName || t('liveCaptions.computerLabel')) : '',
          text: drafts.loopback,
        }
      : null,
    drafts.mic
      ? {
          key: 'mic',
          label: sourceMode === 'dual' ? t('liveCaptions.meLabel') : '',
          text: drafts.mic,
        }
      : null,
  ].filter(Boolean);

  const hasContent = Boolean(dictationPreview) || visibleSegments.length > 0 || activeDrafts.length > 0;
  // 控制列顯示條件：滑鼠懸浮、設定彈窗開啟、待機空白或有錯誤時顯示；滑鼠離開即自動收合
  const showFullControls = !clickLocked && (isHovered || settingsOpen || (!running && !hasContent) || Boolean(errorMsg));
  // 鎖定狀態下，只在滑鼠懸浮於視窗上時才浮出右上角極簡解鎖膠囊，滑鼠一移開立刻完全消失
  const showLockedUnlockPill = clickLocked && isHovered;

  return (
    <div
      className="w-screen h-screen p-1.5 select-none overflow-hidden"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <div className="relative w-full h-full rounded-2xl bg-neutral-950/86 backdrop-blur-md text-neutral-100 border border-white/12 shadow-[0_12px_36px_rgba(0,0,0,0.55)] flex flex-col overflow-hidden">
        {/* 互動鎖定且滑鼠懸浮時：僅於右上角浮出精簡解鎖膠囊，滑鼠離開立即完全隱藏 */}
        {showLockedUnlockPill && (
          <div className="absolute top-2 right-2.5 z-30">
            <button
              type="button"
              onMouseEnter={() => window.electronAPI?.setLiveCaptionsIgnoreMouse?.(false, true)}
              onMouseLeave={() => {
                if (clickLocked) window.electronAPI?.setLiveCaptionsIgnoreMouse?.(true, true);
              }}
              onClick={() => handleToggleLock(false)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-neutral-900/95 text-amber-300 border border-amber-400/50 hover:bg-amber-500/25 shadow-lg text-[11px] font-medium transition-colors cursor-pointer"
            >
              <Unlock className="w-3 h-3" />
              {t('liveCaptions.unlockBtn')}
            </button>
          </div>
        )}

        {/* 頂部精簡控制列：滑鼠離開自動收合消失，將 100% 視窗面積留給字幕 */}
        <div
          className={`shrink-0 overflow-hidden transition-all duration-150 ${
            showFullControls
              ? 'max-h-40 opacity-100 px-3 py-1.5 bg-white/[0.04] border-b border-white/10'
              : 'max-h-0 opacity-0 px-3 py-0 border-b-0 pointer-events-none'
          }`}
          style={{ WebkitAppRegion: clickLocked ? 'no-drag' : 'drag' }}
        >
          <div className="flex items-center justify-between gap-2 text-xs flex-wrap">
            {/* 左側：播放/暫停/停止 + 音源選擇 + 軟體選單 */}
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap" style={{ WebkitAppRegion: 'no-drag' }}>
              {!running ? (
                <button
                  type="button"
                  onClick={() => handleStart()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium transition-colors"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>{t('liveCaptions.start')}</span>
                </button>
              ) : (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleTogglePause}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg font-medium transition-colors ${
                      paused
                        ? 'bg-amber-500/25 text-amber-300 hover:bg-amber-500/35'
                        : 'bg-white/10 text-neutral-200 hover:bg-white/15'
                    }`}
                    title={paused ? t('liveCaptions.resume') : t('liveCaptions.pause')}
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>{paused ? t('liveCaptions.resume') : t('liveCaptions.pause')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleStop}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white font-medium transition-colors"
                    title={t('liveCaptions.stop')}
                  >
                    <Square className="w-3 h-3 fill-current" />
                  </button>
                </div>
              )}

              {/* 音量小指示條 */}
              {running && !paused && (
                <div className="w-7 h-1.5 bg-white/10 rounded-full overflow-hidden" title="Audio Level">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-100"
                    style={{ width: `${Math.max(8, Math.round(rmsLevel * 100))}%` }}
                  />
                </div>
              )}

              {/* 四種音源切換膠囊 */}
              <div className="inline-flex items-center rounded-lg bg-white/[0.06] p-0.5 border border-white/10">
                {[
                  { id: 'system', icon: Volume2, label: t('liveCaptions.sourceSystem') },
                  { id: 'app', icon: Monitor, label: t('liveCaptions.sourceApp') },
                  { id: 'mic', icon: Mic, label: t('liveCaptions.sourceMic') },
                  { id: 'dual', icon: Users, label: t('liveCaptions.sourceDual') },
                ].map(({ id, icon: Icon, label }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleSourceModeChange(id)}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] transition-colors ${
                      sourceMode === id
                        ? 'bg-sky-500/85 text-white font-medium'
                        : 'text-neutral-300 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-3 h-3" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              {/* 指定單一軟體下拉選單 */}
              {(sourceMode === 'app' || sourceMode === 'dual') && (
                <div className="inline-flex items-center gap-1">
                  <select
                    value={String(selectedPid || 0)}
                    onChange={handleAppSelect}
                    disabled={!helperAvailable}
                    className="max-w-[200px] px-2 py-0.5 rounded-md bg-neutral-900 text-neutral-100 border border-white/15 text-[11px] focus:outline-none focus:border-sky-400"
                  >
                    {sourceMode === 'dual' && (
                      <option value="0">{t('liveCaptions.allSystemAudioOption')}</option>
                    )}
                    {sourceMode === 'app' && !selectedPid && (
                      <option value="0">{t('liveCaptions.chooseAppOption')}</option>
                    )}
                    {apps.map((app) => {
                      const badge = app.isPlaying ? `[${t('liveCaptions.playingBadge')}] ` : '';
                      const sub = app.windowTitle ? ` — ${app.windowTitle.slice(0, 20)}` : '';
                      return (
                        <option key={app.pid} value={String(app.pid)}>
                          {`${badge}${app.name || app.exe}${sub}`}
                        </option>
                      );
                    })}
                  </select>
                  <button
                    type="button"
                    onClick={refreshApps}
                    title={t('liveCaptions.refreshApps')}
                    className="p-1 rounded-md text-neutral-300 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    <RefreshCw className={`w-3 h-3 ${appsLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              )}
              {/* 辨識語言快選下拉（避免 Discord 語音誤判日韓語） */}
              <select
                value={captionLang}
                onChange={(e) => handleLanguageChange(e.target.value)}
                title={t('liveCaptions.langTooltip')}
                className="px-1.5 py-0.5 rounded-md bg-neutral-900 text-neutral-100 border border-white/15 text-[11px] focus:outline-none focus:border-sky-400"
              >
                <option value="auto">{t('liveCaptions.langAuto')}</option>
                <option value="zh">{t('liveCaptions.langZh')}</option>
                <option value="en">{t('liveCaptions.langEn')}</option>
                <option value="ja">{t('liveCaptions.langJa')}</option>
                <option value="ko">{t('liveCaptions.langKo')}</option>
                <option value="yue">{t('liveCaptions.langYue')}</option>
              </select>

              {/* 是否顯示歷史字幕核取方塊 */}
              <label
                title={t('liveCaptions.showHistoryTooltip')}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white/[0.06] hover:bg-white/12 border border-white/10 text-[11px] text-neutral-200 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={showHistory}
                  onChange={(e) => handleToggleShowHistory(e.target.checked)}
                  className="w-3 h-3 rounded accent-sky-500 cursor-pointer"
                />
                <span>{t('liveCaptions.showHistory')}</span>
              </label>
            </div>

            {/* 右側：停靠位置、細調字級、進階收音設定、展開歷史、穿透鎖、匯出與關閉 */}
            <div className="flex items-center gap-1 shrink-0" style={{ WebkitAppRegion: 'no-drag' }}>
              <div className="inline-flex items-center rounded-md bg-white/[0.06] p-0.5 border border-white/10 text-[11px]">
                {[
                  { id: 'top', label: t('liveCaptions.dockTop') },
                  { id: 'bottom', label: t('liveCaptions.dockBottom') },
                  { id: 'free', label: t('liveCaptions.dockFree') },
                ].map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => handleDockChange(d.id)}
                    className={`px-1.5 py-0.5 rounded transition-colors ${
                      dock === d.id
                        ? 'bg-white/20 text-white font-medium'
                        : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>

              {/* 像素級字體大小微調（12px–36px，每次 ±1px） */}
              <div
                className="inline-flex items-center rounded-md bg-white/[0.06] border border-white/10 text-[11px]"
                title={t('liveCaptions.fontSizeTooltip')}
              >
                <button
                  type="button"
                  onClick={() => handleFontPxChange(fontPx - 1)}
                  disabled={fontPx <= MIN_FONT_PX}
                  title={t('liveCaptions.fontDecrease')}
                  className="px-1.5 py-0.5 text-neutral-200 hover:bg-white/15 rounded-l-md disabled:opacity-35"
                >
                  A-
                </button>
                <span className="px-1 text-[10px] font-mono text-neutral-300 tabular-nums select-none">
                  {fontPx}px
                </span>
                <button
                  type="button"
                  onClick={() => handleFontPxChange(fontPx + 1)}
                  disabled={fontPx >= MAX_FONT_PX}
                  title={t('liveCaptions.fontIncrease')}
                  className="px-1.5 py-0.5 text-neutral-200 hover:bg-white/15 rounded-r-md disabled:opacity-35"
                >
                  A+
                </button>
              </div>

              {/* 進階收音設定彈窗鈕（靈敏度三檔 / 語氣詞過濾 / 字級滑桿） */}
              <button
                type="button"
                onClick={() => setSettingsOpen((v) => !v)}
                title={t('liveCaptions.captionSettings')}
                className={`p-1 rounded-md transition-colors ${
                  settingsOpen
                    ? 'bg-sky-500/30 text-sky-200'
                    : 'text-neutral-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleToggleExpand}
                title={expanded ? t('liveCaptions.collapseHistory') : t('liveCaptions.expandHistory')}
                className="p-1 rounded-md text-neutral-300 hover:text-white hover:bg-white/10"
              >
                {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                onClick={() => handleToggleLock(true)}
                title={t('liveCaptions.lockClickThrough')}
                className="p-1 rounded-md text-neutral-300 hover:text-amber-300 hover:bg-white/10"
              >
                <Lock className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleCopyAll}
                disabled={segments.length === 0 && !drafts.loopback && !drafts.mic}
                title={t('liveCaptions.copyAll')}
                className={`p-1 rounded-md transition-colors ${
                  copiedFlash
                    ? 'text-emerald-400'
                    : 'text-neutral-300 hover:text-white hover:bg-white/10 disabled:opacity-35'
                }`}
              >
                <Copy className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => handleExport('txt')}
                disabled={segments.length === 0}
                title={t('liveCaptions.exportTxt')}
                className="px-1.5 py-0.5 rounded-md text-[11px] text-neutral-300 hover:text-white hover:bg-white/10 disabled:opacity-35"
              >
                TXT
              </button>

              <button
                type="button"
                onClick={() => handleExport('srt')}
                disabled={segments.length === 0}
                title={t('liveCaptions.exportSrt')}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] text-sky-300 hover:text-sky-200 hover:bg-sky-500/15 disabled:opacity-35"
              >
                <Download className="w-3 h-3" />
                SRT
              </button>

              <button
                type="button"
                onClick={() => window.electronAPI?.clearLiveCaptions?.()}
                disabled={segments.length === 0}
                title={t('liveCaptions.clear')}
                className="p-1 rounded-md text-neutral-400 hover:text-rose-300 hover:bg-white/10 disabled:opacity-35"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleClose}
                title={t('liveCaptions.close')}
                className="p-1 rounded-md text-neutral-400 hover:text-rose-400 hover:bg-rose-500/15"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* 輕量版未下載 70MB 串流草稿模型時的非阻斷提示條（僅在滑鼠懸浮時顯示，平時不擋字幕） */}
        {!streamingInstalled && !pass1Available && showFullControls && (
          <div className="flex items-center justify-between gap-2 px-3 py-1 bg-sky-500/15 border-b border-sky-400/20 text-[11px] text-sky-200 shrink-0">
            <span>
              {downloadingPass1
                ? t('liveCaptions.downloadingDraftModel', { progress: downloadProgress })
                : t('liveCaptions.draftModelOptionalHint')}
            </span>
            {!downloadingPass1 && (
              <button
                type="button"
                onClick={handleDownloadStreamingDraftModel}
                className="px-2 py-0.5 rounded bg-sky-500 hover:bg-sky-400 text-white font-medium shrink-0"
              >
                {t('liveCaptions.downloadDraftModelBtn')}
              </button>
            )}
          </div>
        )}

        {/* 進階字幕設定列：收音靈敏度三檔、語氣詞過濾開關與精細字體滑桿 */}
        {settingsOpen && !clickLocked && (
          <div
            className="shrink-0 px-3 py-2 bg-neutral-900/95 border-b border-white/12 text-[11px] text-neutral-200 flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
            style={{ WebkitAppRegion: 'no-drag' }}
          >
            {/* 收音靈敏度三檔 */}
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-neutral-400 font-medium">{t('liveCaptions.sensitivityLabel')}:</span>
              <div className="inline-flex items-center rounded-md bg-white/[0.06] p-0.5 border border-white/10">
                {[
                  { id: 'sensitive', label: t('liveCaptions.sensitivitySensitive') },
                  { id: 'standard', label: t('liveCaptions.sensitivityStandard') },
                  { id: 'strict', label: t('liveCaptions.sensitivityStrict') },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSensitivityChange(opt.id)}
                    className={`px-2 py-0.5 rounded transition-colors ${
                      sensitivity === opt.id
                        ? 'bg-sky-500/85 text-white font-medium'
                        : 'text-neutral-300 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <span className="text-[10px] text-neutral-400 hidden sm:inline">
                {t('liveCaptions.sensitivityHint')}
              </span>
            </div>

            {/* 語氣詞過濾 + 細調字體滑桿 */}
            <div className="flex items-center gap-3 flex-wrap">
              <label
                title={t('liveCaptions.filterFillersDesc')}
                className="inline-flex items-center gap-1.5 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={filterFillers}
                  onChange={(e) => handleFilterFillersChange(e.target.checked)}
                  className="w-3.5 h-3.5 rounded accent-sky-500 cursor-pointer"
                />
                <span>{t('liveCaptions.filterFillersLabel')}</span>
              </label>

              <div className="inline-flex items-center gap-1.5">
                <span className="text-neutral-400">{t('liveCaptions.fontSizeLabel')}:</span>
                <input
                  type="range"
                  min={MIN_FONT_PX}
                  max={MAX_FONT_PX}
                  step={1}
                  value={fontPx}
                  onChange={(e) => handleFontPxChange(Number(e.target.value))}
                  className="w-24 accent-sky-500 cursor-pointer"
                />
                <span className="w-8 text-right font-mono text-neutral-300 tabular-nums">{fontPx}px</span>
              </div>
            </div>
          </div>
        )}

        {/* 錯誤提示列 */}
        {errorMsg && (
          <div className="px-3 py-1 bg-rose-500/20 border-b border-rose-400/30 text-xs text-rose-200 shrink-0">
            {errorMsg}
          </div>
        )}

        {/* 字幕主顯示區：吃滿整個視窗寬度，自動依視窗尺寸重新排字，可自由選取並複製（Ctrl+C / 右鍵 / 浮動按鈕） */}
        <div
          ref={scrollRef}
          onScroll={handleCaptionScroll}
          onMouseUp={syncSelectionState}
          onKeyUp={syncSelectionState}
          onContextMenu={(e) => {
            const txt = (window.getSelection?.()?.toString() || '').trim();
            if (txt) {
              e.preventDefault();
              copySelectedCaptionText(txt);
            }
          }}
          className="flex-1 min-h-0 w-full px-4 py-2.5 overflow-y-auto break-words select-text cursor-text selection:bg-sky-500/45 selection:text-white"
          style={{
            WebkitAppRegion: 'no-drag',
            fontSize: `${fontPx}px`,
            lineHeight: fontPx >= 26 ? 1.38 : 1.55,
          }}
        >
          {/* 路線 A 語音輸入即時預覽投影 */}
          {dictationPreview && (
            <div className="w-full rounded-xl px-3 py-1.5 mb-2 bg-indigo-500/15 border border-indigo-400/30">
              <span className="inline-block mr-2 px-1.5 py-0.5 rounded text-[11px] font-semibold bg-indigo-500/40 text-indigo-200 align-middle">
                {t('liveCaptions.dictationPreviewBadge')}
              </span>
              <span className="text-white font-medium">{dictationPreview.committedText}</span>
              {dictationPreview.draftText && (
                <span className="text-sky-300/85 ml-1">{dictationPreview.draftText}</span>
              )}
              {!dictationPreview.committedText && !dictationPreview.draftText && (
                <span className="text-neutral-400 text-sm">{t('liveCaptions.listening')}</span>
              )}
            </div>
          )}

          {/* 路線 B 即時輔助字幕區 */}
          {!dictationPreview && visibleSegments.length === 0 && activeDrafts.length === 0 ? (
            <div className="h-full flex items-center justify-center text-neutral-400 text-sm text-center">
              {running
                ? (paused ? t('liveCaptions.pausedHint') : t('liveCaptions.listeningWaitAudio'))
                : t('liveCaptions.idlePrompt')}
            </div>
          ) : expanded ? (
            /* 展開歷史模式：逐條顯示時間軸＋講者標籤，方便檢視與匯出 */
            <div className="w-full space-y-1.5">
              {visibleSegments.map((seg) => (
                <div key={seg.id} className="w-full text-neutral-100 font-medium tracking-wide">
                  <span className="text-xs font-mono text-neutral-500 mr-2">
                    {`${String(Math.floor((seg.start || 0) / 60)).padStart(2, '0')}:${String(
                      Math.floor((seg.start || 0) % 60)
                    ).padStart(2, '0')}`}
                  </span>
                  {seg.source && (
                    <span className="inline-block mr-2 px-1.5 py-0.5 rounded text-xs font-semibold bg-white/12 text-sky-300 align-middle">
                      {seg.source}
                    </span>
                  )}
                  <span>{seg.text}</span>
                </div>
              ))}
              {activeDrafts.map((d) => (
                <div key={d.key} className="w-full text-sky-300/85 italic">
                  {d.label && (
                    <span className="inline-block mr-2 px-1.5 py-0.5 rounded text-xs font-semibold not-italic bg-sky-500/20 text-sky-200 align-middle">
                      {d.label}
                    </span>
                  )}
                  <span>{d.text}</span>
                </div>
              ))}
            </div>
          ) : (
            /* 精簡字幕條模式：同講者連續流式排版，自動吃滿整個視窗寬度隨調整視窗大小重排 */
            <div className="w-full space-y-1.5">
              {flowedGroups.map((group, gIdx) => {
                const isLastGroup = gIdx === flowedGroups.length - 1;
                const matchingDraft =
                  isLastGroup &&
                  activeDrafts.length === 1 &&
                  (activeDrafts[0].label || '') === (group.source || '')
                    ? activeDrafts[0]
                    : null;

                return (
                  <p key={group.key} className="w-full text-neutral-100 font-medium tracking-wide">
                    {group.source && (
                      <span className="inline-block mr-2 px-1.5 py-0.5 rounded text-xs font-semibold bg-white/12 text-sky-300 align-middle">
                        {group.source}
                      </span>
                    )}
                    {group.items.map((seg, i) => (
                      <span key={seg.id} className={i > 0 ? 'ml-1.5' : ''}>
                        {seg.text}
                      </span>
                    ))}
                    {matchingDraft && (
                      <span className="ml-1.5 text-sky-300/85 italic">{matchingDraft.text}</span>
                    )}
                  </p>
                );
              })}

              {/* 尚未併入最後一段的草稿（例如剛開始講或雙軌另一路剛開口） */}
              {activeDrafts.map((d) => {
                const lastGroup = flowedGroups[flowedGroups.length - 1];
                const alreadyInlined =
                  lastGroup &&
                  activeDrafts.length === 1 &&
                  (d.label || '') === (lastGroup.source || '');
                if (alreadyInlined) return null;
                return (
                  <p key={d.key} className="w-full text-sky-300/85 italic">
                    {d.label && (
                      <span className="inline-block mr-2 px-1.5 py-0.5 rounded text-xs font-semibold not-italic bg-sky-500/20 text-sky-200 align-middle">
                        {d.label}
                      </span>
                    )}
                    <span>{d.text}</span>
                  </p>
                );
              })}
            </div>
          )}
        </div>

        {/* 選取字幕文字時浮出快捷複製膠囊（亦可直接按 Ctrl+C 或右鍵複製） */}
        {(selectedText || selectionCopiedFlash) && !clickLocked && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => copySelectedCaptionText()}
            className={`absolute bottom-2.5 left-3 z-20 inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium shadow-lg transition-colors cursor-pointer ${
              selectionCopiedFlash
                ? 'bg-emerald-600/95 text-white'
                : 'bg-neutral-900/95 hover:bg-neutral-800 text-neutral-100 border border-white/20'
            }`}
          >
            {selectionCopiedFlash ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            <span>{selectionCopiedFlash ? t('liveCaptions.copiedSelection') : t('liveCaptions.copySelection')}</span>
          </button>
        )}

        {/* 若使用者往上捲動看舊字幕，常駐顯示「↓ 回最新字幕」快捷鈕（不限滑鼠懸浮，鎖定狀態下移上去也能點） */}
        {!pinnedToBottom && showHistory && visibleSegments.length > 0 && (
          <button
            type="button"
            onMouseEnter={() => {
              if (clickLocked) window.electronAPI?.setLiveCaptionsIgnoreMouse?.(false, true);
            }}
            onMouseLeave={() => {
              if (clickLocked) window.electronAPI?.setLiveCaptionsIgnoreMouse?.(true, true);
            }}
            onClick={() => {
              setPinnedToBottom(true);
              if (scrollRef.current) {
                scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
              }
            }}
            className="absolute bottom-2.5 right-3 z-20 px-2.5 py-1 rounded-full bg-sky-600/90 hover:bg-sky-500 text-white text-[11px] font-medium shadow-lg transition-colors cursor-pointer"
          >
            {t('liveCaptions.jumpLatest')}
          </button>
        )}
      </div>
    </div>
  );
}
