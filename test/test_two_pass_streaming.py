import base64
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

try:
    import numpy as np
    from sherpa_server import SherpaServer
    _HAS_NUMPY = True
except ImportError:
    np = None
    SherpaServer = None
    _HAS_NUMPY = False


class _FakeOnlineRecognizer:
    def __init__(self):
        self.draft_text = "正在测试fast api与台机电"
        self.endpoint_flag = False
        self.reset_calls = 0

    def create_stream(self):
        return _FakeOnlineStream()

    def is_ready(self, stream):
        return stream.pending_decode

    def decode_stream(self, stream):
        stream.pending_decode = False

    def get_result(self, stream):
        return self.draft_text if stream.fed_samples > 0 else ""

    def is_endpoint(self, _stream):
        return self.endpoint_flag

    def reset(self, stream):
        self.reset_calls += 1
        stream.fed_samples = 0
        stream.pending_decode = False


class _FakeOnlineStream:
    def __init__(self):
        self.fed_samples = 0
        self.pending_decode = False
        self.finished = False

    def accept_waveform(self, _rate, samples):
        self.fed_samples += len(samples)
        self.pending_decode = True

    def input_finished(self):
        self.finished = True


def _make_pcm_b64(duration_sec, amplitude=0.0, freq_hz=440.0, rate=16000):
    n = int(round(duration_sec * rate))
    if amplitude <= 0.0:
        arr = np.zeros(n, dtype=np.int16)
    else:
        t = np.arange(n, dtype=np.float32) / float(rate)
        wave = np.sin(2.0 * np.pi * freq_hz * t) * amplitude
        arr = np.clip(wave * 32767.0, -32768, 32767).astype(np.int16)
    return base64.b64encode(arr.tobytes()).decode("ascii")


@unittest.skipUnless(_HAS_NUMPY, "numpy 未安裝時略過 Two-Pass 串流整合測試")
class TestTwoPassStreaming(unittest.TestCase):
    def _build_server(self, with_pass1=True):
        srv = SherpaServer()
        srv.initialized = True
        srv.hotwords_enabled = True
        srv.hotwords_score = 2.5
        srv._get_user_hotwords = lambda: ["台積電", "FastAPI", "郁文=宇文"]

        if with_pass1:
            srv.streaming_initialized = True
            srv.streaming_recognizer = _FakeOnlineRecognizer()
        else:
            srv.streaming_initialized = False
            srv.initialize_streaming = lambda: {
                "success": False,
                "error": "串流模型尚未下載",
                "type": "streaming_model_not_found",
            }

        self.pass2_calls = []

        def fake_pass2(seg_samples, refine_profile):
            self.pass2_calls.append((len(seg_samples), refine_profile))
            return "宇文正在测试 fast api 与台机电。", "sensevoice", True

        srv._pass2_transcribe_fn = fake_pass2
        return srv

    def test_idle_silence_skips_decode_and_preserves_preroll(self):
        srv = self._build_server(with_pass1=True)
        init_res = srv.stream_init("s1", {"two_pass": True, "source_label": "Google Chrome"})
        self.assertTrue(init_res["success"])
        self.assertTrue(init_res["pass1_available"])

        # 送入 3 段 100ms 待機靜音：不應觸發任何語音或 Pass-2 解碼
        sil_b64 = _make_pcm_b64(0.1, amplitude=0.0)
        for _ in range(3):
            res = srv.stream_feed("s1", sil_b64, is_final=False)
            self.assertTrue(res["success"])
            self.assertFalse(res["is_speech"])
            self.assertEqual(res["draft_text"], "")
            self.assertEqual(res["committed_segments"], [])
        self.assertEqual(len(self.pass2_calls), 0)

        # 開始講話 0.4s：應立即吐出繁體草稿，且把先前 0.3s pre-roll 一併納入語句緩衝
        speech_b64 = _make_pcm_b64(0.2, amplitude=0.18)
        r1 = srv.stream_feed("s1", speech_b64, is_final=False)
        r2 = srv.stream_feed("s1", speech_b64, is_final=False)
        self.assertTrue(r1["is_speech"])
        self.assertIn("正在測試", r2["draft_text"])
        self.assertEqual(r2["committed_segments"], [])

        # 停頓 0.6s 靜音：觸發句末端點與 Pass-2 SenseVoice + 個人詞庫精修
        for _ in range(3):
            r_sil = srv.stream_feed("s1", _make_pcm_b64(0.2, amplitude=0.0), is_final=False)

        self.assertEqual(len(self.pass2_calls), 1)
        # 緩衝長度應包含 0.3s pre-roll + 0.4s 語音 + 0.6s 尾靜音 = 1.3s (20800 samples)
        fed_len, prof = self.pass2_calls[0]
        self.assertGreaterEqual(fed_len, int(16000 * 1.1))
        self.assertEqual(prof, "auto")

        self.assertTrue(r_sil["is_endpoint"])
        self.assertEqual(r_sil["draft_text"], "")
        self.assertEqual(len(r_sil["committed_segments"]), 1)
        seg = r_sil["committed_segments"][0]
        self.assertEqual(seg["source"], "Google Chrome")
        self.assertEqual(seg["engine"], "sensevoice")
        self.assertIn("郁文", seg["text"])
        self.assertIn("FastAPI", seg["text"])
        self.assertIn("台積電", seg["text"])

    def test_dual_concurrent_sessions_do_not_interfere(self):
        srv = self._build_server(with_pass1=True)
        srv.stream_init("caption-remote", {"two_pass": True, "source_label": "Zoom"})
        srv.stream_init("caption-mic", {"two_pass": True, "source_label": "我"})

        speech_b64 = _make_pcm_b64(0.3, amplitude=0.2)
        srv.stream_feed("caption-remote", speech_b64)
        srv.stream_feed("caption-mic", _make_pcm_b64(0.1, amplitude=0.0))

        end_remote = srv.stream_end("caption-remote")
        end_mic = srv.stream_end("caption-mic")

        self.assertTrue(end_remote["success"])
        self.assertEqual(len(end_remote["segments"]), 1)
        self.assertEqual(end_remote["segments"][0]["source"], "Zoom")
        self.assertIn("郁文", end_remote["final_text"])

        self.assertTrue(end_mic["success"])
        self.assertEqual(end_mic["final_text"], "")
        self.assertEqual(len(end_mic["segments"]), 0)

    def test_vad_only_fallback_works_without_streaming_zipformer_model(self):
        srv = self._build_server(with_pass1=False)
        init_res = srv.stream_init("lite-session", {"two_pass": True, "allow_vad_only": True})
        self.assertTrue(init_res["success"])
        self.assertFalse(init_res["pass1_available"])

        srv.stream_feed("lite-session", _make_pcm_b64(0.35, amplitude=0.22))
        r_commit = srv.stream_feed("lite-session", _make_pcm_b64(0.6, amplitude=0.0))
        self.assertEqual(len(r_commit["committed_segments"]), 1)
        self.assertIn("FastAPI", r_commit["committed_segments"][0]["text"])

    def test_english_all_caps_normalization_and_filler_hallucination_suppression(self):
        import text_processing as tp

        self.assertEqual(
            tp.normalize_english_case("HELLO WORLD THIS IS AN API TEST"),
            "Hello world this is an API test",
        )
        self.assertEqual(
            tp.normalize_english_case("I'M USING CPU AND GPU ON ARM64"),
            "I'm using CPU and GPU on ARM64",
        )
        # 個人詞庫覆寫仍維持精確大小寫
        norm = tp.normalize_english_case("WE USE FAST API WITH PY TORCH")
        self.assertEqual(
            tp.apply_offline_hotwords(norm, ["FastAPI", "PyTorch"], score=2.0),
            "We use FastAPI with PyTorch",
        )

        # 低能量單字語氣幻聽（「嗯。」）在無草稿時應被過濾，不輸出假字幕
        srv = self._build_server(with_pass1=False)
        srv._pass2_transcribe_fn = lambda _seg, _prof: ("嗯。", "sensevoice", True)
        srv.stream_init("hallu-session", {"two_pass": True, "allow_vad_only": True})
        srv.stream_feed("hallu-session", _make_pcm_b64(0.35, amplitude=0.015))
        r_commit = srv.stream_feed("hallu-session", _make_pcm_b64(0.6, amplitude=0.0))
        self.assertEqual(r_commit["committed_segments"], [])
        self.assertEqual(r_commit["full_text"], "")


if __name__ == "__main__":
    unittest.main()
