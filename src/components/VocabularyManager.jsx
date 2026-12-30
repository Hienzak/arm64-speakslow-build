import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  BookText,
  Search,
  Plus,
  Trash2,
  Edit2,
  Check,
  X,
  ToggleLeft,
  ToggleRight,
  Download,
  Upload,
} from "lucide-react";
import { toast } from "sonner";

/**
 * 個人詞庫管理組件（整合原本拆成兩頁的「熱詞」與「字典」）
 * - 每一筆以「正確詞彙 word」為核心（例如：郁文、陳柏翰、FastAPI）
 * - 選填「常被聽錯的詞 aliases」（例如：宇文, 玉文）：
 *   * 有填：100% 精準鎖定替換（包括 AI 潤飾後的最後一關）
 *   * 沒填：自動啟用台灣模糊音／多音字近音修正、串流熱詞加權與 OpenCC 一簡對多繁防誤轉（如保護 郁文 不被轉成 鬱文）
 */
const VocabularyManager = ({ t }) => {
  const [vocabEnabled, setVocabEnabled] = useState(true);
  const [vocabScore, setVocabScore] = useState(2.0);
  const [entries, setEntries] = useState([]);
  const [categories, setCategories] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);

  // 快速新增欄位
  const [newWord, setNewWord] = useState("");
  const [newAliases, setNewAliases] = useState("");
  const [newCategory, setNewCategory] = useState("");

  // 單列編輯狀態
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({ word: "", aliases: "", category: "" });

  const scoreTimeoutRef = useRef(null);
  const pendingScoreRef = useRef(null);

  const persistScoreNow = useCallback(async (overrideScore = null) => {
    if (scoreTimeoutRef.current) {
      clearTimeout(scoreTimeoutRef.current);
      scoreTimeoutRef.current = null;
    }
    const targetScore = overrideScore ?? pendingScoreRef.current;
    pendingScoreRef.current = null;
    if (targetScore == null || !window.electronAPI?.setVocabularyConfig) return;
    try {
      await window.electronAPI.setVocabularyConfig({ score: targetScore });
    } catch (err) {
      console.error("儲存詞庫容錯強度失敗:", err);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (pendingScoreRef.current != null) {
        persistScoreNow(pendingScoreRef.current);
      }
    };
  }, [persistScoreNow]);

  const loadState = useCallback(async () => {
    if (!window.electronAPI?.getVocabularyState) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await window.electronAPI.getVocabularyState(searchQuery);
      if (res?.success) {
        setVocabEnabled(res.enabled !== false);
        setVocabScore(res.score ?? 2.0);
        let list = res.entries || [];
        if (selectedCategory) {
          list = list.filter((e) => e.category === selectedCategory);
        }
        setEntries(list);
        setCategories(res.categories || []);
      }
    } catch (err) {
      console.error("載入個人詞庫失敗:", err);
      toast.error(t?.("settings.vocabulary.loadFailed") || "載入個人詞庫失敗");
    } finally {
      setLoading(false);
    }
  }, [searchQuery, selectedCategory, t]);

  useEffect(() => {
    loadState();
  }, [loadState]);

  const handleToggleGlobal = async () => {
    const next = !vocabEnabled;
    setVocabEnabled(next);
    try {
      await window.electronAPI?.setVocabularyConfig?.({ enabled: next });
      toast.success(
        next
          ? t?.("settings.vocabulary.enabledMsg") || "個人詞庫已啟用"
          : t?.("settings.vocabulary.disabledMsg") || "個人詞庫已停用"
      );
    } catch (err) {
      setVocabEnabled(!next);
      toast.error(err.message);
    }
  };

  const handleScoreChange = (val) => {
    const score = parseFloat(val);
    setVocabScore(score);
    pendingScoreRef.current = score;
    if (scoreTimeoutRef.current) clearTimeout(scoreTimeoutRef.current);
    scoreTimeoutRef.current = setTimeout(() => {
      persistScoreNow(score);
    }, 150);
  };

  const getScoreLabel = (score) => {
    if (score <= 1.3) return t?.("settings.hotwords.scoreMild") || "輕微";
    if (score <= 1.7) return t?.("settings.hotwords.scoreLow") || "偏低";
    if (score <= 2.4) return t?.("settings.hotwords.scoreMedium") || "標準";
    if (score <= 2.7) return t?.("settings.hotwords.scoreHigh") || "偏高";
    return t?.("settings.hotwords.scoreStrong") || "強烈";
  };

  const getScoreModeHint = (score) => {
    if (score < 1.8) {
      return (
        t?.("settings.hotwords.scoreHintLow") ||
        "保守模式：台灣模糊音（平捲舌／前後鼻音）＋多音字，2 字詞需聲調相符（誤傷最低）。"
      );
    }
    if (score < 2.5) {
      return (
        t?.("settings.hotwords.scoreHintMedium") ||
        "均衡模式（推薦）：2 字放寬聲調（如 玉文／宇文 → 郁文），3 字以上容許 1 字近音偏差。"
      );
    }
    return (
      t?.("settings.hotwords.scoreHintStrong") ||
      "強烈模式（人名優先）：開啟高近音容錯，2 字也允許同聲調近音修正（如 疫情 → 郁文、博安 → 柏翰），3 字以上擴大近音比對。"
    );
  };

  const handleAdd = async () => {
    const rawWord = newWord.trim();
    if (!rawWord) return;
    if ([...rawWord.split(/[=＝]/)[0].trim()].length < 2) {
      toast.error(t?.("settings.hotwords.tooShort") || "詞彙至少需要 2 個字元");
      return;
    }

    try {
      if (pendingScoreRef.current != null) {
        await persistScoreNow(pendingScoreRef.current);
      }
      const res = await window.electronAPI?.upsertVocabularyEntry?.({
        word: rawWord,
        aliases: newAliases.trim(),
        category: newCategory.trim(),
        enabled: true,
        mergeAliases: true,
      });
      if (res?.success) {
        setNewWord("");
        setNewAliases("");
        toast.success(
          res.updated
            ? t?.("settings.vocabulary.mergedMsg", { word: res.word }) || `已更新詞彙：${res.word}`
            : t?.("settings.vocabulary.addedMsg", { word: res.word }) || `已加入個人詞庫：${res.word}`
        );
        await loadState();
      } else {
        toast.error(res?.error || t?.("settings.hotwords.addFailed") || "新增失敗");
      }
    } catch (err) {
      toast.error(err.message);
    }
  };

  const startEdit = (entry) => {
    setEditingId(entry.id);
    setEditForm({
      word: entry.word || "",
      aliases: entry.aliases || "",
      category: entry.category || "",
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditForm({ word: "", aliases: "", category: "" });
  };

  const saveEdit = async (id) => {
    const w = editForm.word.trim();
    if (!w || [...w].length < 2) {
      toast.error(t?.("settings.hotwords.tooShort") || "詞彙至少需要 2 個字元");
      return;
    }
    try {
      const res = await window.electronAPI?.updateVocabularyEntry?.(id, {
        word: w,
        aliases: editForm.aliases.trim(),
        category: editForm.category.trim(),
      });
      if (res?.success) {
        cancelEdit();
        toast.success(t?.("settings.vocabulary.updatedMsg") || "已儲存變更");
        await loadState();
      } else {
        toast.error(res?.error || "儲存失敗");
      }
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleToggleEntry = async (id) => {
    try {
      await window.electronAPI?.toggleVocabularyEntry?.(id);
      await loadState();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleDeleteEntry = async (id) => {
    try {
      await window.electronAPI?.deleteVocabularyEntry?.(id);
      toast.success(t?.("settings.hotwords.removed") || "已移除詞彙");
      await loadState();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleExport = async () => {
    try {
      const res = await window.electronAPI?.exportVocabulary?.();
      if (res?.success) {
        toast.success(
          t?.("settings.dictionary.exportSuccess", { count: res.count }) ||
            `成功匯出 ${res.count} 筆詞彙`
        );
      } else if (res && !res.canceled) {
        toast.error(res.error || "匯出失敗");
      }
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleImport = async () => {
    try {
      const res = await window.electronAPI?.importVocabulary?.("merge");
      if (res?.success) {
        toast.success(
          t?.("settings.dictionary.importSuccess", { count: res.imported }) ||
            `成功匯入 ${res.imported} 筆詞彙`
        );
        await loadState();
      } else if (res && !res.canceled) {
        toast.error(res.error || "匯入失敗");
      }
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="vocabulary-manager">
      {/* 標題與說明 */}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <BookText className="w-5 h-5 text-blue-500" />
            <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 chinese-title">
              {t?.("settings.vocabulary.title") || "個人詞庫（熱詞＋錯字替換）"}
            </h3>
          </div>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t?.("settings.vocabulary.description") ||
              "把人名、公司名與技術專有名詞集中在這裡：系統會同時套用台灣模糊音自動校正、防簡繁誤轉保護與錯字鎖定替換。"}
          </p>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleImport}
            className="flex items-center gap-1.5 px-3 py-1.5 border border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-xs transition-colors"
            title={t?.("settings.vocabulary.importHint") || "支援匯入 JSON、CSV 或舊版 hotwords.txt"}
          >
            <Upload className="w-3.5 h-3.5" />
            {t?.("settings.dictionary.import") || "匯入"}
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="flex items-center gap-1.5 px-3 py-1.5 border border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-xs transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            {t?.("settings.dictionary.export") || "匯出"}
          </button>
        </div>
      </div>

      {/* 總開關 + 近音容錯強度 */}
      <div className="mb-5 p-4 bg-gray-50 dark:bg-gray-700/40 rounded-xl border border-gray-200 dark:border-gray-600/70 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <span className="text-sm font-medium text-gray-800 dark:text-gray-200">
              {t?.("settings.vocabulary.enable") || "啟用個人詞庫"}
            </span>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              {t?.("settings.vocabulary.enableDesc") ||
                "離線（Paraformer / SenseVoice）、串流模式與 AI 潤飾後皆會保護並校正"}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={vocabEnabled}
            onClick={handleToggleGlobal}
            className={`${
              vocabEnabled ? "bg-blue-600" : "bg-gray-300 dark:bg-gray-600"
            } relative inline-flex h-5 w-9 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2`}
          >
            <span
              aria-hidden="true"
              className={`${
                vocabEnabled ? "translate-x-4" : "translate-x-0"
              } inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out`}
            />
          </button>
        </div>

        <div className="pt-2 border-t border-gray-200/80 dark:border-gray-600/60">
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-medium text-gray-700 dark:text-gray-300">
              {t?.("settings.vocabulary.score") || "語音近音容錯強度（未填錯字時亦自動比對）"}
            </label>
            <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">
              {vocabScore.toFixed(1)} - {getScoreLabel(vocabScore)}
            </span>
          </div>
          <input
            type="range"
            min="1.0"
            max="3.0"
            step="0.1"
            value={vocabScore}
            onChange={(e) => handleScoreChange(e.target.value)}
            onMouseUp={(e) => persistScoreNow(parseFloat(e.target.value))}
            onTouchEnd={(e) => persistScoreNow(parseFloat(e.target.value))}
            onKeyUp={(e) => persistScoreNow(parseFloat(e.target.value))}
            className="w-full h-2 bg-gray-200 dark:bg-gray-600 rounded-lg appearance-none cursor-pointer accent-blue-600"
          />
          <div className="flex justify-between text-[11px] text-gray-500 dark:text-gray-400 mt-1">
            <span>1.0 {t?.("settings.hotwords.scoreMild") || "輕微"}</span>
            <span>2.0 {t?.("settings.hotwords.scoreMedium") || "標準"}</span>
            <span>3.0 {t?.("settings.hotwords.scoreStrong") || "強烈"}</span>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1.5 leading-relaxed">
            {getScoreModeHint(vocabScore)}
          </p>
        </div>
      </div>

      {/* 快速新增區 */}
      <div className="mb-4 p-3.5 bg-blue-50/50 dark:bg-blue-900/15 rounded-xl border border-blue-100 dark:border-blue-800/40">
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
          <div className="sm:col-span-4">
            <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t?.("settings.vocabulary.wordLabel") || "正確詞彙（必填）"}
            </label>
            <input
              type="text"
              value={newWord}
              onChange={(e) => setNewWord(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleAdd(); }}
              maxLength={64}
              placeholder={t?.("settings.vocabulary.wordPlaceholder") || "例：郁文、陳柏翰、FastAPI"}
              className="w-full px-3 py-2 text-sm border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>

          <div className="sm:col-span-5">
            <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t?.("settings.vocabulary.aliasesLabel") || "常被聽錯的字（選填，逗號分隔）"}
            </label>
            <input
              type="text"
              value={newAliases}
              onChange={(e) => setNewAliases(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleAdd(); }}
              maxLength={120}
              placeholder={t?.("settings.vocabulary.aliasesPlaceholder") || "例：宇文, 玉文（不填也會自動近音匹配）"}
              className="w-full px-3 py-2 text-sm border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>

          <div className="sm:col-span-3 flex gap-2">
            <div className="flex-1 min-w-0">
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                {t?.("settings.vocabulary.categoryLabel") || "分類（選填）"}
              </label>
              <input
                type="text"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") handleAdd(); }}
                list="vocab-category-list"
                placeholder={t?.("settings.dictionary.categoryPlaceholder") || "例：人名"}
                className="w-full px-2.5 py-2 text-sm border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
              <datalist id="vocab-category-list">
                {categories.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
            </div>

            <button
              type="button"
              onClick={handleAdd}
              disabled={!newWord.trim()}
              className="shrink-0 self-end flex items-center gap-1 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Plus className="w-4 h-4" />
              {t?.("settings.dictionary.add") || "新增"}
            </button>
          </div>
        </div>
      </div>

      {/* 搜尋與分類篩選 */}
      <div className="flex flex-wrap gap-2.5 mb-3">
        <div className="flex-1 min-w-[180px] relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t?.("settings.dictionary.search") || "搜尋詞彙或錯字..."}
            className="w-full pl-9 pr-3 py-1.5 text-sm border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 text-gray-900 dark:text-white rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          />
        </div>

        {categories.length > 0 && (
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="px-3 py-1.5 text-sm border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 text-gray-900 dark:text-white rounded-lg"
          >
            <option value="">{t?.("settings.dictionary.allCategories") || "所有分類"}</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* 詞庫表格 */}
      <div className="border border-gray-200 dark:border-gray-600 rounded-xl overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-8">
            <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-500"></div>
          </div>
        ) : entries.length === 0 ? (
          <div className="text-center py-8 px-4">
            <p className="text-gray-500 dark:text-gray-400 text-sm">
              {searchQuery
                ? t?.("settings.dictionary.noMatch") || "沒有符合的項目"
                : t?.("settings.vocabulary.empty") || "個人詞庫還是空的，在上方輸入常用的人名或專有名詞吧！"}
            </p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 dark:bg-gray-700/80">
              <tr>
                <th className="px-4 py-2.5 text-left font-medium text-gray-600 dark:text-gray-300">
                  {t?.("settings.vocabulary.colWord") || "正確詞彙"}
                </th>
                <th className="px-4 py-2.5 text-left font-medium text-gray-600 dark:text-gray-300">
                  {t?.("settings.vocabulary.colAliases") || "鎖定替換錯字 / 匹配模式"}
                </th>
                <th className="px-3 py-2.5 text-left font-medium text-gray-600 dark:text-gray-300 hidden sm:table-cell">
                  {t?.("settings.dictionary.category") || "分類"}
                </th>
                <th className="px-3 py-2.5 text-center font-medium text-gray-600 dark:text-gray-300 w-28">
                  {t?.("settings.dictionary.actions") || "操作"}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {entries.map((entry) => {
                const isEditing = editingId === entry.id;
                const aliasList = (entry.aliases || "")
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean);

                if (isEditing) {
                  return (
                    <tr key={entry.id} className="bg-blue-50/40 dark:bg-blue-900/20">
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          value={editForm.word}
                          onChange={(e) => setEditForm({ ...editForm, word: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") saveEdit(entry.id);
                            else if (e.key === "Escape") cancelEdit();
                          }}
                          className="w-full px-2.5 py-1 text-sm border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white rounded"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          value={editForm.aliases}
                          onChange={(e) => setEditForm({ ...editForm, aliases: e.target.value })}
                          placeholder={t?.("settings.vocabulary.aliasesEditHint") || "逗號分隔，可留空"}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") saveEdit(entry.id);
                            else if (e.key === "Escape") cancelEdit();
                          }}
                          className="w-full px-2.5 py-1 text-sm border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white rounded"
                        />
                      </td>
                      <td className="px-3 py-2 hidden sm:table-cell">
                        <input
                          type="text"
                          value={editForm.category}
                          onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") saveEdit(entry.id);
                            else if (e.key === "Escape") cancelEdit();
                          }}
                          className="w-full px-2 py-1 text-sm border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white rounded"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => saveEdit(entry.id)}
                            className="p-1.5 text-emerald-600 hover:bg-emerald-100 dark:hover:bg-emerald-900/30 rounded"
                            title={t?.("common.save") || "儲存"}
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={cancelEdit}
                            className="p-1.5 text-gray-500 hover:bg-gray-200 dark:hover:bg-gray-600 rounded"
                            title={t?.("common.cancel") || "取消"}
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                }

                return (
                  <tr
                    key={entry.id}
                    className={`hover:bg-gray-50 dark:hover:bg-gray-700/40 ${
                      !entry.enabled ? "opacity-50" : ""
                    }`}
                  >
                    <td className="px-4 py-2.5 font-semibold text-blue-600 dark:text-blue-400">
                      {entry.word}
                    </td>
                    <td className="px-4 py-2.5">
                      {aliasList.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {aliasList.map((a) => (
                            <span
                              key={a}
                              className="inline-flex items-center px-2 py-0.5 rounded bg-amber-100/80 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300 text-xs"
                            >
                              {a} → {entry.word}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-xs text-gray-400 dark:text-gray-500">
                          {t?.("settings.vocabulary.phoneticAuto") || "自動近音匹配＋防簡繁誤轉"}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 hidden sm:table-cell">
                      {entry.category && (
                        <span className="px-2 py-0.5 bg-gray-100 dark:bg-gray-600 text-gray-600 dark:text-gray-300 rounded text-xs">
                          {entry.category}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleToggleEntry(entry.id)}
                          className={`p-1.5 rounded transition-colors ${
                            entry.enabled
                              ? "text-emerald-500 hover:bg-emerald-100 dark:hover:bg-emerald-900/30"
                              : "text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-600"
                          }`}
                          title={
                            entry.enabled
                              ? t?.("settings.dictionary.disable") || "停用"
                              : t?.("settings.dictionary.enable") || "啟用"
                          }
                        >
                          {entry.enabled ? (
                            <ToggleRight className="w-4 h-4" />
                          ) : (
                            <ToggleLeft className="w-4 h-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(entry)}
                          className="p-1.5 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-600 rounded transition-colors"
                          title={t?.("common.edit") || "編輯"}
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteEntry(entry.id)}
                          className="p-1.5 text-red-500 hover:bg-red-100 dark:hover:bg-red-900/30 rounded transition-colors"
                          title={t?.("common.delete") || "刪除"}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* 統計與使用提示 */}
      {entries.length > 0 && (
        <div className="mt-2.5 text-xs text-gray-500 dark:text-gray-400">
          {t?.("settings.dictionary.total") || "共"} {entries.length}{" "}
          {t?.("settings.dictionary.items") || "個項目"}
          {entries.filter((e) => e.enabled).length < entries.length && (
            <span>
              ，{entries.filter((e) => e.enabled).length}{" "}
              {t?.("settings.dictionary.enabled") || "個啟用"}
            </span>
          )}
        </div>
      )}

      <div className="mt-4 p-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg">
        <p className="text-xs text-blue-700 dark:text-blue-300 leading-relaxed">
          <strong>{t?.("settings.hotwords.tipTitle") || "使用提示"}：</strong>
          {t?.("settings.vocabulary.tipContent") ||
            "直接新增人名或專有名詞（例如「郁文」）就會自動保護不被簡繁轉換改成「鬱文」，並透過台灣模糊音修正同音／近音錯字。若某個名字總被聽成特定別的詞，填進「常被聽錯的字」（或開啟「貼上前先確認」改字時點一下「記進詞庫」）就會 100% 鎖定替換。"}
        </p>
      </div>
    </div>
  );
};

export default VocabularyManager;
