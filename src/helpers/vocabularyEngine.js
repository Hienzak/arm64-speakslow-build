/**
 * 個人詞庫（Personal Vocabulary）核心引擎（純邏輯層，無 Electron / SQLite 硬依賴，方便單元測試）
 *
 * 整合原本拆成兩套的「熱詞（hotwords.txt）」與「字典（dictionary 資料表）」：
 * 1. 每一筆詞庫以「正確目標詞 word」為核心，可帶 0~N 個「常被聽錯的詞 aliases」與分類 category。
 * 2. 自動對目標詞建立「OpenCC 一簡對多繁防誤轉保護」：
 *    例如目標詞為「郁文」，OpenCC cn->tw 會把它誤轉成「鬱文」，本引擎會自動衍生「鬱文 → 郁文」還原規則，
 *    確保經過 AI 潤飾與簡轉繁後，貼出去的最後一關永遠維持「郁文」（同理保護 余/餘、范/範、杰/傑、云/雲、采/採）。
 * 3. 單次最長優先正則掃描 + 英數單詞邊界保護（避免 "go" 誤改 "Google"、避免短詞二次覆寫長詞）。
 * 4. 自動序列化為 sherpa_server.py 支援的 hotwords.txt 格式（word 或 word=alias1,alias2）。
 */

let OpenCC = null;
try {
  OpenCC = require("opencc-js");
} catch (_e) {
  OpenCC = null;
}

let _s2tw = null;
let _s2twp = null;

function getOpenCCConverters() {
  if (!OpenCC) return { s2tw: null, s2twp: null };
  if (!_s2tw) {
    try { _s2tw = OpenCC.Converter({ from: "cn", to: "tw" }); } catch (_e) { _s2tw = null; }
  }
  if (!_s2twp) {
    try { _s2twp = OpenCC.Converter({ from: "cn", to: "twp" }); } catch (_e) { _s2twp = null; }
  }
  return { s2tw: _s2tw, s2twp: _s2twp };
}

const CJK_CHAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const CJK_SPACED_RE = /(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g;
const ALIAS_SPLIT_RE = /[,，、;；\r\n]+/;
const ASCII_ALNUM_START_RE = /^[A-Za-z0-9]/;
const ASCII_ALNUM_END_RE = /[A-Za-z0-9]$/;

function normalizeTerm(raw) {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(CJK_SPACED_RE, "");
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 解析使用者輸入的目標詞與別名（同時相容在目標詞直接輸入 "郁文=宇文,玉文"）。
 */
function parseVocabInput(rawWord, rawAliases = "") {
  const s = typeof rawWord === "string" ? rawWord.trim() : "";
  if (!s) return { word: "", aliases: [], aliasesText: "" };

  const eqMatch = s.match(/[=＝]/);
  let wordPart = s;
  let inlineAliasPart = "";
  if (eqMatch) {
    const idx = eqMatch.index;
    wordPart = s.slice(0, idx);
    inlineAliasPart = s.slice(idx + 1);
  }

  const word = normalizeTerm(wordPart);
  if (!word) return { word: "", aliases: [], aliasesText: "" };

  const rawList = [];
  if (inlineAliasPart) {
    rawList.push(...inlineAliasPart.split(ALIAS_SPLIT_RE));
  }
  if (Array.isArray(rawAliases)) {
    for (const item of rawAliases) {
      if (typeof item === "string") rawList.push(...item.split(ALIAS_SPLIT_RE));
    }
  } else if (typeof rawAliases === "string" && rawAliases.trim()) {
    rawList.push(...rawAliases.split(ALIAS_SPLIT_RE));
  }

  const seen = new Set();
  const aliases = [];
  for (const item of rawList) {
    const a = normalizeTerm(item);
    if (!a || a === word) continue;
    const key = a.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    aliases.push(a);
  }

  return {
    word,
    aliases,
    aliasesText: aliases.join(","),
  };
}

/**
 * 將舊版 dictionary 資料表列與 hotwords.txt 行無損合併為統一的個人詞庫清單。
 */
function mergeLegacyIntoVocabulary({ dictionaryRows = [], hotwordLines = [] } = {}) {
  const byWord = new Map(); // word -> { word, aliasesSet: Map(lower->orig), category, enabled }

  const upsert = (rawWord, rawAliases, category = "", enabled = true) => {
    const parsed = parseVocabInput(rawWord, rawAliases);
    if (!parsed.word) return;
    let rec = byWord.get(parsed.word);
    if (!rec) {
      rec = {
        word: parsed.word,
        aliasMap: new Map(),
        category: (category || "").trim(),
        enabled: Boolean(enabled),
      };
      byWord.set(parsed.word, rec);
    } else {
      if (!rec.category && category && category.trim()) {
        rec.category = category.trim();
      }
      if (enabled) rec.enabled = true;
    }
    for (const a of parsed.aliases) {
      const k = a.toLowerCase();
      if (!rec.aliasMap.has(k)) rec.aliasMap.set(k, a);
    }
  };

  for (const row of dictionaryRows || []) {
    if (!row || !row.replacement) continue;
    const isEnabled = row.enabled === undefined ? true : Boolean(row.enabled);
    upsert(row.replacement, row.original || "", row.category || "", isEnabled);
  }

  for (const line of hotwordLines || []) {
    if (typeof line !== "string") continue;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    upsert(trimmed, "", "", true);
  }

  const out = [];
  for (const rec of byWord.values()) {
    const aliases = Array.from(rec.aliasMap.values());
    out.push({
      word: rec.word,
      aliases,
      aliasesText: aliases.join(","),
      category: rec.category,
      enabled: rec.enabled ? 1 : 0,
    });
  }
  return out;
}

/**
 * 轉為寫入 hotwords.txt 餵給 sherpa_server.py 的格式。
 */
function formatSherpaHotwordLines(entries, globalEnabled = true) {
  if (!globalEnabled || !Array.isArray(entries)) return [];
  const active = entries.filter((e) => e && e.enabled && typeof e.word === "string" && e.word.trim());
  active.sort((a, b) => [...b.word].length - [...a.word].length);

  const lines = [];
  for (const e of active) {
    const parsed = parseVocabInput(e.word, e.aliases ?? e.aliasesText ?? "");
    if (!parsed.word) continue;
    lines.push(parsed.aliasesText ? `${parsed.word}=${parsed.aliasesText}` : parsed.word);
  }
  return lines;
}

/**
 * 編譯前端／主進程最後一關文字保護替換器：
 * - 包含所有顯式錯字別名（alias -> word）
 * - 自動衍生 OpenCC cn->tw / cn->twp 一簡對多繁誤轉還原規則（如 鬱文 -> 郁文、周傑倫 -> 周杰倫）
 * - 最長優先單次正則替換 + 英數單詞邊界保護
 */
function compileVocabularyMatcher(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return (text) => text;
  }

  const explicitMap = new Map(); // lowerSource -> { source, target }
  const targetWordsSet = new Set();

  for (const e of entries) {
    if (!e || !e.enabled) continue;
    const parsed = parseVocabInput(e.word, e.aliases ?? e.aliasesText ?? "");
    if (!parsed.word) continue;
    targetWordsSet.add(parsed.word.toLowerCase());
    for (const alias of parsed.aliases) {
      const key = alias.toLowerCase();
      if (!explicitMap.has(key)) {
        explicitMap.set(key, { source: alias, target: parsed.word });
      }
    }
  }

  // 自動衍生 OpenCC 一簡對多繁防誤轉規則（不覆蓋使用者已顯式設定的別名或另一個目標詞）
  const { s2tw, s2twp } = getOpenCCConverters();
  if (s2tw || s2twp) {
    for (const e of entries) {
      if (!e || !e.enabled) continue;
      const parsed = parseVocabInput(e.word, "");
      const w = parsed.word;
      if (!w || !CJK_CHAR_RE.test(w)) continue;
      for (const fn of [s2tw, s2twp]) {
        if (!fn) continue;
        let converted = "";
        try { converted = fn(w); } catch (_err) { converted = ""; }
        if (converted && converted !== w) {
          const key = converted.toLowerCase();
          if (!explicitMap.has(key) && !targetWordsSet.has(key)) {
            explicitMap.set(key, { source: converted, target: w });
          }
        }
      }
    }
  }

  if (explicitMap.size === 0) {
    return (text) => text;
  }

  // 最長詞優先排序，防止短詞搶先切斷長詞
  const rules = Array.from(explicitMap.values()).sort(
    (a, b) => [...b.source].length - [...a.source].length
  );

  const lookup = new Map();
  const patterns = [];
  for (const r of rules) {
    lookup.set(r.source.toLowerCase(), r.target);
    const esc = escapeRegExp(r.source);
    const prefix = ASCII_ALNUM_START_RE.test(r.source) ? "(?<![A-Za-z0-9])" : "";
    const suffix = ASCII_ALNUM_END_RE.test(r.source) ? "(?![A-Za-z0-9])" : "";
    patterns.push(`${prefix}${esc}${suffix}`);
  }

  const combinedRe = new RegExp(patterns.join("|"), "gi");

  return function applyVocabulary(text) {
    if (typeof text !== "string" || !text) return text;
    return text.replace(combinedRe, (matched) => {
      const hit = lookup.get(matched.toLowerCase());
      return hit !== undefined ? hit : matched;
    });
  };
}

module.exports = {
  parseVocabInput,
  mergeLegacyIntoVocabulary,
  formatSherpaHotwordLines,
  compileVocabularyMatcher,
};
