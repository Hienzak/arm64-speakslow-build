/**
 * 快速修改卡（Quick-Edit Card）「一鍵記進個人詞庫」差異偵測工具
 *
 * 目的：
 * 當使用者在貼上前修改卡把「我找宇文開會」改成「我找郁文開會」時，
 * 自動偵測單一短詞修改（from="疫情", to="郁文"），讓使用者點一下就能記進個人詞庫，
 * 同時嚴格避開單字替換（1 字太危險，如 雨→郁 會把 下雨 變 下郁）與整句重寫。
 */

const PUNCT_OR_NL_RE = /[，。！？、；：「」『』（）【】《》,.!?;:'"()\[\]\r\n\t]/;

/**
 * 比對原辨識句與修改後句子，若僅修改單一短詞（2~10 字 -> 2~16 字，且不含標點換行），
 * 回傳 { from, to }；否則回傳 null。
 */
export function extractSingleCorrection(originalText, editedText) {
  const orig = (originalText || "").trim();
  const edit = (editedText || "").trim();
  if (!orig || !edit || orig === edit) return null;

  const a = [...orig];
  const b = [...edit];

  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  let fromStart = prefix;
  let fromEnd = a.length - suffix;
  let toStart = prefix;
  let toEnd = b.length - suffix;

  // 若剛好只改了 2 字人名的其中 1 字（例如「我找宇文開會」->「我找郁文開會」），
  // 單字「雨 -> 郁」不能存成替換規則，否則日常「下雨」會被改壞；此情況回傳 null（交給選取文字加入目標詞）。
  const fromChars = a.slice(fromStart, fromEnd);
  const toChars = b.slice(toStart, toEnd);

  const from = fromChars.join("").trim();
  const to = toChars.join("").trim();

  const fromLen = [...from].length;
  const toLen = [...to].length;

  if (fromLen < 2 || fromLen > 10) return null;
  if (toLen < 2 || toLen > 16) return null;
  if (from === to) return null;
  if (PUNCT_OR_NL_RE.test(from) || PUNCT_OR_NL_RE.test(to)) return null;

  return { from, to };
}

/**
 * 驗證使用者在編輯框反白選取的詞是否適合直接加入個人詞庫（2~24 字，無換行與句號逗號）。
 */
export function normalizeSelectedVocabWord(selectedText) {
  const s = (selectedText || "").trim();
  if (!s) return null;
  const len = [...s].length;
  if (len < 2 || len > 24) return null;
  if (PUNCT_OR_NL_RE.test(s)) return null;
  return s;
}
