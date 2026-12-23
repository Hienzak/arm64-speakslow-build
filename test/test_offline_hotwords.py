import os
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

import text_processing as tp

try:
    import numpy as _np
    import sherpa_server
    _HAS_NUMPY = True
except ImportError:
    _np = None
    sherpa_server = None
    _HAS_NUMPY = False


class TestOfflineHotwords(unittest.TestCase):
    def test_chinese_3plus_toneless_homophone_replacement(self):
        words = ["台積電", "聲聲慢", "黃仁勳"]
        self.assertEqual(
            tp.apply_offline_hotwords("今天去看台機電的新聞，順便試用生生慢", words, score=1.5),
            "今天去看台積電的新聞，順便試用聲聲慢",
        )
        self.assertEqual(
            tp.apply_offline_hotwords("黃人勳發表新晶片", words, score=1.5),
            "黃仁勳發表新晶片",
        )

    def test_chinese_2char_low_score_false_positive_guard(self):
        words = ["台積", "聲慢"]
        # 溫和模式（1.5）：同聲調 tai2 ji1 應替換，不同聲調不應誤蓋
        self.assertEqual(
            tp.apply_offline_hotwords("明天買台機股票", words, score=1.5),
            "明天買台積股票",
        )
        self.assertEqual(
            tp.apply_offline_hotwords("走路不要太急", words, score=1.5),
            "走路不要太急",
        )
        self.assertEqual(
            tp.apply_offline_hotwords("這家店剩慢吞吞的", words, score=1.5),
            "這家店剩慢吞吞的",
        )

    def test_2char_fuzzy_nasal_and_close_vowel_tiers(self):
        # 2 字詞分級測試：「預警」(yu4 jing3) 對比「預緊」(in↔ing)、「雨警」(聲調微偏)、「議警」(yu4↔yi4)
        words = ["預警"]
        # 1) 預緊（同聲調前後鼻音差異 yu4 jin3 ↔ yu4 jing3）：三檔全部命中
        for sc in (1.5, 2.0, 3.0):
            self.assertEqual(
                tp.apply_offline_hotwords("系統發出預緊通知", words, score=sc),
                "系統發出預警通知",
                f"score={sc} 應修正 預緊 -> 預警",
            )
        # 2) 雨警（聲調微偏 yu3 jing3）：標準 (2.0) 與強烈 (3.0) 命中
        for sc in (2.0, 3.0):
            self.assertEqual(
                tp.apply_offline_hotwords("剛剛收到雨警通知", words, score=sc),
                "剛剛收到預警通知",
                f"score={sc} 應修正 雨警 -> 預警",
            )
        # 3) 議警（同聲調高近音對 yi4 jing3 ↔ yu4 jing3）：
        #    溫和／標準不誤改，拉到強烈 (2.5~3.0) 立即修正為「預警」
        self.assertEqual(
            tp.apply_offline_hotwords("會議上議警這件事", words, score=1.5),
            "會議上議警這件事",
        )
        self.assertEqual(
            tp.apply_offline_hotwords("會議上議警這件事", words, score=2.0),
            "會議上議警這件事",
        )
        self.assertEqual(
            tp.apply_offline_hotwords("系統發出議警通知", words, score=3.0),
            "系統發出預警通知",
        )
        # 4) 即使拉到最強 (3.0)，無關日常詞絕不誤改
        safe_sentence = "這件事情心情很好，預期一起處理，沒有移情別戀"
        self.assertEqual(
            tp.apply_offline_hotwords(safe_sentence, words, score=3.0),
            safe_sentence,
        )

    def test_taiwanese_fuzzy_polyphones_and_3char_names(self):
        words = ["陳志明", "林柏翰", "林欣穎", "黃怡君", "曾國城", "冠宇"]
        # 平捲舌 + 前後鼻音（溫和即命中）
        self.assertEqual(
            tp.apply_offline_hotwords("找程子民、陳子明跟陳志民討論", words, score=1.5),
            "找陳志明、陳志明跟陳志明討論",
        )
        # 台灣異音「柏 bo2/bai3」與多音字姓氏「曾 zeng1/ceng2」
        self.assertEqual(
            tp.apply_offline_hotwords("問林博涵、林百漢跟曾國成", words, score=1.5),
            "問林柏翰、林柏翰跟曾國城",
        )
        # 標準模式（2.0）：2 字名放寬聲調（關羽→冠宇）、3 字名核心近音 1 字（王怡君→黃怡君、林心銀→林欣穎）
        self.assertEqual(
            tp.apply_offline_hotwords("請關羽、王怡君和林心銀進來", words, score=2.0),
            "請冠宇、黃怡君和林欣穎進來",
        )
        # 強烈模式（3.0）：3 字名較寬近音 1 字（陳博安→林柏翰不會亂改；林博安→林柏翰、林心儀→林欣穎）
        self.assertEqual(
            tp.apply_offline_hotwords("聯絡林博安與林心儀", words, score=3.0),
            "聯絡林柏翰與林欣穎",
        )

    def test_explicit_alias_syntax_works_at_any_score(self):
        words = ["柏翰=博涵,博安", "張瓈云＝張麗雲、張梨雲"]
        self.assertEqual(
            tp.apply_offline_hotwords("找博涵、博安跟張麗雲開會", words, score=1.0),
            "找柏翰、柏翰跟張瓈云開會",
        )
        # 同時保留原本正字的自動拼音匹配（伯翰 → 柏翰）
        self.assertEqual(
            tp.apply_offline_hotwords("問伯翰和張梨雲", words, score=2.0),
            "問柏翰和張瓈云",
        )

    def test_reduplicated_name_preserved_by_clean_transcript(self):
        words = ["王珊珊", "陳婷婷"]
        extra = tp.extract_hotword_redups(words)
        self.assertIn("珊珊", extra)
        self.assertIn("婷婷", extra)
        cleaned = tp.clean_transcript("我我找王珊珊跟陳婷婷", extra_valid_redup=extra)
        self.assertEqual(cleaned, "我找王珊珊跟陳婷婷")

    def test_streaming_hotword_formatter(self):
        self.assertEqual(tp.format_hotword_for_streaming("柏翰=博涵,博安"), "柏 翰")
        self.assertEqual(tp.format_hotword_for_streaming("台積電"), tp.to_simplified("台") + " " + tp.to_simplified("積") + " " + tp.to_simplified("電"))
        self.assertEqual(tp.format_hotword_for_streaming("FastAPI"), "FastAPI")

    def test_longest_match_priority_prevents_shorter_clobber(self):
        words = ["台積", "台積電"]
        self.assertEqual(
            tp.apply_offline_hotwords("去台機電上班", words, score=2.0),
            "去台積電上班",
        )
        self.assertEqual(
            tp.apply_offline_hotwords("去台積電上班", words, score=3.0),
            "去台積電上班",
        )

    def test_legacy_spaced_chinese_hotword_format(self):
        # 舊版 Zipformer 寫法（中文字夾空白）在離線後處理應自動收合空白比對
        words = ["聲 聲 慢", "台 積 電"]
        self.assertEqual(
            tp.apply_offline_hotwords("用生生慢講台機電", words, score=1.5),
            "用聲聲慢講台積電",
        )

    def test_english_case_and_split_space_recovery(self):
        words = ["FastAPI", "PyTorch", "TypeScript", "Next.js", "C++", "Go"]
        self.assertEqual(
            tp.apply_offline_hotwords(
                "我用 fast api 跟 py torch 寫後端，前端用 type script 和 next js，底層用 c++",
                words,
            ),
            "我用 FastAPI 跟 PyTorch 寫後端，前端用 TypeScript 和 Next.js，底層用 C++",
        )
        # 單詞邊界保護：Go 不應誤改 Google 或 going
        self.assertEqual(
            tp.apply_offline_hotwords("Google is going to use go for services", words),
            "Google is going to use Go for services",
        )
        # 中英緊鄰無空白也應正確匹配
        self.assertEqual(
            tp.apply_offline_hotwords("這個專案是用fastapi跟pytorch做的", words),
            "這個專案是用FastAPI跟PyTorch做的",
        )

    def test_mixed_cjk_and_ascii_hotwords(self):
        words = ["GPT模型", "3D列印"]
        self.assertEqual(
            tp.apply_offline_hotwords("跑 gpt 模型跟 3d 列印", words),
            "跑 GPT模型跟 3D列印",
        )

    def test_empty_inputs_and_no_builtin_interference(self):
        # 沒有使用者熱詞時原文完全不動（不套用內建 30 詞）
        self.assertEqual(tp.apply_offline_hotwords("生生慢的異步緩存", []), "生生慢的異步緩存")
        self.assertEqual(tp.apply_offline_hotwords("", ["台積電"]), "")


@unittest.skipUnless(_HAS_NUMPY, "numpy 未安裝時略過 sherpa_server 整合測試")
class TestSenseVoiceIntegration(unittest.TestCase):
    def test_hotwords_config_persists_across_restarts(self):
        with tempfile.TemporaryDirectory() as tmp:
            with patch.dict(os.environ, {"ELECTRON_USER_DATA": tmp}):
                srv1 = sherpa_server.SherpaServer.__new__(sherpa_server.SherpaServer)
                srv1.hotwords_enabled = True
                srv1.hotwords_score = 2.0
                srv1.streaming_initialized = False
                srv1.streaming_sessions = {}
                srv1._user_hotwords_cache = None
                res = srv1.set_hotwords({"enabled": True, "score": 3.0, "words": ["預警"]})
                self.assertTrue(res["success"])

                srv2 = sherpa_server.SherpaServer.__new__(sherpa_server.SherpaServer)
                srv2.hotwords_enabled = True
                srv2.hotwords_score = 2.0
                srv2._load_hotwords_config()
                self.assertTrue(srv2.hotwords_enabled)
                self.assertAlmostEqual(srv2.hotwords_score, 3.0)
                self.assertEqual(srv2._load_hotwords_file(), ["預警"])

    def test_resolve_model_subdir_prefers_appdata_and_falls_back_to_bundled(self):
        with tempfile.TemporaryDirectory() as tmp:
            app_root = os.path.join(tmp, "appdata_poc")
            exe_root = os.path.join(tmp, "exe_poc")
            sv_dir = os.path.join(app_root, "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09")
            pf_dir = os.path.join(exe_root, "sherpa-onnx-paraformer-zh-2023-09-14")
            os.makedirs(sv_dir, exist_ok=True)
            os.makedirs(pf_dir, exist_ok=True)
            with open(os.path.join(sv_dir, "model.int8.onnx"), "wb") as f:
                f.write(b"sv")
            with open(os.path.join(pf_dir, "model.int8.onnx"), "wb") as f:
                f.write(b"pf")

            srv = sherpa_server.SherpaServer.__new__(sherpa_server.SherpaServer)
            srv._poc_sherpa_roots = lambda: [app_root, exe_root]
            srv._to_ascii_path = lambda p: p

            self.assertEqual(
                srv._resolve_model_subdir("sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09", "model.int8.onnx"),
                sv_dir,
            )
            self.assertEqual(
                srv._resolve_model_subdir("sherpa-onnx-paraformer-zh-2023-09-14", "model.int8.onnx"),
                pf_dir,
            )

    def test_sensevoice_skips_punctuation_and_applies_offline_hotwords(self):
        import numpy as np

        srv = sherpa_server.SherpaServer.__new__(sherpa_server.SherpaServer)
        srv.initialized = True
        srv.vad = None
        srv.recognizer = MagicMock()
        srv.hotwords_enabled = True
        srv.hotwords_score = 3.0
        srv.transcription_count = 0
        srv.total_audio_duration = 0.0
        srv.precog = None
        srv._get_user_hotwords = lambda: ["台積電", "FastAPI", "預警"]
        srv._add_punctuation = MagicMock(side_effect=AssertionError("SenseVoice 不應呼叫 ct-transformer 標點"))
        srv._apply_pause_breaks = MagicMock(side_effect=AssertionError("SenseVoice 不應呼叫 _apply_pause_breaks"))

        fake_stream = MagicMock()
        fake_stream.result.text = "今天發出議警，在台机殿用 fast api 處理預緊。"
        fake_sv_rec = MagicMock()
        fake_sv_rec.create_stream.return_value = fake_stream
        srv._get_sensevoice_recognizer = MagicMock(return_value=fake_sv_rec)
        srv._read_wave_file = MagicMock(return_value=(np.zeros(16000, dtype=np.float32), 16000))

        with patch("os.path.exists", return_value=True):
            res = srv.transcribe_audio(
                "dummy.wav",
                options={"profile": "sensevoice", "auto_line_break": True},
            )

        self.assertTrue(res["success"], res)
        srv._add_punctuation.assert_not_called()
        srv._apply_pause_breaks.assert_not_called()
        self.assertIn("台積電", res["text"])
        self.assertIn("FastAPI", res["text"])
        self.assertEqual(res["text"].count("預警"), 2, res["text"])


if __name__ == "__main__":
    unittest.main()
