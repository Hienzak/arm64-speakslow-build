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
            tp.apply_offline_hotwords("今天去看台機電的新聞，順便試用生生慢", words),
            "今天去看台積電的新聞，順便試用聲聲慢",
        )
        self.assertEqual(
            tp.apply_offline_hotwords("黃人勳發表新晶片", words),
            "黃仁勳發表新晶片",
        )

    def test_chinese_2char_toned_exact_match_and_false_positive_guard(self):
        words = ["台積", "聲慢"]
        # 同聲調 tai2 ji1：應替換
        self.assertEqual(
            tp.apply_offline_hotwords("明天買台機股票", words),
            "明天買台積股票",
        )
        # 不同聲調 tai4 ji2（「太急」）：不應誤蓋
        self.assertEqual(
            tp.apply_offline_hotwords("走路不要太急", words),
            "走路不要太急",
        )
        # 不同聲調 sheng1 man4 vs sheng4 man4（「剩慢」）：不應誤蓋
        self.assertEqual(
            tp.apply_offline_hotwords("這家店剩慢吞吞的", words),
            "這家店剩慢吞吞的",
        )

    def test_longest_match_priority_prevents_shorter_clobber(self):
        words = ["台積", "台積電"]
        self.assertEqual(
            tp.apply_offline_hotwords("去台機電上班", words),
            "去台積電上班",
        )

    def test_legacy_spaced_chinese_hotword_format(self):
        # 舊版 Zipformer 寫法（中文字夾空白）在離線後處理應自動收合空白比對
        words = ["聲 聲 慢", "台 積 電"]
        self.assertEqual(
            tp.apply_offline_hotwords("用生生慢講台機電", words),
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
        srv.transcription_count = 0
        srv.total_audio_duration = 0.0
        srv.precog = None
        srv._get_user_hotwords = lambda: ["台積電", "FastAPI"]
        srv._add_punctuation = MagicMock(side_effect=AssertionError("SenseVoice 不應呼叫 ct-transformer 標點"))
        srv._apply_pause_breaks = MagicMock(side_effect=AssertionError("SenseVoice 不應呼叫 _apply_pause_breaks"))

        fake_stream = MagicMock()
        fake_stream.result.text = "今天在台机殿用 fast api，很顺利。"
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


if __name__ == "__main__":
    unittest.main()
