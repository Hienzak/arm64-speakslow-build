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
} from 'lucide-react';
import { useTranslation } from '../i18n';
import {
  resampleWithAntiAliasSync,
  float32ToInt16Pcm,
  int16PcmToBase64,
} from '../utils/audioResample.mjs';
import { buildSrtContent, buildTxtTranscript } from '../utils/srtFormatter.mjs';

const FONT_SIZE_CLASSES = {
  sm: 'text-[15px] leading-relaxed',
  md: 'text-[19px] leading-relaxed',
  lg: 'text-[24px] leading-snug',
};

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
  const [fontSize, setFontSize] = useState('md'); // 'sm' | 'md' | 'lg'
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
  const initializedRef = useRef(false);
  const pendingAutoStartRef = useRef(false);

  useEffect(() => { runningRef.current = running; }, [running]);
  useEffect(() => { sourceModeRef.current = sourceMode; }, [sourceMode]);
  useEffect(() => { selectedPidRef.current = selectedPid; }, [selectedPid]);
  useEffect(() => { selectedAppNameRef.current = selectedAppName; }, [selectedAppName]);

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

    const res = await window.electronAPI?.startLiveCaptions?.({
      sourceMode: mode,
      targetPid: mode === 'system' ? 0 : pid,
      targetAppName: mode === 'system' ? '' : appName,
      refineProfile: asrProfile,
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
        const savedSize = await window.electronAPI?.getSetting?.('live_captions_font_size', 'md');
        if (mounted && ['sm', 'md', 'lg'].includes(savedSize)) setFontSize(savedSize);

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

  // 新句子進入時，若使用者停在底部就自動捲到最新字幕
  useEffect(() => {
    if (pinnedToBottom && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [segments, drafts, dictationPreview, expanded, pinnedToBottom]);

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

  const handleCycleFontSize = useCallback(() => {
    const order = ['sm', 'md', 'lg'];
    const next = order[(order.indexOf(fontSize) + 1) % order.length];
    setFontSize(next);
    window.electronAPI?.setSetting?.('live_captions_font_size', next).catch(() => {});
  }, [fontSize]);

  const handleToggleLock = useCallback(async (nextLocked) => {
    setClickLocked(nextLocked);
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

  // 精簡模式也保留最近 200 句讓滑鼠滾輪隨時往上回看，展開歷史則顯示全部（最多 2500 句）
  const visibleSegments = useMemo(
    () => (expanded ? segments : segments.slice(-200)),
    [expanded, segments]
  );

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
  // 控制列顯示條件：滑鼠懸浮時顯示；若尚未啟動且無任何字幕內容（待機空白）或有錯誤時保留控制列方便操作
  const showFullControls = !clickLocked && (isHovered || (!running && !hasContent) || Boolean(errorMsg));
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
              ? 'max-h-28 opacity-100 px-3 py-1.5 bg-white/[0.04] border-b border-white/10'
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
            </div>

            {/* 右側：停靠位置、字級、展開歷史、穿透鎖、匯出與關閉 */}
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

              <button
                type="button"
                onClick={handleCycleFontSize}
                title={t('liveCaptions.fontSizeTooltip')}
                className="px-1.5 py-0.5 rounded-md bg-white/[0.06] hover:bg-white/15 text-[11px] font-semibold text-neutral-200 border border-white/10"
              >
                {fontSize === 'sm' ? 'A-' : fontSize === 'lg' ? 'A+' : 'A'}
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

        {/* 錯誤提示列 */}
        {errorMsg && (
          <div className="px-3 py-1 bg-rose-500/20 border-b border-rose-400/30 text-xs text-rose-200 shrink-0">
            {errorMsg}
          </div>
        )}

        {/* 字幕主顯示區：吃滿整個視窗寬度，自動依視窗尺寸重新排字並支援往上捲動回看歷史 */}
        <div
          ref={scrollRef}
          onScroll={handleCaptionScroll}
          className={`flex-1 min-h-0 w-full px-4 py-2.5 overflow-y-auto break-words ${FONT_SIZE_CLASSES[fontSize]}`}
          style={{ WebkitAppRegion: !clickLocked && !isHovered ? 'drag' : 'no-drag' }}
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

        {/* 若使用者往上捲動看舊字幕，懸浮時顯示一顆「回最新字幕」快捷鈕 */}
        {!pinnedToBottom && !clickLocked && isHovered && (
          <button
            type="button"
            onClick={() => {
              setPinnedToBottom(true);
              if (scrollRef.current) {
                scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
              }
            }}
            className="absolute bottom-2.5 right-3 z-20 px-2.5 py-1 rounded-full bg-sky-600/90 hover:bg-sky-500 text-white text-[11px] font-medium shadow-lg transition-colors"
          >
            {t('liveCaptions.jumpLatest')}
          </button>
        )}
      </div>
    </div>
  );
}
