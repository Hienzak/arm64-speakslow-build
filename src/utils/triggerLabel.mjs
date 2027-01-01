/**
 * 將設定值 typeless_trigger（default / ctrlRight / altRight / f8 / f9 / f10）
 * 轉換為目前介面語系的顯示文字，供主面板、迷你條、快捷鍵設定與速查表共用。
 */
export function formatTriggerLabel(triggerId, t, platform = '') {
  const id = (triggerId || 'default').trim();
  const isMac = platform
    ? platform === 'darwin'
    : (typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || ''));

  switch (id) {
    case 'ctrlRight':
      return t('settings.typelessTriggerCtrlRight');
    case 'altRight':
      return t('settings.typelessTriggerAltRight');
    case 'f8':
      return 'F8';
    case 'f9':
      return 'F9';
    case 'f10':
      return 'F10';
    case 'default':
    default:
      return isMac ? t('settings.typelessTriggerDefaultMac') : t('panel.hotkeyName');
  }
}
