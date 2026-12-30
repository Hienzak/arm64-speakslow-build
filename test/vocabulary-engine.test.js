const assert = require("node:assert/strict");
const test = require("node:test");

const {
  parseVocabInput,
  mergeLegacyIntoVocabulary,
  formatSherpaHotwordLines,
  compileVocabularyMatcher,
} = require("../src/helpers/vocabularyEngine");

const diffModPromise = import("../src/utils/correctionDiff.mjs");

test("parseVocabInput：支援一般詞、別名陣列、內嵌等號語法與舊版空白收合", () => {
  const a = parseVocabInput("柏翰", "博涵, 博安、博涵");
  assert.equal(a.word, "柏翰");
  assert.deepEqual(a.aliases, ["博涵", "博安"]);
  assert.equal(a.aliasesText, "博涵,博安");

  const b = parseVocabInput("聲 聲 慢＝生生慢、深深慢");
  assert.equal(b.word, "聲聲慢");
  assert.deepEqual(b.aliases, ["生生慢", "深深慢"]);
});

test("mergeLegacyIntoVocabulary：無損合併舊版 dictionary 表與 hotwords.txt 且自動去重", () => {
  const merged = mergeLegacyIntoVocabulary({
    dictionaryRows: [
      { original: "郭太明", replacement: "郭台銘", category: "人名", enabled: 1 },
      { original: "郭台明", replacement: "郭台銘", category: "人名", enabled: 1 },
      { original: "博涵", replacement: "柏翰", category: "改錯記憶", enabled: 1 },
    ],
    hotwordLines: [
      "# 註解略過",
      "柏翰=博安",
      "FastAPI",
      "台 積 電",
    ],
  });

  const byWord = new Map(merged.map((m) => [m.word, m]));
  assert.equal(byWord.get("郭台銘").aliasesText, "郭太明,郭台明");
  assert.equal(byWord.get("郭台銘").category, "人名");
  assert.equal(byWord.get("柏翰").aliasesText, "博涵,博安");
  assert.equal(byWord.get("FastAPI").aliasesText, "");
  assert.equal(byWord.get("台積電").aliasesText, "");

  const lines = formatSherpaHotwordLines(merged, true);
  assert.ok(lines.includes("柏翰=博涵,博安"));
  assert.ok(lines.includes("FastAPI"));
  assert.deepEqual(formatSherpaHotwordLines(merged, false), []);
});

test("compileVocabularyMatcher：最長優先替換、英數單詞邊界保護與一簡多繁防誤轉", () => {
  const entries = [
    { word: "郁文", aliases: "玉雯,鬱文", enabled: 1 },
    { word: "台積電", aliases: "台機電", enabled: 1 },
    { word: "台積", aliases: "台機", enabled: 1 },
    { word: "Go", aliases: "go", enabled: 1 },
    { word: "FastAPI", aliases: "fast api", enabled: 1 },
  ];
  const apply = compileVocabularyMatcher(entries);

  // 1) 顯式錯字與被 OpenCC 轉壞的「鬱文」都能在最後一關鎖回「郁文」
  assert.equal(
    apply("我今天找玉雯和鬱文討論台機電專案"),
    "我今天找郁文和郁文討論台積電專案"
  );

  // 2) 英數邊界保護：go 不誤傷 Google / going
  assert.equal(
    apply("Google is going to build fast api and go services"),
    "Google is going to build FastAPI and Go services"
  );
});

test("extractSingleCorrection：精準抓出 2+ 字改錯，拒絕危險單字替換與整句重寫", async () => {
  const { extractSingleCorrection, normalizeSelectedVocabWord } = await diffModPromise;

  assert.deepEqual(
    extractSingleCorrection("我下午找博涵開會", "我下午找柏翰開會"),
    { from: "博涵", to: "柏翰" }
  );
  // 單字差異（宇文 -> 郁文 只差「宇 -> 郁」1 字）：不可自動建替換規則以免把日常詞改壞
  assert.equal(extractSingleCorrection("我下午找宇文開會", "我下午找郁文開會"), null);
  // 跨標點整句重寫：回傳 null
  assert.equal(
    extractSingleCorrection("今天天氣不錯，我們去吃飯", "明天要下雨，改天再去吧"),
    null
  );
  // 反白選取目標詞加入詞庫
  assert.equal(normalizeSelectedVocabWord(" 柏翰 "), "柏翰");
  assert.equal(normalizeSelectedVocabWord("柏"), null);
  assert.equal(normalizeSelectedVocabWord("柏翰，你好"), null);
});
