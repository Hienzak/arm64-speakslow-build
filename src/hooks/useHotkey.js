import { useState, useCallback, useRef, useEffect } from 'react';
import { useTranslation } from '../i18n';
import { formatTriggerLabel } from '../utils/triggerLabel.mjs';

/**
 * 熱鍵管理 Hook
 * 即時追蹤使用者在設定頁選擇的錄音觸發鍵（typeless_trigger：預設／右 Ctrl／右 Alt／F8～F10），
 * 並同步更新主視窗、迷你浮窗與提示文字。
 */
export const useHotkey = () => {
  const { t } = useTranslation();
  const [triggerId, setTriggerId] = useState('default');
  const [isRegistered, setIsRegistered] = useState(false);
  const registeredHotkeyRef = useRef(null);

  useEffect(() => {
    let mounted = true;
    const loadTrigger = async () => {
      try {
        const saved = await window.electronAPI?.getSetting?.('typeless_trigger', 'default');
        if (mounted && typeof saved === 'string' && saved.trim()) {
          setTriggerId(saved.trim());
        }
      } catch (_e) { /* ignore */ }
    };
    loadTrigger();

    const offSetting = window.electronAPI?.onSettingChanged?.((data) => {
      if (data?.key === 'typeless_trigger' && typeof data.value === 'string') {
        setTriggerId(data.value.trim() || 'default');
      }
    });

    return () => {
      mounted = false;
      if (typeof offSetting === 'function') offSetting();
    };
  }, []);

  const registerHotkey = async (newHotkey) => {
    try {
      if (registeredHotkeyRef.current === newHotkey && isRegistered) {
        return true;
      }
      if (window.electronAPI) {
        const result = await window.electronAPI.registerHotkey(newHotkey);
        if (result.success) {
          registeredHotkeyRef.current = newHotkey;
          setIsRegistered(true);
          return true;
        }
      }
      return false;
    } catch (error) {
      if (window.electronAPI && window.electronAPI.log) {
        window.electronAPI.log('error', '注册热键失败:', error);
      }
      return false;
    }
  };

  const unregisterHotkey = async (hotkeyToUnregister) => {
    try {
      if (window.electronAPI) {
        const result = await window.electronAPI.unregisterHotkey(hotkeyToUnregister || registeredHotkeyRef.current);
        if (result.success) {
          setIsRegistered(false);
        }
      }
    } catch (error) {
      if (window.electronAPI && window.electronAPI.log) {
        window.electronAPI.log('error', '注销热键失败:', error);
      }
    }
  };

  const syncRecordingState = useCallback(async (isRecording) => {
    try {
      if (window.electronAPI) {
        await window.electronAPI.setRecordingState(isRecording);
      }
    } catch (error) {
      if (window.electronAPI && window.electronAPI.log) {
        window.electronAPI.log('error', '同步录音状态失败:', error);
      }
    }
  }, []);

  const displayHotkey = formatTriggerLabel(triggerId, t);

  return {
    hotkey: displayHotkey,
    rawHotkey: triggerId,
    triggerId,
    isRegistered,
    registerHotkey,
    unregisterHotkey,
    syncRecordingState,
  };
};
