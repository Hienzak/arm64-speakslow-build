#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Sherpa-ONNX ASR 服務器
使用 ONNX Runtime 進行高速離線語音識別
比 FunASR PyTorch 版本快 10+ 倍，記憶體省 75%
"""

import sys
import json
import os
import logging
import traceback
import signal
import tempfile
import wave
import numpy as np

try:
    from power_qos import disable_power_throttling
except ImportError:  # 沒帶到這個檔的環境（例如 web 版容器）照常啟動
    def disable_power_throttling():
        return False

# 文字後處理層（簡轉繁/清理/標點規則/列點），抽至 text_processing.py
from text_processing import (
    to_traditional,
    to_simplified,
    clean_transcript,
    apply_punct_rules,
    strip_short_trailing_period,
    apply_emoji,
    format_lists,
    set_format_lists_enabled,
    localize_english_punct,
    smart_join,
    set_custom_emojis,
    get_builtin_emojis,
    apply_offline_hotwords,
    extract_hotword_redups,
    format_hotword_for_streaming,
    normalize_english_case,
    is_filler_hallucination,
)

# 設置日誌
def get_log_path():
    if "ELECTRON_USER_DATA" in os.environ:
        log_dir = os.path.join(os.environ["ELECTRON_USER_DATA"], "logs")
    else:
        log_dir = os.path.join(tempfile.gettempdir(), "ququ_logs")
    os.makedirs(log_dir, exist_ok=True)
    return os.path.join(log_dir, "sherpa_server.log")

log_file_path = get_log_path()

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(message)s",
    handlers=[
        logging.FileHandler(log_file_path, encoding="utf-8"),
        logging.StreamHandler(),
    ],
)
logger = logging.getLogger(__name__)
logger.info(f"Sherpa-ONNX 服務器日誌文件: {log_file_path}")


def add_punctuation(text):
    """
    基於規則的簡易中文標點恢復
    使用連接詞分句 + 語氣詞 + 句末標點
    """
    if not text or not text.strip():
        return text

    import re
    text = text.strip()

    # 問句結尾詞（在句末時表示疑問）
    question_endings = ['嗎', '吗', '呢', '麼', '么']

    # 疑問詞（出現在文中表示疑問句）
    question_words = [
        '什麼', '什么', '怎麼', '怎么', '為什麼', '为什么',
        '哪裡', '哪里', '哪個', '哪个', '誰', '谁',
        '幾個', '几个', '多少', '是否', '能否', '可否',
        '有沒有', '有没有', '是不是', '會不會', '会不会',
        '怎樣', '怎样', '如何', '為何', '为何',
    ]

    # === 在這些詞【後面】加逗號 ===
    # 語氣詞（後面加逗號）
    particles_after = [
        '嘛', '啦', '呀', '囉', '咯', '噢', '唷',
        '哎', '欸', '啊', '喔', '哦', '嗯', '呃',
    ]

    # 疑問短語（後面加逗號或問號）
    question_phrases_after = [
        '不是嗎', '不是吗', '對不對', '对不对', '是不是',
        '好不好', '行不行', '可不可以', '對吧', '对吧',
        '是吧', '好嗎', '好吗',
    ]

    # === 在這些詞【前面】加逗號 ===
    # 注意：只放「幾乎一定是連接詞」的詞，避免誤判
    # 重要：長詞必須放在短詞前面，否則短詞會先匹配導致長詞被拆開
    sentence_starters = [
        # 「可」開頭的轉折（「可每當」「可每次」移到結構性斷句處理，避免衝突）
        '可現在', '可现在', '可他', '可她', '可我', '可你',
        '可這', '可这', '可那', '可誰', '可谁', '可當', '可当',
        # 長詞優先（這些很安全）
        '換句話說', '换句话说', '例如說', '例如说', '比如說', '比如说',
        '沒想到', '没想到', '想不到', '不是嗎', '不是吗',
        '要不是', '此時此刻', '此时此刻',
        # 轉折/連接（常用且安全的）
        '然後', '然后', '接著', '接着', '之後', '之后',
        '所以', '但是', '不過', '不过', '可是',
        '而且', '並且', '并且', '或者', '還是', '还是',
        '雖然', '虽然', '即使',
        '首先', '其次', '最後', '最后', '另外', '此外',
        '總之', '总之', '反正', '難怪', '难怪',
        '其實', '其实', '原來', '原来', '後來', '后来',
        '不然', '否則', '否则',
        '於是', '于是',
        '畢竟', '毕竟', '終於', '终于',
        '當然', '当然', '幸好', '幸虧', '幸亏',
        '竟是', '竟然', '居然',
        # 轉折代詞（這些很安全）
        '而他', '而她', '而我', '而你', '而它',
        '但他', '但她', '但我', '但你', '但它',
        # 強調詞
        '至少', '起碼', '起码',
        # 主詞+副詞（新句子開頭的強信號）
        # X就
        '我就', '你就', '他就', '她就', '它就',
        '我們就', '我们就', '你們就', '你们就', '他們就', '他们就',
        # X也
        '我也', '你也', '他也', '她也', '它也',
        '我們也', '我们也', '你們也', '你们也', '他們也', '他们也',
        # X又
        '我又', '你又', '他又', '她又', '它又',
        # X才
        '我才', '你才', '他才', '她才', '它才',
        # X都
        '我都', '你都', '他都', '她都', '它都',
        # X會/要/能/可
        '我會', '我会', '你會', '你会', '他會', '他会', '她會', '她会',
        '我要', '你要', '他要', '她要',
        '我能', '你能', '他能', '她能',
        '我可', '你可', '他可', '她可',
        # X便/正/在
        '我便', '你便', '他便', '她便',
        '我正', '你正', '他正', '她正',
        # 這就/那就
        '這就', '这就', '那就',
        # 讓步/對比
        '卻', '却', '反而', '偏偏',
        # 時間/條件開頭
        '自從', '自从', '直到', '等到', '過了', '过了',
        # 「每次」「每當」容易跟「可每當」衝突，用結構性斷句處理
        '當他', '當她', '當我', '當你', '當它', '当他', '当她', '当我', '当你', '当它',
        # 條件/假設
        '不需要', '不管',
        # 補充說明
        '也沒有', '也没有',
    ]

    # 檢查整段是否為問句
    is_question = any(text.endswith(w) for w in question_endings) or \
                  any(w in text for w in question_words)

    # 注意：移除了短句 early return，因為短句也可能需要斷句
    # 例如「她笑了笑他也跟著笑」只有 9 字但需要斷成「她笑了笑，他也跟著笑」

    result = text

    # 0. 保護複合詞（避免被錯誤斷開）
    # 用特殊標記暫時替換（保護詞不會被內部拆開）
    protected_words = [
        '自然而然', '理所當然', '理所当然', '順其自然', '顺其自然',
        '因此', '為此', '为此',  # 「因此」單獨出現才斷，不是「也沒有因此」
    ]
    for i, word in enumerate(protected_words):
        result = result.replace(word, f'__PROTECTED_{i}__')

    # 1. 在語氣詞後面加逗號
    for word in particles_after:
        # 語氣詞後面如果還有字，就加逗號
        pattern = f'({word})([^，。？！、；：])'
        result = re.sub(pattern, r'\1，\2', result)

    # 2. 在疑問短語後面加逗號
    for phrase in question_phrases_after:
        pattern = f'({phrase})([^，。？！、；：])'
        result = re.sub(pattern, r'\1，\2', result)

    # 3. 在句子連接詞前加逗號
    for word in sentence_starters:
        pattern = f'([^，。？！、；：])({word})'
        result = re.sub(pattern, r'\1，\2', result)

    # 4. 結構性斷句（「當...的時候」「如果...的話」等）
    # 處理順序很重要：長模式先處理，處理後保護，避免短模式拆開

    # 4.1 先處理最長的「可每當...的時候」並保護
    long_patterns = [
        (r'([^，。？！、；：])(可每當[^，。？！、；：]{1,15}的時候)', '可每當', '__KEMEIDANG__'),
        (r'([^，。？！、；：])(可每当[^，。？！、；：]{1,15}的时候)', '可每当', '__KEMEIDANG2__'),
        (r'([^，。？！、；：])(可每次)', '可每次', '__KEMEICI__'),
        (r'([^，。？！、；：])(每當[^，。？！、；：]{1,15}的時候)', '每當', '__MEIDANG__'),
        (r'([^，。？！、；：])(每当[^，。？！、；：]{1,15}的时候)', '每当', '__MEIDANG2__'),
    ]
    for pattern, word, placeholder in long_patterns:
        result = re.sub(pattern, r'\1，\2', result)
        result = result.replace(word, placeholder)

    # 4.2 處理短模式
    short_patterns = [
        r'([^，。？！、；：])(每次)',
        r'([^，。？！、；：])(每回)',
        r'([^，。？！、；：])(當[^，。？！、；：]{1,15}的時候)',
        r'([^，。？！、；：])(当[^，。？！、；：]{1,15}的时候)',
        r'([^，。？！、；：])(如果[^，。？！、；：]{1,15}的話)',
        r'([^，。？！、；：])(如果[^，。？！、；：]{1,15}的话)',
    ]
    for pattern in short_patterns:
        result = re.sub(pattern, r'\1，\2', result)

    # 4.3 還原保護的詞
    for pattern, word, placeholder in long_patterns:
        result = result.replace(placeholder, word)

    # 還原被保護的詞
    for i, word in enumerate(protected_words):
        result = result.replace(f'__PROTECTED_{i}__', word)

    # 清理連續和重複的標點
    result = re.sub(r'，+', '，', result)  # 連續逗號
    result = re.sub(r'。+', '。', result)  # 連續句號
    result = re.sub(r'？+', '？', result)  # 連續問號
    result = re.sub(r'[。，]+(?=[。？])', '', result)  # 句號/逗號後面跟著句號/問號，移除前面的
    result = re.sub(r'。，', '，', result)  # 句號後面逗號，保留逗號
    result = re.sub(r'，。', '。', result)  # 逗號後面句號，保留句號

    # 移除開頭的標點
    result = re.sub(r'^[，。？！]+', '', result)

    # 加上句末標點
    if result and result[-1] not in '，。？！、；：':
        if is_question:
            result += '？'
        else:
            result += '。'

    return result


class SherpaServer:
    _SUPPORTED_SENSEVOICE_LANGS = ("auto", "zh", "en", "ja", "ko", "yue")

    def __init__(self, model_dir=None):
        self.recognizer = None  # 離線辨識器 (Paraformer)
        self.streaming_recognizer = None  # 串流辨識器 (Zipformer)
        self.vad = None  # Silero VAD 模型（離線與 precog 專用）
        self.whisper_recognizer = None  # Whisper small（精準/重辨救援，延遲載入）
        self._sensevoice_recognizer = None  # 相容指標：指向最近使用的 SenseVoice 實例
        self._sensevoice_recognizers = {}   # language -> OfflineRecognizer（最多快取 2 個語系，控管記憶體）
        self.punc_model = None  # sherpa-onnx ct-transformer 標點模型
        self.initialized = False
        self.streaming_initialized = False
        self.running = True
        self.transcription_count = 0
        self.total_audio_duration = 0.0
        self.vad_skipped_duration = 0.0  # 被 VAD 跳過的靜音時長

        # 串流會話管理
        self.streaming_sessions = {}  # session_id -> stream object

        # 熱詞設定（從 hotwords_config.json 載入持久化的開關與強度，預設 2.0 均衡模式）
        self.hotwords_file = None  # 熱詞檔案路徑
        self.hotwords_score = 2.0  # 熱詞分數 (1.0-3.0)
        self.hotwords_enabled = True  # 是否啟用熱詞
        self._user_hotwords_cache = None  # (mtime_ns, size, words) 快取，避免每次轉錄重讀磁碟
        self._load_hotwords_config()

        # 串流 VAD 設定
        self.streaming_vad_enabled = True  # 串流模式啟用 VAD
        self.streaming_vad_threshold = 0.005  # 能量閾值（RMS），調低以捕捉小聲語音
        self.streaming_vad_skipped = 0  # 跳過的 chunk 數
        self.streaming_vad_total = 0  # 總 chunk 數

        # 動態執行緒數：根據 CPU 核心數調整，最多 8 執行緒
        self.num_threads = min(os.cpu_count() or 4, 8)
        logger.info(f"動態執行緒數: {self.num_threads} (CPU 核心: {os.cpu_count()})")

        # 推論提供者 (provider)：cpu / cuda / directml 等
        # 透過環境變數 SHERPA_PROVIDER 控制，預設 cpu。
        # 設為 cuda 可使用 NVIDIA GPU 加速（需安裝 CUDA 版 sherpa-onnx）。
        self.provider = os.environ.get("SHERPA_PROVIDER", "cpu").strip().lower() or "cpu"
        logger.info(f"推論提供者 (provider): {self.provider}")

        # 模型目錄
        self.model_dir = model_dir or self._find_model_dir()
        self.streaming_model_dir = self._find_streaming_model_dir()
        self.punct_model_dir = self._find_punct_model_dir()

        signal.signal(signal.SIGTERM, self._signal_handler)
        signal.signal(signal.SIGINT, self._signal_handler)

    @staticmethod
    def _to_ascii_path(p):
        """sherpa-onnx 在 Windows 無法從含非 ASCII（中文）路徑載入模型
        （會丟 'invalid unordered_map<K,T> key'）。路徑含非 ASCII 時轉成 8.3 短檔名（純 ASCII）。
        macOS 無此問題，直接回傳原路徑。"""
        if os.name != "nt":
            return p
        try:
            if not p or all(ord(c) < 128 for c in p):
                return p
            if os.path.exists(p):
                import ctypes
                buf = ctypes.create_unicode_buffer(32768)
                if ctypes.windll.kernel32.GetShortPathNameW(p, buf, 32768):
                    short = buf.value
                    if short and all(ord(c) < 128 for c in short):
                        return short
        except Exception:
            pass
        return p

    def _poc_sherpa_roots(self):
        """所有可能的 poc-sherpa 根目錄（按優先序：AppData 下載 > 打包 exe 旁 > 開發目錄）。"""
        roots = []
        user_data = os.environ.get("ELECTRON_USER_DATA")
        if user_data:
            roots.append(os.path.join(user_data, "models", "poc-sherpa"))
        if getattr(sys, "frozen", False):
            roots.append(os.path.join(os.path.dirname(sys.executable), "poc-sherpa"))
        roots.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), "poc-sherpa"))
        return roots

    def _poc_sherpa_dir(self):
        """模型根目錄。打包後優先用 userData/models/poc-sherpa（首次下載的位置），
        否則用程式旁的 poc-sherpa（開發 / 後備）。回傳前轉成 ASCII 安全路徑。"""
        result = None
        for cand in self._poc_sherpa_roots():
            if os.path.isdir(cand):
                result = cand
                break
        if result is None:
            result = self._poc_sherpa_roots()[-1]
        # 轉 ASCII：先試 8.3 短檔名；仍含非 ASCII（中文帳號 + 8.3 關閉）則複製到 ProgramData
        result = self._to_ascii_path(result)
        if result and any(ord(c) >= 128 for c in result):
            result = self._copy_models_to_ascii(result)
        return result

    @staticmethod
    def _copy_subdir_to_ascii(src, rel_name):
        """單一模型目錄的非 ASCII 路徑救援：複製到 C:\\ProgramData\\SpeakSlow\\poc-sherpa\\<rel_name>。"""
        if os.name != "nt":
            return src
        try:
            import shutil
            program_data = os.environ.get("ProgramData", r"C:\ProgramData")
            dst = os.path.join(program_data, "SpeakSlow", "poc-sherpa", rel_name)
            marker = os.path.join(dst, ".copy_complete")
            if os.path.exists(marker):
                return dst
            logger.info(f"模型路徑含非 ASCII，複製單一模型到 ASCII 路徑: {dst}")
            if os.path.isdir(dst):
                shutil.rmtree(dst, ignore_errors=True)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copytree(src, dst)
            with open(marker, "w") as f:
                f.write("ok")
            return dst
        except Exception as e:
            logger.error(f"複製單一模型到 ASCII 路徑失敗，沿用原路徑: {e}")
            return src

    def _resolve_model_subdir(self, folder_name, key_file=None):
        """逐個模型尋找子目錄：先找 AppData，再找安裝目錄旁，避免新舊模型分散兩處互相遮蔽。"""
        for root in self._poc_sherpa_roots():
            cand = os.path.join(root, folder_name)
            found = os.path.exists(os.path.join(cand, key_file)) if key_file else os.path.isdir(cand)
            if found:
                ascii_cand = self._to_ascii_path(cand)
                if ascii_cand and any(ord(c) >= 128 for c in ascii_cand):
                    ascii_cand = self._copy_subdir_to_ascii(ascii_cand, folder_name)
                return ascii_cand
        return os.path.join(self._poc_sherpa_dir(), folder_name)

    def _resolve_model_file(self, filename):
        """逐個根目錄尋找單一模型檔（如 silero_vad.onnx）。"""
        for root in self._poc_sherpa_roots():
            cand = os.path.join(root, filename)
            if os.path.exists(cand):
                ascii_cand = self._to_ascii_path(cand)
                if ascii_cand and any(ord(c) >= 128 for c in ascii_cand):
                    try:
                        import shutil
                        program_data = os.environ.get("ProgramData", r"C:\ProgramData")
                        dst = os.path.join(program_data, "SpeakSlow", "poc-sherpa", filename)
                        if not os.path.exists(dst):
                            os.makedirs(os.path.dirname(dst), exist_ok=True)
                            shutil.copy2(cand, dst)
                        return dst
                    except Exception:
                        pass
                return ascii_cand
        return os.path.join(self._poc_sherpa_dir(), filename)

    @staticmethod
    def _copy_models_to_ascii(src):
        """最後保險：8.3 短名也救不了時（中文使用者名 + 8.3 關閉），
        把模型複製到保證 ASCII 的 C:\\ProgramData\\SpeakSlow（與使用者名無關）。
        macOS 無此問題，直接回傳原路徑。"""
        if os.name != "nt":
            return src
        try:
            import shutil
            program_data = os.environ.get("ProgramData", r"C:\ProgramData")
            dst = os.path.join(program_data, "SpeakSlow", "poc-sherpa")
            marker = os.path.join(dst, ".copy_complete")
            if os.path.exists(marker):
                return dst
            logger.info(f"模型路徑含非 ASCII，首次複製到 ASCII 路徑（約需數十秒）: {dst}")
            if os.path.isdir(dst):
                shutil.rmtree(dst, ignore_errors=True)
            shutil.copytree(src, dst)
            with open(marker, "w") as f:
                f.write("ok")
            return dst
        except Exception as e:
            logger.error(f"複製模型到 ASCII 路徑失敗，沿用原路徑: {e}")
            return src

    def _find_model_dir(self):
        """尋找 sherpa-onnx 離線模型目錄 (Paraformer)"""
        # 優先查找各 poc-sherpa 目錄
        poc_model = self._resolve_model_subdir("sherpa-onnx-paraformer-zh-2023-09-14", "model.int8.onnx")
        if os.path.exists(poc_model):
            return poc_model

        # 查找用戶緩存目錄
        cache_dir = os.path.expanduser("~/.cache/sherpa-onnx")
        model_name = "sherpa-onnx-paraformer-zh-2023-09-14"
        cache_model = os.path.join(cache_dir, model_name)
        if os.path.exists(cache_model):
            return cache_model

        return poc_model  # 默認返回 poc 路徑

    def _find_streaming_model_dir(self):
        """尋找 sherpa-onnx 串流模型目錄 (Zipformer)"""
        return self._resolve_model_subdir(
            "sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20",
            "tokens.txt",
        )

    def _find_punct_model_dir(self):
        """尋找 sherpa-onnx 標點模型目錄 (ct-transformer)"""
        return self._resolve_model_subdir(
            "sherpa-onnx-punct-ct-transformer-zh-en-vocab272727-2024-04-12",
            "model.onnx",
        )

    def _signal_handler(self, signum, frame):
        logger.info(f"收到信號 {signum}，準備退出...")
        self.running = False

    def _init_vad(self):
        """初始化 Silero VAD 模型"""
        try:
            import sherpa_onnx

            # 查找 VAD 模型
            vad_model_path = self._resolve_model_file("silero_vad.onnx")

            if not os.path.exists(vad_model_path):
                logger.warning(f"Silero VAD 模型不存在: {vad_model_path}，將跳過 VAD")
                self.vad = None
                return

            # 配置 VAD 參數
            vad_config = sherpa_onnx.VadModelConfig()
            vad_config.silero_vad.model = vad_model_path
            vad_config.silero_vad.threshold = 0.4  # 語音檢測閾值（從 0.5 降低，捕捉更多輕聲）
            vad_config.silero_vad.min_silence_duration = 0.25  # 最小靜音時長（秒）
            vad_config.silero_vad.min_speech_duration = 0.15  # 最小語音時長（從 0.25 降低，保留短詞）
            vad_config.silero_vad.max_speech_duration = 15.0  # 最大語音時長（秒）
            vad_config.silero_vad.window_size = 512  # 窗口大小
            vad_config.sample_rate = 16000
            vad_config.num_threads = self.num_threads

            self.vad = sherpa_onnx.VoiceActivityDetector(vad_config, buffer_size_in_seconds=30)
            logger.info("Silero VAD 初始化成功")

        except Exception as e:
            logger.warning(f"Silero VAD 初始化失敗: {e}，將跳過 VAD")
            self.vad = None

    def _transcribe_samples(self, samples, sample_rate, recognizer=None):
        """辨識單一段音訊樣本，回傳原始文字（不含標點/繁簡轉換）。
        可指定 recognizer（如 Whisper），預設用 Paraformer。"""
        rec = recognizer or self.recognizer
        stream = rec.create_stream()
        stream.accept_waveform(sample_rate, samples)
        rec.decode_stream(stream)
        return (stream.result.text or "").strip()

    def _apply_pause_breaks(self, result, break_gap=1.1):
        """用逐字時間戳的「停頓」插入換行：字間隔 >= break_gap 秒視為一次斷句，插入 \\n。
        連續講話約 0.1~0.2s，真正停頓 0.5~2.7s，分得很開。
        英文 token 是 BPE 子詞（如 eng@@ / li@@ / sh）：@@ 表「接續」，
        重組時須去掉 @@ 並只在「完整單詞之間」補空格，否則輸出會漏出 @ 符號。
        重組結果與 result.text 差太多時放棄斷行，回傳原文字。"""
        text = (getattr(result, "text", "") or "").strip()
        tokens = list(getattr(result, "tokens", []) or [])
        ts = list(getattr(result, "timestamps", []) or [])
        if not tokens or len(ts) != len(tokens) or len(tokens) < 2:
            return text

        def _is_ascii_alnum(ch):
            return ch.isascii() and ch.isalnum()

        pieces = []
        prev_end_ascii = False   # 前一個 token 以英數結尾
        prev_continues = False   # 前一個 token 帶 @@（子詞未完）
        for i, tok in enumerate(tokens):
            if i > 0 and ts[i] - ts[i - 1] >= break_gap:
                pieces.append("\n")
                prev_end_ascii = False
                prev_continues = False
            t = tok
            continues = t.endswith("@@")
            if continues:
                t = t[:-2]
            if not t:
                prev_continues = continues
                continue
            # 兩個獨立英文單詞之間補空格（子詞接續中不補）
            if (_is_ascii_alnum(t[0]) and prev_end_ascii and not prev_continues):
                pieces.append(" ")
            pieces.append(t)
            prev_end_ascii = _is_ascii_alnum(t[-1])
            prev_continues = continues
        rebuilt = "".join(pieces)
        # 與 result.text（去空白比較）差太多 → 對齊失敗，放棄斷行
        plain_rebuilt = rebuilt.replace("\n", "").replace(" ", "")
        plain_text = text.replace(" ", "")
        if abs(len(plain_rebuilt) - len(plain_text)) > max(3, int(len(plain_text) * 0.15)):
            return text
        return rebuilt.strip()

    def _get_fast_recognizer(self):
        """快速模式：paraformer-small（~80MB）。弱 CPU 上快 2~3 倍，精度小降。
        延遲載入；模型未安裝時丟例外，呼叫端回退標準模型。"""
        if getattr(self, "_fast_recognizer", None) is not None:
            return self._fast_recognizer
        import sherpa_onnx
        mdir = self._resolve_model_subdir(
            "sherpa-onnx-paraformer-zh-small-2024-03-09",
            "model.int8.onnx",
        )
        model_path = os.path.join(mdir, "model.int8.onnx")
        tokens_path = os.path.join(mdir, "tokens.txt")
        if not (os.path.exists(model_path) and os.path.exists(tokens_path)):
            raise RuntimeError("快速模型未安裝（sherpa-onnx-paraformer-zh-small）")
        import time as _t
        t0 = _t.time()
        self._fast_recognizer = sherpa_onnx.OfflineRecognizer.from_paraformer(
            paraformer=model_path,
            tokens=tokens_path,
            num_threads=self.num_threads,
            sample_rate=16000,
            feature_dim=80,
            decoding_method="greedy_search",
            provider="cpu",
        )
        logger.info(f"快速模型（paraformer-small）載入完成，耗時 {_t.time()-t0:.2f}s")
        return self._fast_recognizer

    @classmethod
    def _normalize_asr_language(cls, lang):
        """將前端傳來的辨識語言代碼正規化為 SenseVoice 支援的代碼（auto/zh/en/ja/ko/yue）。"""
        val = (lang or "auto").strip().lower()
        if val in ("zh-tw", "zh-cn", "zh-hant", "zh-hans", "zh", "chinese"):
            return "zh"
        if val in ("en-us", "en-gb", "en", "english"):
            return "en"
        if val in ("ja-jp", "ja", "jp", "japanese"):
            return "ja"
        if val in ("ko-kr", "ko", "kr", "korean"):
            return "ko"
        if val in ("yue", "zh-hk", "cantonese"):
            return "yue"
        return "auto"

    def _create_session_vad(self):
        """建立串流／即時字幕會話專用的 Silero VAD 實例，與 precog／離線 self.vad 完全隔離。"""
        try:
            import sherpa_onnx

            vad_model_path = self._resolve_model_file("silero_vad.onnx")
            if not os.path.exists(vad_model_path):
                return None

            vad_config = sherpa_onnx.VadModelConfig()
            vad_config.silero_vad.model = vad_model_path
            # 略低於離線 0.40，確保 Discord 壓縮語音或低音量對話也能穩定檢出人聲
            vad_config.silero_vad.threshold = 0.32
            vad_config.silero_vad.min_silence_duration = 0.25
            vad_config.silero_vad.min_speech_duration = 0.14
            vad_config.silero_vad.max_speech_duration = 15.0
            vad_config.silero_vad.window_size = 512
            vad_config.sample_rate = 16000
            vad_config.num_threads = 1

            return sherpa_onnx.VoiceActivityDetector(vad_config, buffer_size_in_seconds=30)
        except Exception as e:
            logger.debug(f"建立會話專用 Silero VAD 失敗，略過: {e}")
            return None

    def _get_sensevoice_recognizer(self, language="auto"):
        """多語模式：SenseVoiceSmall int8（~158MB 壓縮檔，內建標點與 ITN）。
        支援指定 language（auto / zh / en / ja / ko / yue），最多同時快取 2 個語系實例控管記憶體。
        延遲載入；模型未就緒時丟例外，呼叫端自動退回標準 Paraformer。"""
        lang = self._normalize_asr_language(language)
        cache = getattr(self, "_sensevoice_recognizers", None)
        if cache is None:
            cache = {}
            self._sensevoice_recognizers = cache

        if lang in cache and cache[lang] is not None:
            self._sensevoice_recognizer = cache[lang]
            return cache[lang]

        import sherpa_onnx
        mdir = self._resolve_model_subdir(
            "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09",
            "model.int8.onnx",
        )
        model_path = os.path.join(mdir, "model.int8.onnx")
        tokens_path = os.path.join(mdir, "tokens.txt")
        if not (os.path.exists(model_path) and os.path.exists(tokens_path)):
            raise RuntimeError(
                "SenseVoice 模型未安裝（sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09）"
            )

        # 控制快取上限：超過 2 個語系時先釋放最舊的一個，避免長期切換語系造成記憶體膨脹
        while len(cache) >= 2:
            oldest_lang = next(iter(cache))
            del cache[oldest_lang]

        import time as _t
        t0 = _t.time()
        try:
            rec = sherpa_onnx.OfflineRecognizer.from_sense_voice(
                model=model_path,
                tokens=tokens_path,
                num_threads=self.num_threads,
                sample_rate=16000,
                feature_dim=80,
                language=lang,
                use_itn=True,
                provider=self.provider,
            )
        except Exception as e:
            if self.provider != "cpu":
                logger.warning(f"SenseVoice 使用 provider={self.provider} 失敗，自動退回 cpu: {e}")
                rec = sherpa_onnx.OfflineRecognizer.from_sense_voice(
                    model=model_path,
                    tokens=tokens_path,
                    num_threads=self.num_threads,
                    sample_rate=16000,
                    feature_dim=80,
                    language=lang,
                    use_itn=True,
                    provider="cpu",
                )
            else:
                raise
        cache[lang] = rec
        self._sensevoice_recognizer = rec
        logger.info(
            f"SenseVoiceSmall 模型載入完成，耗時 {_t.time()-t0:.2f}s (language={lang}, use_itn=True)"
        )
        return rec

    def _get_whisper_recognizer(self):
        """延遲載入 Whisper small（精準模式 / 重辨救援用）。首次呼叫才載入。"""
        if getattr(self, "whisper_recognizer", None) is not None:
            return self.whisper_recognizer
        import sherpa_onnx
        wdir = os.path.join(self._poc_sherpa_dir(), "sherpa-onnx-whisper-small")
        encoder = os.path.join(wdir, "small-encoder.int8.onnx")
        decoder = os.path.join(wdir, "small-decoder.int8.onnx")
        tokens = os.path.join(wdir, "small-tokens.txt")
        if not (os.path.exists(encoder) and os.path.exists(decoder) and os.path.exists(tokens)):
            raise RuntimeError("Whisper 模型未下載（poc-sherpa/sherpa-onnx-whisper-small）")
        logger.info("載入 Whisper small 模型（首次較慢）...")
        self.whisper_recognizer = sherpa_onnx.OfflineRecognizer.from_whisper(
            encoder=encoder,
            decoder=decoder,
            tokens=tokens,
            num_threads=self.num_threads,
            language="zh",
            task="transcribe",
        )
        logger.info("Whisper 模型載入完成")
        return self.whisper_recognizer

    def _vad_segment_list(self, samples, vad_instance=None):
        """用 VAD 把音訊切成多段語音（每段 ≤ max_speech_duration），
        回傳 list of np.float32 array；無 VAD / 失敗回 None。"""
        vad_obj = vad_instance if vad_instance is not None else self.vad
        if vad_obj is None:
            return None
        try:
            vad_obj.reset()
            window_size = 512
            for i in range(0, len(samples), window_size):
                chunk = samples[i:i + window_size]
                if len(chunk) < window_size:
                    chunk = np.pad(chunk, (0, window_size - len(chunk)), 'constant')
                vad_obj.accept_waveform(chunk)
            vad_obj.flush()
            segs = []
            while not vad_obj.empty():
                segs.append(np.array(vad_obj.front.samples, dtype=np.float32))
                vad_obj.pop()
            return segs if segs else None
        except Exception as e:
            logger.warning(f"VAD 分段失敗: {e}")
            return None

    def _vad_segments_with_bounds(self, samples, vad_instance=None):
        """回傳 [(np.float32, start_sample, end_sample)]，供 Pass-2 裁切掉前後多餘靜音再解碼。"""
        vad_obj = vad_instance if vad_instance is not None else self.vad
        if vad_obj is None:
            return None
        try:
            vad_obj.reset()
            window_size = 512
            for i in range(0, len(samples), window_size):
                chunk = samples[i:i + window_size]
                if len(chunk) < window_size:
                    chunk = np.pad(chunk, (0, window_size - len(chunk)), 'constant')
                vad_obj.accept_waveform(chunk)
            vad_obj.flush()
            segs = []
            while not vad_obj.empty():
                front = vad_obj.front
                arr = np.array(front.samples, dtype=np.float32)
                start = int(getattr(front, "start", 0) or 0)
                end = min(len(samples), start + len(arr))
                segs.append((arr, start, end))
                vad_obj.pop()
            return segs if segs else None
        except Exception as e:
            logger.warning(f"VAD 邊界分段失敗: {e}")
            return None

    def _vad_segments_timed(self, samples, rate=16000):
        """同 _vad_segment_list，但每段附帶 (start_sec, end_sec)，用 VAD 段的
        起始樣本位移換算（給 SRT 字幕用）。回傳 [(np.float32, s0, s1)]；
        無 VAD / 失敗回 None。"""
        if self.vad is None:
            return None
        try:
            self.vad.reset()
            window_size = 512
            for i in range(0, len(samples), window_size):
                chunk = samples[i:i + window_size]
                if len(chunk) < window_size:
                    chunk = np.pad(chunk, (0, window_size - len(chunk)), 'constant')
                self.vad.accept_waveform(chunk)
            self.vad.flush()
            segs = []
            while not self.vad.empty():
                front = self.vad.front
                arr = np.array(front.samples, dtype=np.float32)
                start = getattr(front, "start", 0) or 0
                s0 = start / float(rate)
                s1 = (start + len(arr)) / float(rate)
                segs.append((arr, s0, s1))
                self.vad.pop()
            return segs if segs else None
        except Exception as e:
            logger.warning(f"VAD 分段(含時間)失敗: {e}")
            return None

    # ========== 邊錄邊算（precog）==========
    # 錄音進行中就把「已閉合的語音段」先用同一顆 Paraformer 解碼掉，
    # 按停止時只剩尾段要算 → 長講的停止延遲從「整段成本」變「尾段成本」。
    # 精度零損失（同模型、同 VAD 切段邏輯，等同既有的長音訊分段路徑）。

    def precog_start(self, profile="standard", language="auto"):
        if self.vad is None or self.recognizer is None:
            return {"success": False, "error": "VAD/辨識器未就緒"}
        import threading
        import queue as _queue

        asr_lang = self._normalize_asr_language(language)
        # worker 使用與正式辨識相同的模型（指定非中文語系或 SenseVoice 時自動選 SenseVoice）
        rec = self.recognizer
        if profile == "sensevoice" or asr_lang in ("en", "ja", "ko", "yue"):
            try:
                rec = self._get_sensevoice_recognizer(language=asr_lang)
            except Exception as e:
                logger.warning(f"precog SenseVoice 模型不可用，改用標準: {e}")
        elif profile == "fast":
            try:
                rec = self._get_fast_recognizer()
            except Exception as e:
                logger.warning(f"precog 快速模型不可用，改用標準: {e}")

        self.precog_abort()  # 清掉殘留會話
        self.vad.reset()
        p = {
            "queue": _queue.Queue(),
            "results": [],     # [(idx, text)]
            "rem": np.zeros(0, dtype=np.float32),  # 未滿 512 窗的殘樣本
            "fed_samples": 0,
            "seg_count": 0,
            "active": True,
        }

        def worker():
            while True:
                item = p["queue"].get()
                if item is None:
                    break
                idx, seg = item
                try:
                    import time as _t
                    t0 = _t.time()
                    txt = self._transcribe_samples(seg, 16000, rec)
                    p["results"].append((idx, txt))
                    logger.info(
                        f"precog 段 {idx}（{len(seg)/16000:.1f}s）解碼 {( _t.time()-t0)*1000:.0f}ms"
                    )
                except Exception as e:
                    logger.warning(f"precog 段 {idx} 解碼失敗: {e}")
                    p["results"].append((idx, ""))

        th = threading.Thread(target=worker, daemon=True)
        p["thread"] = th
        th.start()
        self.precog = p
        logger.info("precog 會話啟動（邊錄邊算）")
        return {"success": True}

    def precog_feed(self, audio_data):
        p = getattr(self, "precog", None)
        if not p or not p["active"]:
            return {"success": False, "error": "precog 未啟動"}
        try:
            import base64
            audio_bytes = base64.b64decode(audio_data)
            samples = np.frombuffer(audio_bytes, dtype=np.int16).astype(np.float32) / 32768.0
            window_size = 512
            buf = np.concatenate([p["rem"], samples])
            n_full = (len(buf) // window_size) * window_size
            for i in range(0, n_full, window_size):
                self.vad.accept_waveform(buf[i:i + window_size])
            p["rem"] = buf[n_full:]
            p["fed_samples"] += len(samples)
            # 已閉合的語音段 → 丟給 worker 先解碼
            while not self.vad.empty():
                seg = np.array(self.vad.front.samples, dtype=np.float32)
                self.vad.pop()
                p["queue"].put((p["seg_count"], seg))
                p["seg_count"] += 1
            return {"success": True, "segments": p["seg_count"], "decoded": len(p["results"])}
        except Exception as e:
            logger.warning(f"precog_feed 失敗: {e}")
            return {"success": False, "error": str(e)}

    def precog_finalize(self):
        """停止錄音時呼叫：flush VAD 取尾段、等 worker 清完佇列、按序拼接文字。
        回傳 (text, duration_sec)；會話不可用時回傳 None。"""
        p = getattr(self, "precog", None)
        if not p or not p["active"]:
            return None
        try:
            import time as _t
            # 殘樣本 + flush 出最後的段
            if len(p["rem"]) > 0:
                window_size = 512
                tailbuf = np.pad(p["rem"], (0, (-len(p["rem"])) % window_size), 'constant')
                for i in range(0, len(tailbuf), window_size):
                    self.vad.accept_waveform(tailbuf[i:i + window_size])
            self.vad.flush()
            while not self.vad.empty():
                seg = np.array(self.vad.front.samples, dtype=np.float32)
                self.vad.pop()
                p["queue"].put((p["seg_count"], seg))
                p["seg_count"] += 1
            # 等 worker 清完（尾段通常只有 1-2 段，等待 ≈ 尾段解碼時間）
            deadline = _t.time() + 30
            while len(p["results"]) < p["seg_count"] and _t.time() < deadline:
                _t.sleep(0.01)
            p["active"] = False
            p["queue"].put(None)
            if p["seg_count"] == 0:
                return None
            # smart_join：英文段落交界補空格（避免 you+transcribe 黏成一字）
            text = smart_join(t for _, t in sorted(p["results"]))
            duration = p["fed_samples"] / 16000.0
            logger.info(f"precog 完成：{p['seg_count']} 段、{duration:.1f}s 音訊")
            return (text, duration)
        except Exception as e:
            logger.warning(f"precog_finalize 失敗: {e}")
            return None
        finally:
            self.precog = None

    def precog_abort(self):
        p = getattr(self, "precog", None)
        if p:
            p["active"] = False
            try:
                p["queue"].put(None)
            except Exception:
                pass
            self.precog = None
        return {"success": True}

    def _init_punctuation_model(self):
        """在背景線程初始化 sherpa-onnx 標點模型（ct-transformer，免 torch）"""
        import threading

        def load_punc_model():
            try:
                import time
                import sherpa_onnx
                start_time = time.time()

                model_path = os.path.join(self.punct_model_dir, "model.onnx")
                if not os.path.exists(model_path):
                    logger.warning(
                        f"標點模型不存在，將使用規則式標點: {model_path}"
                    )
                    self.punc_model = None
                    return

                logger.info("正在載入 sherpa-onnx 標點模型 ct-transformer（背景）...")

                config = sherpa_onnx.OfflinePunctuationConfig(
                    model=sherpa_onnx.OfflinePunctuationModelConfig(
                        ct_transformer=model_path,
                        num_threads=self.num_threads,
                        provider="cpu",  # 標點模型小，CPU 已足夠快且最穩定
                    )
                )
                self.punc_model = sherpa_onnx.OfflinePunctuation(config)

                load_time = time.time() - start_time
                logger.info(f"sherpa-onnx 標點模型載入完成，耗時: {load_time:.2f} 秒")

            except Exception as e:
                logger.warning(f"標點模型載入失敗，將使用規則式標點: {e}")
                self.punc_model = None

        # 在背景線程載入，不阻塞主服務
        thread = threading.Thread(target=load_punc_model, daemon=True)
        thread.start()

    def _preprocess_audio(self, samples):
        """音頻預處理：正規化音量、降噪"""
        if len(samples) == 0:
            return samples

        # 1. 音量正規化 (Normalization)
        # 將音量調整到 -3dB（約 0.7 峰值），避免過小或過大
        max_val = np.max(np.abs(samples))
        if max_val > 0:
            target_peak = 0.7  # -3dB
            if max_val < 0.1:  # 音量太小，需要放大
                gain = target_peak / max_val
                # 限制最大增益，避免放大噪音（從 10x 降到 5x）
                gain = min(gain, 5.0)
                samples = samples * gain
                logger.debug(f"音量預處理: 放大 {gain:.1f}x (原始峰值: {max_val:.3f})")
            elif max_val > 0.95:  # 音量太大，可能削波
                samples = samples * (target_peak / max_val)
                logger.debug(f"音量預處理: 降低到 {target_peak:.1f} (原始峰值: {max_val:.3f})")

        # 2. 簡易降噪：移除低於閾值的微小信號（可能是底噪）
        # 從 0.01 降到 0.005，避免切掉輕聲子音和語尾
        noise_threshold = 0.005
        samples = np.where(np.abs(samples) < noise_threshold, 0, samples)

        return samples.astype(np.float32)

    def _add_punctuation(self, text):
        """使用 sherpa-onnx ct-transformer 標點模型或規則式添加標點"""
        if not text or not text.strip():
            return text

        text = text.strip()

        # 優先使用 sherpa-onnx 標點模型
        if self.punc_model is not None:
            try:
                punctuated = self.punc_model.add_punctuation(text)
                if punctuated:
                    logger.debug(f"標點結果: {punctuated}")
                    return punctuated
            except Exception as e:
                logger.warning(f"標點模型處理失敗，使用規則式: {e}")

        # 備用：規則式標點
        return add_punctuation(text)

    def initialize(self):
        """初始化 sherpa-onnx 識別器"""
        if self.initialized:
            return {"success": True, "message": "模型已初始化"}

        try:
            import time
            start_time = time.time()
            logger.info(f"正在初始化 sherpa-onnx，模型目錄: {self.model_dir}")

            # 檢查模型文件
            model_path = os.path.join(self.model_dir, "model.int8.onnx")
            tokens_path = os.path.join(self.model_dir, "tokens.txt")

            if not os.path.exists(model_path):
                return {
                    "success": False,
                    "error": f"模型文件不存在: {model_path}",
                    "type": "models_not_downloaded"
                }

            if not os.path.exists(tokens_path):
                return {
                    "success": False,
                    "error": f"詞表文件不存在: {tokens_path}",
                    "type": "models_not_downloaded"
                }

            import sherpa_onnx

            # 創建識別器（使用動態執行緒數 + 可選 GPU 加速）
            def _build_offline(provider):
                return sherpa_onnx.OfflineRecognizer.from_paraformer(
                    paraformer=model_path,
                    tokens=tokens_path,
                    num_threads=self.num_threads,
                    sample_rate=16000,
                    feature_dim=80,
                    decoding_method="greedy_search",
                    provider=provider,
                )

            try:
                self.recognizer = _build_offline(self.provider)
                logger.info(f"離線辨識器建立成功，provider={self.provider}")
            except Exception as e:
                if self.provider != "cpu":
                    logger.warning(f"provider={self.provider} 初始化失敗，回退至 CPU: {e}")
                    self.provider = "cpu"
                    self.recognizer = _build_offline("cpu")
                else:
                    raise

            # 初始化 Silero VAD
            self._init_vad()

            load_time = time.time() - start_time
            self.initialized = True
            logger.info(f"sherpa-onnx 初始化完成，耗時: {load_time:.2f} 秒，執行緒: {self.num_threads}")

            # 嘗試載入 FunASR 標點模型
            self._init_punctuation_model()

            return {
                "success": True,
                "message": f"sherpa-onnx 初始化成功，耗時: {load_time:.2f} 秒",
            }

        except ImportError as e:
            error_msg = "sherpa-onnx 未安裝，請執行: pip install sherpa-onnx"
            logger.error(error_msg)
            return {"success": False, "error": error_msg, "type": "import_error"}

        except Exception as e:
            error_msg = f"sherpa-onnx 初始化失敗: {str(e)}"
            logger.error(error_msg)
            logger.error(traceback.format_exc())
            return {"success": False, "error": error_msg, "type": "init_error"}

    def initialize_streaming(self):
        """初始化串流辨識器 (Zipformer Transducer)"""
        if self.streaming_initialized:
            return {"success": True, "message": "串流模型已初始化"}

        try:
            import time
            start_time = time.time()
            self.streaming_model_dir = self._find_streaming_model_dir()
            logger.info(f"正在初始化串流辨識器，模型目錄: {self.streaming_model_dir}")

            # 檢查模型文件 - 暫時優先使用 fp32 模型（較準確）
            # TODO: 待品質問題解決後，可考慮恢復 int8 以提升速度
            encoder_fp32 = os.path.join(self.streaming_model_dir, "encoder-epoch-99-avg-1.onnx")
            decoder_fp32 = os.path.join(self.streaming_model_dir, "decoder-epoch-99-avg-1.onnx")
            joiner_fp32 = os.path.join(self.streaming_model_dir, "joiner-epoch-99-avg-1.onnx")

            encoder_int8 = os.path.join(self.streaming_model_dir, "encoder-epoch-99-avg-1.int8.onnx")
            decoder_int8 = os.path.join(self.streaming_model_dir, "decoder-epoch-99-avg-1.int8.onnx")
            joiner_int8 = os.path.join(self.streaming_model_dir, "joiner-epoch-99-avg-1.int8.onnx")

            # 優先使用 fp32 模型（品質更好），int8 作為後備
            use_fp32 = os.path.exists(encoder_fp32) and os.path.exists(decoder_fp32) and os.path.exists(joiner_fp32)

            if use_fp32:
                encoder_path = encoder_fp32
                decoder_path = decoder_fp32
                joiner_path = joiner_fp32
                logger.info("使用 fp32 模型（品質更佳）")
            elif os.path.exists(encoder_int8) and os.path.exists(decoder_int8) and os.path.exists(joiner_int8):
                encoder_path = encoder_int8
                decoder_path = decoder_int8
                joiner_path = joiner_int8
                logger.info("使用 int8 量化模型（fp32 不存在）")
            else:
                encoder_path = encoder_fp32
                decoder_path = decoder_fp32
                joiner_path = joiner_fp32
                logger.info("使用 fp32 模型")
            tokens_path = os.path.join(self.streaming_model_dir, "tokens.txt")
            bpe_vocab_path = os.path.join(self.streaming_model_dir, "bpe.vocab")

            for path, name in [(encoder_path, "encoder"), (decoder_path, "decoder"),
                               (joiner_path, "joiner"), (tokens_path, "tokens")]:
                if not os.path.exists(path):
                    return {
                        "success": False,
                        "error": f"串流模型文件不存在: {path}",
                        "type": "streaming_model_not_found"
                    }

            import sherpa_onnx

            # 準備熱詞參數
            hotwords_file = None
            hotwords_score = self.hotwords_score
            # 預設使用 modified_beam_search 提升精準度（比 greedy_search 更準）
            decoding_method = "modified_beam_search"

            # 檢查是否啟用熱詞功能
            if self.hotwords_enabled:
                # 取得所有熱詞（內建 + 使用者）；使用者熱詞自動轉成 Zipformer 吃得下的「簡體＋逐字空白」
                all_words = list(self._BUILTIN_HOTWORDS)
                user_raw_words = self._load_hotwords_file()
                for raw_w in user_raw_words:
                    fmt_w = format_hotword_for_streaming(raw_w)
                    if fmt_w and fmt_w not in all_words:
                        all_words.append(fmt_w)

                if all_words and len(all_words) > 0:
                    # 寫入臨時熱詞檔案供辨識器使用
                    hotwords_path = self._get_hotwords_path() + ".active"
                    try:
                        with open(hotwords_path, 'w', encoding='utf-8') as f:
                            for word in all_words:
                                f.write(f"{word}\n")
                        hotwords_file = hotwords_path
                        decoding_method = "modified_beam_search"
                        user_count = len(user_raw_words)
                        builtin_count = len(self._BUILTIN_HOTWORDS)
                        logger.info(f"啟用熱詞功能: {len(all_words)} 個詞 (內建:{builtin_count}, 使用者:{user_count}), score={hotwords_score}, decoding={decoding_method}")
                    except Exception as e:
                        logger.error(f"寫入熱詞檔案失敗: {e}")
                        logger.info("回退到 greedy_search")
                else:
                    logger.info("熱詞功能已啟用但無熱詞，使用 modified_beam_search")
            else:
                logger.info(f"熱詞功能已停用，使用 {decoding_method}")

            # 創建串流辨識器 (Transducer)
            recognizer_params = {
                "encoder": encoder_path,
                "decoder": decoder_path,
                "joiner": joiner_path,
                "tokens": tokens_path,
                "num_threads": self.num_threads,
                "provider": self.provider,
                "sample_rate": 16000,
                "feature_dim": 80,
                "decoding_method": decoding_method,
                # 放寬 Zipformer endpoint 門檻，避免 Discord Krisp 降噪切斷氣音或短頓時在句中硬切；
                # 實際斷句交由 stream_feed 的動態停頓偵測與低能量谷底切分控制。
                "enable_endpoint_detection": True,
                "rule1_min_trailing_silence": 1.8,   # 長靜音後結束
                "rule2_min_trailing_silence": 1.1,   # 短靜音後結束（避免對話中換氣被切段）
                "rule3_min_utterance_length": 18.0,  # 避免連續講 6 秒就被硬腰斬
            }

            # 如果有熱詞，加入熱詞相關參數
            if hotwords_file and os.path.exists(hotwords_file):
                recognizer_params["hotwords_file"] = hotwords_file
                recognizer_params["hotwords_score"] = hotwords_score
                # 檢查 bpe.vocab 是否存在
                if os.path.exists(bpe_vocab_path):
                    recognizer_params["bpe_vocab"] = bpe_vocab_path
                    logger.info(f"使用 BPE 詞彙表: {bpe_vocab_path}")
                else:
                    logger.warning(f"BPE 詞彙表不存在: {bpe_vocab_path}，熱詞功能可能受限")

            try:
                self.streaming_recognizer = sherpa_onnx.OnlineRecognizer.from_transducer(**recognizer_params)
                logger.info(f"串流辨識器建立成功，provider={recognizer_params.get('provider')}")
            except Exception as e:
                if recognizer_params.get("provider") != "cpu":
                    logger.warning(f"串流 provider={recognizer_params.get('provider')} 初始化失敗，回退至 CPU: {e}")
                    recognizer_params["provider"] = "cpu"
                    self.provider = "cpu"
                    self.streaming_recognizer = sherpa_onnx.OnlineRecognizer.from_transducer(**recognizer_params)
                else:
                    raise

            # 記錄熱詞檔案路徑
            self.hotwords_file = hotwords_file

            load_time = time.time() - start_time
            self.streaming_initialized = True

            hotwords_status = f"熱詞: {'啟用' if hotwords_file else '停用'}"
            logger.info(f"串流辨識器初始化完成，耗時: {load_time:.2f} 秒, {hotwords_status}")

            return {
                "success": True,
                "message": f"串流辨識器初始化成功，耗時: {load_time:.2f} 秒",
                "hotwords_enabled": hotwords_file is not None,
                "decoding_method": decoding_method,
            }

        except Exception as e:
            error_msg = f"串流辨識器初始化失敗: {str(e)}"
            logger.error(error_msg)
            logger.error(traceback.format_exc())
            return {"success": False, "error": error_msg, "type": "streaming_init_error"}

    @staticmethod
    def _smart_append_text(existing, piece):
        """拼接多段辨識文字：中文字直接相接，純英數單詞交界自動補空白。"""
        if not piece:
            return existing
        if not existing:
            return piece
        if (
            existing[-1].isascii()
            and existing[-1].isalnum()
            and piece[0].isascii()
            and piece[0].isalnum()
        ):
            return f"{existing} {piece}"
        return existing + piece

    def _resolve_pass2_recognizer(self, refine_profile="auto", language="auto"):
        """取得 Two-Pass 第二階段精修用的離線辨識器。
        指定特定外語（en/ja/ko/yue）或 auto/sensevoice 時優先使用對應語系的 SenseVoiceSmall，
        未下載時自動退回 Paraformer。"""
        profile = (refine_profile or "auto").strip().lower()
        lang = self._normalize_asr_language(language)
        if lang in ("en", "ja", "ko", "yue") or profile in ("auto", "sensevoice"):
            try:
                rec = self._get_sensevoice_recognizer(language=lang)
                return rec, "sensevoice", True
            except Exception as e:
                if profile == "sensevoice" or lang in ("en", "ja", "ko", "yue"):
                    logger.debug(f"Two-Pass SenseVoice(lang={lang}) 未就緒，退回 Paraformer: {e}")
        if profile == "fast" and lang in ("auto", "zh"):
            try:
                rec = self._get_fast_recognizer()
                return rec, "paraformer-small", False
            except Exception as e:
                logger.debug(f"Two-Pass 快速模型未就緒，退回 Paraformer: {e}")
        if self.recognizer is not None:
            return self.recognizer, "paraformer", False
        return None, "none", False

    def _finalize_pass2_text(self, raw_text, has_builtin_punct=False, language="auto"):
        """對 Two-Pass 第二階段的單句原始結果依指定語言套用對應後處理。
        - ja / ko：保留原文與模型內建標點，不套用中文簡轉繁／中文標點規則／中文拼音詞庫，避免毀損日文漢字或韓文。
        - en：套用英文標點與大小寫修復，加上使用者英文詞庫（如 FastAPI），不跑中文簡轉繁。
        - auto / zh / yue：套用完整繁體中文標點、個人詞庫與台灣模糊音校正。"""
        if not raw_text or not raw_text.strip():
            return ""
        lang = self._normalize_asr_language(language)
        text = raw_text.strip()

        if lang in ("ja", "ko"):
            return " ".join(text.splitlines()).strip()

        user_hotwords = self._get_user_hotwords() if self.hotwords_enabled else []
        if lang == "en":
            line = localize_english_punct(text)
            line = normalize_english_case(line)
            if user_hotwords:
                line = apply_offline_hotwords(line, user_hotwords, score=self.hotwords_score)
            return line.replace("\n", " ").strip()

        extra_redups = extract_hotword_redups(user_hotwords) if user_hotwords else None
        cleaned = clean_transcript(text, extra_valid_redup=extra_redups)
        if not cleaned:
            return ""
        puncted = cleaned if has_builtin_punct else self._add_punctuation(cleaned)
        line = to_traditional(
            strip_short_trailing_period(
                localize_english_punct(
                    format_lists(
                        apply_punct_rules(puncted)
                    )
                )
            )
        )
        line = normalize_english_case(line)
        if user_hotwords:
            line = apply_offline_hotwords(line, user_hotwords, score=self.hotwords_score)
        line = apply_emoji(line)
        return line.replace("\n", " ").strip()

    @staticmethod
    def _compute_active_rms(samples, frame_len=320, floor_rms=0.0035):
        """以 20ms 視窗計算有效語音幀的 RMS 與有效時長，避免前後 pre-roll 與句尾靜音稀釋音量判斷。"""
        if samples is None or len(samples) == 0:
            return 0.0, 0.0
        n_frames = len(samples) // frame_len
        if n_frames <= 0:
            return float(np.sqrt(np.mean(samples * samples))), len(samples) / 16000.0
        frames = samples[: n_frames * frame_len].reshape(n_frames, frame_len)
        frame_rms = np.sqrt(np.mean(frames * frames, axis=1))
        active_mask = frame_rms >= floor_rms
        active_sec = float(np.sum(active_mask)) * (frame_len / 16000.0)
        if np.any(active_mask):
            active_rms = float(np.sqrt(np.mean(frame_rms[active_mask] ** 2)))
        else:
            active_rms = float(np.max(frame_rms))
        return active_rms, active_sec

    @staticmethod
    def _push_pre_roll(session, samples, max_samples=5600):
        """以精確樣本數（預設 0.35s = 5600 samples）維護 pre-roll，避免按塊數算造成靜音過長。"""
        if samples is None or len(samples) == 0:
            return
        buf = session["pre_roll"]
        buf.append(samples)
        total = sum(len(c) for c in buf)
        while total > max_samples and buf:
            overflow = total - max_samples
            head = buf[0]
            if len(head) <= overflow:
                buf.pop(0)
                total -= len(head)
            else:
                buf[0] = head[overflow:]
                total -= overflow

    @staticmethod
    def _find_valley_split_index(full_seg, search_tail_sec=2.8, min_tail_sec=0.35):
        """在連續講話觸頂時，於尾段尋找最低能量谷底（字詞間隙）作為切分點，避免在單字正中間硬切。"""
        total_len = len(full_seg)
        tail_samples = min(int(16000 * search_tail_sec), total_len // 2)
        min_tail = int(16000 * min_tail_sec)
        if tail_samples <= min_tail + 640:
            return total_len
        start = max(int(16000 * 3.0), total_len - tail_samples)
        end = total_len - min_tail
        if end <= start + 640:
            return total_len

        win = 640   # 40ms
        hop = 320   # 20ms
        best_idx = end
        best_rms = float("inf")
        for pos in range(start, end - win, hop):
            seg = full_seg[pos : pos + win]
            rms = float(np.sqrt(np.mean(seg * seg)))
            if rms < best_rms:
                best_rms = rms
                best_idx = pos + (win // 2)
        return best_idx

    def _refine_utterance_pass2(
        self,
        seg_samples,
        refine_profile="auto",
        fallback_draft="",
        language="auto",
        filter_fillers=True,
        session_vad=None,
        pass1_available=True,
    ):
        """對剛結束的一句完整原始 PCM 執行第二階段高精準離線辨識（SenseVoiceSmall / Paraformer）。"""
        if seg_samples is None or len(seg_samples) < int(16000 * 0.20):
            return "", "too_short"

        lang = self._normalize_asr_language(language)
        max_val = float(np.max(np.abs(seg_samples)))
        active_rms, active_sec = self._compute_active_rms(seg_samples)
        if max_val < 0.006 or active_rms < 0.0040 or active_sec < 0.14:
            return "", "silence"

        # 測試注入鉤子（供單元測試在不載入 ONNX 權重時驗證 Two-Pass 切句、語系與靈敏度管線）
        custom_fn = getattr(self, "_pass2_transcribe_fn", None)
        if callable(custom_fn):
            try:
                raw_out, engine_name, has_punct = custom_fn(seg_samples, refine_profile, lang)
            except TypeError:
                raw_out, engine_name, has_punct = custom_fn(seg_samples, refine_profile)
            final_line = self._finalize_pass2_text(raw_out, has_builtin_punct=has_punct, language=lang)
            if filter_fillers and is_filler_hallucination(final_line):
                has_draft = bool((fallback_draft or "").strip()) and not is_filler_hallucination(fallback_draft)
                if not has_draft and active_rms < 0.032:
                    return "", "filler_filtered"
            return final_line, engine_name

        if not self.initialized:
            init_res = self.initialize()
            if not init_res.get("success"):
                return self._finalize_pass2_text(fallback_draft, has_builtin_punct=False, language=lang), "pass1_fallback"

        # 會話獨立 Silero VAD 閘門 + 前後靜音裁切：
        # 1. 不與離線 precog 共用 self.vad，杜絕狀態衝突
        # 2. 實際把前後多餘的 pre-roll / 停頓靜音裁掉（各留 80ms 緩衝）再餵給 SenseVoice，大幅降低幻聽並提升 Discord 準確度
        precog_state = getattr(self, "precog", None)
        precog_busy = bool(precog_state and precog_state.get("active"))
        vad_obj = session_vad if session_vad is not None else (self.vad if not precog_busy else None)
        vad_speech_sec = None
        work_samples = seg_samples

        if vad_obj is not None:
            vad_timed = self._vad_segments_with_bounds(seg_samples, vad_instance=vad_obj)
            if not vad_timed:
                logger.debug("[Two-Pass] Silero VAD 判定該段無語音，略過解碼防幻聽")
                return "", "vad_filtered"
            vad_speech_sec = sum(len(s) for s, _, _ in vad_timed) / 16000.0
            if vad_speech_sec < 0.18:
                logger.debug(f"[Two-Pass] Silero VAD 有效語音過短 ({vad_speech_sec:.2f}s)，略過解碼防幻聽")
                return "", "vad_too_short"
            pad = 1280  # 80ms @ 16kHz
            trim_start = max(0, vad_timed[0][1] - pad)
            trim_end = min(len(seg_samples), vad_timed[-1][2] + pad)
            if trim_end - trim_start >= int(16000 * 0.18):
                work_samples = seg_samples[trim_start:trim_end]
                active_rms, _ = self._compute_active_rms(work_samples)

        # 溫和 RMS 響度正規化（修正 Discord 隊友小聲或影片音量偏低的問題）：
        # 只對已通過能量門檻與 VAD 的有效人聲做響度推升，目標 RMS 0.075、最大增益 3.2x 且防止削波。
        work_peak = float(np.max(np.abs(work_samples))) if len(work_samples) > 0 else 0.0
        if 0.0045 <= active_rms < 0.075 and work_peak > 0.0:
            gain = min(0.075 / active_rms, 3.2, 0.85 / work_peak)
            if gain > 1.05:
                work_samples = np.clip(work_samples * gain, -0.98, 0.98).astype(np.float32)

        rec, engine_name, has_builtin_punct = self._resolve_pass2_recognizer(refine_profile, language=lang)
        if rec is None:
            return self._finalize_pass2_text(fallback_draft, has_builtin_punct=False, language=lang), "pass1_fallback"

        try:
            raw_text = self._transcribe_samples(work_samples, 16000, rec)
            if not raw_text and fallback_draft:
                final_line = self._finalize_pass2_text(fallback_draft, has_builtin_punct=False, language=lang)
                engine_name = "pass1_fallback"
            else:
                final_line = self._finalize_pass2_text(raw_text, has_builtin_punct=has_builtin_punct, language=lang)

            # 可開關的單字語氣詞防幻聽過濾（預設開啟，使用者可在字幕設定中手動關閉）
            # 修正輕量版無草稿模型時的誤傷：只有「有效人聲能量偏低 (<0.032) 且無草稿支撐」才過濾，大聲講「嗯」會保留。
            if filter_fillers and is_filler_hallucination(final_line):
                has_draft = bool((fallback_draft or "").strip()) and not is_filler_hallucination(fallback_draft)
                if not has_draft and active_rms < 0.032:
                    logger.debug(
                        f"[Two-Pass] 過濾疑似底噪單字幻聽: '{final_line}' (active_rms={active_rms:.4f}, pass1={pass1_available})"
                    )
                    return "", "filler_filtered"
            return final_line, engine_name
        except Exception as e:
            logger.warning(f"[Two-Pass] 第二階段精修失敗，退回第一階段草稿: {e}")
            return self._finalize_pass2_text(fallback_draft, has_builtin_punct=False, language=lang), "pass1_fallback"

    def stream_init(self, session_id, options=None):
        """初始化串流／Two-Pass 即時字幕會話。
        支援：
          - 完整 Two-Pass（Pass 1 Zipformer 即時草稿 + Pass 2 SenseVoice/Paraformer 句末精修）
          - 無串流模型後備（allow_vad_only=True 時，即使未下載 70MB Zipformer 也能直接用 VAD + Pass 2 出字幕）
          - 指定辨識語言（auto/zh/en/ja/ko/yue）、收音靈敏度門檻、語氣詞過濾開關"""
        import time as _time

        options = options or {}
        allow_vad_only = options.get("allow_vad_only", True)
        two_pass = options.get("two_pass", True)
        language = self._normalize_asr_language(options.get("language", "auto"))
        filter_fillers = bool(options.get("filter_fillers", True))

        pass1_available = False
        init_error = None
        # Zipformer 為中英雙語草稿模型；當使用者明確選定日/韓/粵語時不強開中文草稿以免畫面先閃出錯誤中文字
        use_pass1_for_lang = language in ("auto", "zh", "en")
        if use_pass1_for_lang:
            if not self.streaming_initialized:
                init_result = self.initialize_streaming()
                if init_result.get("success"):
                    pass1_available = True
                else:
                    init_error = init_result
                    if not allow_vad_only:
                        return init_result
                    logger.info(
                        f"[Two-Pass] 串流草稿模型未就緒，改以 VAD + 離線精修模式啟動會話 ({init_result.get('error')})"
                    )
            else:
                pass1_available = self.streaming_recognizer is not None

        try:
            stream = (
                self.streaming_recognizer.create_stream()
                if (pass1_available and self.streaming_recognizer is not None)
                else None
            )
            explicit_pause = options.get("pause_sec")
            self.streaming_sessions[session_id] = {
                "stream": stream,
                "vad": self._create_session_vad(),
                "pass1_available": bool(stream is not None),
                "two_pass": bool(two_pass),
                "refine_profile": options.get("refine_profile", "auto"),
                "language": language,
                "filter_fillers": filter_fillers,
                "source_label": options.get("source_label", ""),
                "pause_sec": max(0.25, float(explicit_pause)) if explicit_pause is not None else None,
                "max_segment_sec": max(4.0, float(options.get("max_segment_sec", 10.0))),
                "speech_threshold": max(0.0020, float(options.get("speech_threshold", 0.0080))),
                "silence_threshold": max(0.0015, float(options.get("silence_threshold", 0.0052))),
                "pre_roll": [],  # 以樣本數上限 0.35s (5600 samples) 管理
                "in_utterance": False,
                "utterance_chunks": [],
                "utterance_start_sample": 0,
                "utterance_samples": 0,
                "utterance_speech_samples": 0,
                "trailing_silence_samples": 0,
                "text_buffer": "",
                "segments": [],
                "last_draft_text": "",
                "last_partial_text": "",
                "sample_count": 0,
                "start_time": _time.time(),
            }

            _, pass2_engine, _ = self._resolve_pass2_recognizer(
                options.get("refine_profile", "auto"),
                language=language,
            )
            logger.info(
                f"串流會話已創建: {session_id} (two_pass={two_pass}, lang={language}, "
                f"pass1={stream is not None}, pass2={pass2_engine}, "
                f"speech_th={self.streaming_sessions[session_id]['speech_threshold']:.4f}, "
                f"filter_fillers={filter_fillers})"
            )
            return {
                "success": True,
                "session_id": session_id,
                "pass1_available": bool(stream is not None),
                "pass2_engine": pass2_engine,
                "language": language,
                "pass1_notice": init_error.get("error") if init_error else None,
                "message": "串流會話已初始化",
            }

        except Exception as e:
            error_msg = f"創建串流會話失敗: {str(e)}"
            logger.error(error_msg)
            return {"success": False, "error": error_msg}

    def _check_speech_energy(self, samples):
        """快速檢測音訊是否包含語音（基於能量）"""
        if len(samples) == 0:
            return False
        rms = np.sqrt(np.mean(samples ** 2))
        return rms > self.streaming_vad_threshold

    @staticmethod
    def _extract_online_result_text(result):
        if isinstance(result, str):
            return result.strip()
        if hasattr(result, "text"):
            return result.text.strip() if result.text else ""
        return str(result).strip() if result else ""

    def _commit_current_utterance(self, session, raw_draft="", valley_split=False):
        """將目前累積的語音句送入 Pass-2 精修（或 Pass-1 標點定稿），寫入會話歷史。
        若 valley_split=True（長句連續不換氣觸頂），會在尾段低能量谷底切分並把殘餘尾音
        無縫延續到下一句緩衝，避免切斷最後一個字。"""
        committed = []
        stream = session.get("stream")
        chunks = session.get("utterance_chunks") or []
        tail_carry = None
        carry_start_sample = 0

        if chunks:
            full_seg = np.concatenate(chunks).astype(np.float32, copy=False)
            seg_samples = full_seg
            if valley_split and len(full_seg) > int(16000 * 4.0):
                split_idx = self._find_valley_split_index(full_seg)
                if 0 < split_idx < len(full_seg):
                    seg_samples = full_seg[:split_idx]
                    tail_carry = full_seg[split_idx:]
                    carry_start_sample = session.get("utterance_start_sample", 0) + split_idx

            start_sec = session.get("utterance_start_sample", 0) / 16000.0
            end_sec = (session.get("utterance_start_sample", 0) + len(seg_samples)) / 16000.0
            lang = session.get("language", "auto")

            if session.get("two_pass", True):
                final_line, engine_used = self._refine_utterance_pass2(
                    seg_samples,
                    refine_profile=session.get("refine_profile", "auto"),
                    fallback_draft=raw_draft,
                    language=lang,
                    filter_fillers=session.get("filter_fillers", True),
                    session_vad=session.get("vad"),
                    pass1_available=session.get("pass1_available", False),
                )
            else:
                final_line = self._finalize_pass2_text(raw_draft, has_builtin_punct=False, language=lang)
                engine_used = "zipformer-1pass"

            if final_line:
                seg_item = {
                    "index": len(session["segments"]),
                    "text": final_line,
                    "draft": (to_traditional(raw_draft) if lang in ("auto", "zh", "yue") else raw_draft) if raw_draft else "",
                    "start": round(start_sec, 2),
                    "end": round(max(start_sec + 0.1, end_sec), 2),
                    "engine": engine_used,
                    "language": lang,
                    "source": session.get("source_label", ""),
                }
                session["segments"].append(seg_item)
                committed.append(seg_item)
                session["text_buffer"] = self._smart_append_text(session["text_buffer"], final_line)
                logger.info(
                    f"[Two-Pass 定稿] #{seg_item['index']} ({seg_item['start']:.1f}s-{seg_item['end']:.1f}s, {engine_used}/{lang}): {final_line}"
                )

        if stream is not None and self.streaming_recognizer is not None:
            try:
                self.streaming_recognizer.reset(stream)
            except Exception:
                pass

        if tail_carry is not None and len(tail_carry) > 0:
            # 延續谷底後的尾音作為下一句開頭，零掉字
            session["in_utterance"] = True
            session["utterance_chunks"] = [tail_carry]
            session["utterance_start_sample"] = carry_start_sample
            session["utterance_samples"] = len(tail_carry)
            session["utterance_speech_samples"] = len(tail_carry)
            session["trailing_silence_samples"] = 0
            session["last_draft_text"] = ""
            session["pre_roll"].clear()
            if stream is not None and self.streaming_recognizer is not None:
                try:
                    stream.accept_waveform(16000, tail_carry)
                except Exception:
                    pass
        else:
            session["in_utterance"] = False
            session["utterance_chunks"] = []
            session["utterance_samples"] = 0
            session["utterance_speech_samples"] = 0
            session["trailing_silence_samples"] = 0
            session["last_draft_text"] = ""
            session["pre_roll"].clear()
        return committed

    def stream_feed(self, session_id, audio_data, is_final=False):
        """接收 16kHz 16-bit PCM 音訊片段，回傳 Pass-1 即時草稿與 Pass-2 句末精修結果。"""
        if session_id not in self.streaming_sessions:
            return {"success": False, "error": f"會話不存在: {session_id}"}

        try:
            import base64

            session = self.streaming_sessions[session_id]
            stream = session["stream"]

            audio_bytes = base64.b64decode(audio_data) if audio_data else b""
            samples = (
                np.frombuffer(audio_bytes, dtype=np.int16).astype(np.float32) / 32768.0
                if len(audio_bytes) > 0
                else np.zeros(0, dtype=np.float32)
            )

            # 注意：嚴禁對每個 100~250ms chunk 呼叫 _preprocess_audio（原本最多放大 5 倍 + <0.005 硬切零），
            # 那會導致背景底噪暴衝、氣音子音被砍斷，以及 Zipformer RNN-T 狀態錯亂。
            chunk_len = len(samples)
            chunk_start_sample = session["sample_count"]
            session["sample_count"] += chunk_len
            self.streaming_vad_total += 1

            rms = float(np.sqrt(np.mean(samples * samples))) if chunk_len > 0 else 0.0
            speech_th = session["speech_threshold"]
            silence_th = session["silence_threshold"]
            lang = session.get("language", "auto")

            # 待機狀態（尚未進入語句）：只有能量跨過門檻才喚醒解碼，平時完全不耗 CPU
            if not session["in_utterance"]:
                if chunk_len > 0 and rms >= speech_th:
                    session["in_utterance"] = True
                    pre_chunks = list(session["pre_roll"])
                    pre_len = sum(len(c) for c in pre_chunks)
                    session["utterance_start_sample"] = max(0, chunk_start_sample - pre_len)
                    session["utterance_chunks"] = pre_chunks + [samples]
                    session["utterance_samples"] = pre_len + chunk_len
                    session["utterance_speech_samples"] = chunk_len
                    session["trailing_silence_samples"] = 0
                    session["pre_roll"].clear()

                    if stream is not None and self.streaming_recognizer is not None:
                        for pc in pre_chunks:
                            if len(pc) > 0:
                                stream.accept_waveform(16000, pc)
                        stream.accept_waveform(16000, samples)
                else:
                    if chunk_len > 0:
                        self._push_pre_roll(session, samples, max_samples=5600)
                    self.streaming_vad_skipped += 1
                    full_buf = session["text_buffer"]
                    session["last_partial_text"] = full_buf
                    return {
                        "success": True,
                        "session_id": session_id,
                        "draft_text": "",
                        "committed_segments": [],
                        "partial_text": full_buf,
                        "full_text": full_buf,
                        "is_endpoint": False,
                        "is_final": bool(is_final),
                        "is_speech": False,
                        "rms": round(rms, 5),
                        "pass1_available": session["pass1_available"],
                    }
            else:
                # 已在語句中：即使遇到句尾停頓靜音，也必須把靜音樣本餵進 stream，
                # Zipformer 內建的 endpoint 偵測器才能正常看到句尾靜音並斷句！
                if chunk_len > 0:
                    session["utterance_chunks"].append(samples)
                    session["utterance_samples"] += chunk_len
                    if rms >= silence_th:
                        session["utterance_speech_samples"] += chunk_len
                        session["trailing_silence_samples"] = 0
                    else:
                        session["trailing_silence_samples"] += chunk_len
                    if stream is not None and self.streaming_recognizer is not None:
                        stream.accept_waveform(16000, samples)

            # 第一階段（Pass 1）：串流 Zipformer 即時草稿解碼
            raw_draft = ""
            zipformer_endpoint = False
            if stream is not None and self.streaming_recognizer is not None:
                while self.streaming_recognizer.is_ready(stream):
                    self.streaming_recognizer.decode_stream(stream)
                result = self.streaming_recognizer.get_result(stream)
                raw_draft = self._extract_online_result_text(result)
                zipformer_endpoint = bool(self.streaming_recognizer.is_endpoint(stream))

            if raw_draft:
                draft_text = (
                    normalize_english_case(to_traditional(raw_draft))
                    if lang in ("auto", "zh", "yue")
                    else normalize_english_case(raw_draft)
                )
            else:
                draft_text = ""
            if session.get("filter_fillers", True) and is_filler_hallucination(draft_text) and rms < 0.020:
                draft_text = ""
            session["last_draft_text"] = draft_text

            # 動態自適應斷句判斷（改善 Discord 語音／長對話亂斷句與吃字）：
            # 1. 呼叫端明確標記 is_final
            # 2. 動態停頓靜音門檻：短句給足換氣空間（0.72s），中句 0.58s，長句（>=6s）遇 0.38s 停頓即切句
            #    （若呼叫端明確指定 pause_sec 則尊重該基準值）
            # 3. Zipformer 端點只在「已有明顯停頓 (>=0.45s) 或語句已夠長 (>=5s)」才採信，避免 Krisp 降噪切斷氣音造成誤斷
            # 4. 連續講話觸及 max_segment_sec（預設 10s）遇短頓 0.18s 切句；完全不換氣達 +3.5s 時走谷底切分＋尾音延續
            utt_sec = session["utterance_samples"] / 16000.0
            speech_sec = session["utterance_speech_samples"] / 16000.0
            sil_sec = session["trailing_silence_samples"] / 16000.0

            explicit_pause = session.get("pause_sec")
            if explicit_pause is not None:
                effective_pause = explicit_pause
            elif speech_sec < 2.5:
                effective_pause = 0.72
            elif speech_sec < 6.0:
                effective_pause = 0.58
            else:
                effective_pause = 0.38

            pause_hit = speech_sec >= 0.18 and sil_sec >= effective_pause
            ep_hit = zipformer_endpoint and (speech_sec >= 0.25 or bool(raw_draft)) and (sil_sec >= 0.45 or utt_sec >= 5.0)
            max_sec = session["max_segment_sec"]
            soft_limit_hit = utt_sec >= max_sec and sil_sec >= 0.18
            hard_valley_hit = utt_sec >= max_sec + 3.5

            should_commit = bool(is_final or ep_hit or pause_hit or soft_limit_hit or hard_valley_hit)
            committed_segments = []

            if should_commit:
                use_valley = bool(hard_valley_hit and not (is_final or pause_hit or soft_limit_hit))
                committed_segments = self._commit_current_utterance(
                    session,
                    raw_draft=raw_draft,
                    valley_split=use_valley,
                )
                draft_text = ""

            combined_preview = self._smart_append_text(session["text_buffer"], draft_text).strip()
            session["last_partial_text"] = combined_preview

            return {
                "success": True,
                "session_id": session_id,
                "draft_text": draft_text,
                "committed_segments": committed_segments,
                "partial_text": combined_preview,
                "full_text": session["text_buffer"],
                "is_endpoint": bool(committed_segments),
                "is_final": bool(is_final),
                "is_speech": rms >= silence_th,
                "rms": round(rms, 5),
                "pass1_available": session["pass1_available"],
            }

        except Exception as e:
            error_msg = f"處理音頻數據失敗: {str(e)}"
            logger.error(error_msg)
            logger.error(traceback.format_exc())
            return {"success": False, "error": error_msg}

    def stream_end(self, session_id):
        """結束串流會話，對尚未結算的尾句執行最終 Pass-2 精修並回傳完整文字與時間軸段落。"""
        if session_id not in self.streaming_sessions:
            return {"success": False, "error": f"會話不存在: {session_id}"}

        try:
            import time

            session = self.streaming_sessions[session_id]
            stream = session["stream"]

            raw_tail_draft = ""
            if stream is not None and self.streaming_recognizer is not None:
                try:
                    stream.input_finished()
                    while self.streaming_recognizer.is_ready(stream):
                        self.streaming_recognizer.decode_stream(stream)
                    raw_tail_draft = self._extract_online_result_text(
                        self.streaming_recognizer.get_result(stream)
                    )
                except Exception as e:
                    logger.debug(f"[stream_end] 讀取串流尾段草稿略過: {e}")

            if session.get("in_utterance") and session.get("utterance_chunks"):
                self._commit_current_utterance(session, raw_draft=raw_tail_draft)
            elif raw_tail_draft and not session.get("segments"):
                lang = session.get("language", "auto")
                tail_line = self._finalize_pass2_text(raw_tail_draft, has_builtin_punct=False, language=lang)
                if tail_line:
                    dur_now = round(session["sample_count"] / 16000.0, 2)
                    seg_item = {
                        "index": 0,
                        "text": tail_line,
                        "draft": to_traditional(raw_tail_draft) if lang in ("auto", "zh", "yue") else raw_tail_draft,
                        "start": 0.0,
                        "end": max(0.2, dur_now),
                        "engine": "zipformer-1pass",
                        "language": lang,
                        "source": session.get("source_label", ""),
                    }
                    session["segments"].append(seg_item)
                    session["text_buffer"] = self._smart_append_text(session["text_buffer"], tail_line)

            stream_final = (session["text_buffer"] or "").strip()
            segments = list(session.get("segments") or [])
            duration = session["sample_count"] / 16000.0
            elapsed = time.time() - session["start_time"]

            session["vad"] = None
            del self.streaming_sessions[session_id]
            logger.info(
                f"串流會話結束: {session_id}, 共 {len(segments)} 段, 結果: {stream_final[:60] if stream_final else '(空)'}"
            )

            return {
                "success": True,
                "session_id": session_id,
                "final_text": stream_final,
                "raw_text": stream_final,
                "segments": segments,
                "duration": round(duration, 2),
                "process_time": round(elapsed, 2),
            }

        except Exception as e:
            error_msg = f"結束串流會話失敗: {str(e)}"
            logger.error(error_msg)
            logger.error(traceback.format_exc())
            # 嘗試清理會話
            if session_id in self.streaming_sessions:
                del self.streaming_sessions[session_id]
            return {"success": False, "error": error_msg}

    def _read_wave_file(self, wav_path):
        """讀取 WAV 檔案"""
        with wave.open(wav_path, 'rb') as wf:
            sample_rate = wf.getframerate()
            num_channels = wf.getnchannels()
            sample_width = wf.getsampwidth()
            num_frames = wf.getnframes()

            data = wf.readframes(num_frames)

            if sample_width == 2:
                samples = np.frombuffer(data, dtype=np.int16).astype(np.float32) / 32768.0
            else:
                samples = np.frombuffer(data, dtype=np.int8).astype(np.float32) / 128.0

            if num_channels == 2:
                samples = samples.reshape(-1, 2).mean(axis=1)

            return samples, sample_rate

    def transcribe_audio(self, audio_path, options=None):
        """轉錄音頻文件"""
        if not self.initialized:
            init_result = self.initialize()
            if not init_result["success"]:
                return init_result

        try:
            import time

            if not os.path.exists(audio_path):
                return {"success": False, "error": f"音頻文件不存在: {audio_path}"}

            # 模型選擇：預設 Paraformer（快）；options.model=='whisper' 走精準模式；
            # 若使用者在設定指定特定語系（en/ja/ko/yue）或選擇 SenseVoice，自動導向對應語系的 SenseVoiceSmall。
            options = options or {}
            asr_lang = self._normalize_asr_language(options.get("asr_language", "auto"))
            # 自動列點（第一二三→1.2.3）：預設關，依使用者設定逐次帶入
            set_format_lists_enabled(options.get("auto_format_lists", False))
            use_whisper = options.get("model") == "whisper"
            use_sensevoice = False
            recognizer = self.recognizer
            if use_whisper:
                try:
                    recognizer = self._get_whisper_recognizer()
                    logger.info("使用 Whisper small 精準模式辨識")
                except Exception as e:
                    logger.warning(f"Whisper 不可用，改用 Paraformer: {e}")
                    use_whisper = False
                    recognizer = self.recognizer
            elif options.get("profile") == "sensevoice" or asr_lang in ("en", "ja", "ko", "yue"):
                # 多語模式（SenseVoiceSmall 內建標點與 ITN）
                try:
                    recognizer = self._get_sensevoice_recognizer(language=asr_lang)
                    use_sensevoice = True
                    logger.info(f"使用 SenseVoiceSmall 辨識 (language={asr_lang})")
                except Exception as e:
                    logger.warning(f"SenseVoice(lang={asr_lang}) 模型不可用，改用標準 Paraformer: {e}")
                    use_sensevoice = False
            elif options.get("profile") == "fast":
                # 效能模式：paraformer-small，給弱 CPU 的機器用
                try:
                    recognizer = self._get_fast_recognizer()
                    logger.info("使用快速模型（paraformer-small）辨識")
                except Exception as e:
                    logger.warning(f"快速模型不可用，改用標準模型: {e}")

            logger.info(f"開始轉錄音頻文件: {audio_path}")
            start_time = time.time()

            # 讀取音頻
            samples, sample_rate = self._read_wave_file(audio_path)
            duration = len(samples) / sample_rate

            # 邊錄邊算結算：必須在「任何其他 self.vad 操作」之前！
            # 防幻聽閘門會 vad.reset()，若先跑會清掉 precog 尚未 flush 的
            # 最後一段語音 → 使用者的最後一句話消失（真實踩過的雷）。
            # precog 的段落本身就是 VAD 切出來的，天然防幻聽，不需再過閘門。
            precog_result = None
            if options.get("use_precog") and not use_whisper:
                precog_result = self.precog_finalize()
            else:
                self.precog_abort()  # 清掉殘留會話

            # 防幻聽閘門（絕對禁止對「沒有語音」的音訊解碼）：
            # Paraformer 對純靜音/環境噪音會腦補出文字，且下面的音量正規化
            # 會把微弱噪音放大最多 5 倍助長幻聽。先用 VAD 確認有語音，
            # 完全沒有 → 直接回空字串、跳過解碼。
            _gate_segs = None
            if precog_result is None:
                _t_gate0 = time.time()
                _gate_segs = self._vad_segment_list(samples)
                _gate_ms = (time.time() - _t_gate0) * 1000
                if self.vad is not None and not _gate_segs:
                    logger.info("VAD 未偵測到語音（純靜音/噪音），回傳空結果，拒絕解碼以防幻聽")
                    return {
                        "success": True,
                        "text": "",
                        "raw_text": "",
                        "confidence": 1.0,
                        "duration": duration,
                        "language": "zh-TW",
                        "model_type": "sherpa-onnx",
                        "no_speech": True,
                    }

            # 只做音量正規化，不做降噪和 VAD（平衡速度和準確度）
            max_val = np.max(np.abs(samples))
            if max_val > 0 and max_val < 0.1:
                gain = min(0.7 / max_val, 5.0)
                samples = samples * gain
            speech_samples = samples
            skipped_duration = 0.0

            # ===== 字幕（SRT）路徑：VAD 切句 + 每句時間軸，回傳 segment 清單 =====
            # 與一般逐字稿路徑完全獨立（options.segments 才啟用），零回歸。
            if options.get("segments"):
                user_hotwords = self._get_user_hotwords() if self.hotwords_enabled else []
                extra_redups = extract_hotword_redups(user_hotwords) if user_hotwords else None
                def _finalize_line(raw):
                    if not raw or not raw.strip():
                        return ""
                    if asr_lang in ("ja", "ko"):
                        return " ".join(raw.strip().splitlines()).strip()
                    if asr_lang == "en":
                        line = normalize_english_case(localize_english_punct(raw.strip()))
                        if user_hotwords:
                            line = apply_offline_hotwords(line, user_hotwords, score=self.hotwords_score)
                        return line.replace("\n", " ").strip()
                    cleaned = clean_transcript(raw, extra_valid_redup=extra_redups)
                    # SenseVoice 開 use_itn=True 已內建標點，跳過 ct-transformer 避免重複標點
                    puncted = cleaned if use_sensevoice else self._add_punctuation(cleaned)
                    line = apply_punct_rules(puncted)
                    line = localize_english_punct(line)
                    line = normalize_english_case(to_traditional(strip_short_trailing_period(line)))
                    if user_hotwords:
                        line = apply_offline_hotwords(line, user_hotwords, score=self.hotwords_score)
                    line = apply_emoji(line)
                    return line.replace("\n", " ").strip()

                # 把一段解碼結果用「逐字時間戳」切成短字幕：超過字數/秒數、或遇到
                # 停頓(gap)就斷一條。tokens 本身沒有標點，所以以停頓+長度為主要訊號，
                # 斷好後每條各自加標點/繁化/emoji。避免「一句字幕長達十幾秒」沒法看。
                MAX_CHARS, MAX_DUR, GAP_BREAK = 16, 4.5, 0.4
                def _cues_from_result(result, offset):
                    tokens = list(getattr(result, "tokens", []) or [])
                    ts = list(getattr(result, "timestamps", []) or [])
                    if not tokens or len(ts) != len(tokens):
                        return None  # 無逐字時間（如 Whisper）→ 呼叫端整段處理
                    cues, pieces = [], []
                    cur_start = [None]
                    prev_ascii = [False]
                    prev_cont = False
                    last_ts = None

                    def flush(end_ts):
                        line = _finalize_line("".join(pieces))
                        if line and cur_start[0] is not None:
                            cues.append({
                                "start": round(offset + cur_start[0], 3),
                                "end": round(offset + end_ts, 3),
                                "text": line,
                            })

                    for i, tok in enumerate(tokens):
                        t = tok
                        cont = t.endswith("@@")
                        if cont:
                            t = t[:-2]
                        cur_len = len("".join(pieces).replace(" ", ""))
                        big_gap = last_ts is not None and ts[i] - last_ts >= GAP_BREAK
                        too_long = cur_len >= MAX_CHARS
                        too_dur = cur_start[0] is not None and ts[i] - cur_start[0] >= MAX_DUR
                        # 不在子詞接續中間斷（prev_cont）
                        if pieces and not prev_cont and (big_gap or too_long or too_dur):
                            flush(last_ts)
                            pieces.clear()
                            cur_start[0] = None
                            prev_ascii[0] = False
                        if cur_start[0] is None:
                            cur_start[0] = ts[i]
                        if t:
                            if t[0].isascii() and t[0].isalnum() and prev_ascii[0] and not prev_cont:
                                pieces.append(" ")
                            pieces.append(t)
                            prev_ascii[0] = t[-1].isascii() and t[-1].isalnum()
                        prev_cont = cont
                        last_ts = ts[i]
                    if pieces:
                        flush(last_ts)
                    return cues

                timed = self._vad_segments_timed(speech_samples, 16000)
                out_segs = []
                segs_iter = timed if timed else [(speech_samples, 0.0, duration)]
                for seg, s0, s1 in segs_iter:
                    stream = recognizer.create_stream()
                    stream.accept_waveform(sample_rate, seg)
                    recognizer.decode_stream(stream)
                    cues = _cues_from_result(stream.result, s0)
                    if cues is None:
                        # 無逐字時間 → 整段一條（後備）
                        line = _finalize_line(stream.result.text or "")
                        if line:
                            out_segs.append({"start": round(s0, 3), "end": round(s1, 3), "text": line})
                    else:
                        out_segs.extend(cues)
                logger.info(f"SRT 字幕：{duration:.1f}s -> {len(out_segs)} 條短字幕")
                return {
                    "success": True,
                    "segments": out_segs,
                    "duration": duration,
                    "language": "zh-TW",
                    "model_type": "sherpa-onnx",
                }

            # 長音訊（>15s）：用 VAD 切成多段、每段各自辨識再拼接。
            # Paraformer 是為短句設計的，整段塞太長會幻聽/吃字；分段可根治。
            # 短音訊維持原本單次解碼（零回歸）。
            LONG_AUDIO_SEC = 15.0

            segments = None
            if precog_result is None and duration > LONG_AUDIO_SEC:
                # 重用防幻聽閘門的切段（無增益時內容相同）；有套增益才重掃
                segments = (
                    _gate_segs if speech_samples is samples
                    else self._vad_segment_list(speech_samples)
                )

            if precog_result is not None:
                text, _precog_dur = precog_result
                logger.info(f"使用邊錄邊算結果（{duration:.1f}s 音訊，停止後僅補尾段）")
            elif segments and len(segments) > 1:
                # 逐段解碼。實測過 decode_streams 批次反而慢 2 倍：
                # 批次會把所有段 padding 到最長段（浪費算力），且單段解碼的
                # intra-op 8 執行緒已吃滿核心，沒有閒置算力可平行。
                logger.info(f"長音訊分段辨識：{duration:.1f}s -> {len(segments)} 段")
                raw_parts = [self._transcribe_samples(seg, sample_rate, recognizer) for seg in segments]
                text = smart_join(raw_parts)
            else:
                # 單次解碼：用逐字時間戳在「停頓」處斷行（韻律斷句，免 AI）
                stream = recognizer.create_stream()
                stream.accept_waveform(sample_rate, speech_samples)
                recognizer.decode_stream(stream)
                # 依停頓自動分行（issue #17）：預設關閉，講話頓一下思考不會被自動斷成多行；
                # 想要的人可在設定頁打開（auto_line_break，渲染端逐次用 options 帶入）。
                # SenseVoice 時間戳與 Paraformer 格式不同，比照 Whisper 略過。
                if not use_whisper and not use_sensevoice and options.get("auto_line_break", False):
                    text = self._apply_pause_breaks(stream.result)
                else:
                    text = (stream.result.text or "").strip()

            # 文字清理與依語系後處理：
            # 日文／韓文跳過中文標點、簡轉繁與中文拼音詞庫，防止日文漢字或韓文被改壞；
            # 英文跳過中文簡轉繁與中文語助詞規則，保留英文標點大小寫與英文專有名詞詞庫。
            _decode_ms = (time.time() - start_time) * 1000  # 含 gate；decode 為主
            user_hotwords = self._get_user_hotwords() if self.hotwords_enabled else []
            extra_redups = extract_hotword_redups(user_hotwords) if user_hotwords else None
            if asr_lang in ("ja", "ko"):
                text = text.strip()
            else:
                text = clean_transcript(text, extra_valid_redup=extra_redups)

            elapsed = time.time() - start_time
            rtf = elapsed / duration

            self.transcription_count += 1
            self.total_audio_duration += duration

            if asr_lang in ("ja", "ko"):
                final_text = text.strip()
                raw_out_text = final_text
            elif asr_lang == "en":
                final_text = normalize_english_case(localize_english_punct(text))
                if user_hotwords:
                    before_hw = final_text
                    final_text = apply_offline_hotwords(final_text, user_hotwords, score=self.hotwords_score)
                    if final_text != before_hw:
                        logger.info(f"熱詞修正生效 (score={self.hotwords_score:.1f}): '{before_hw[:60]}' -> '{final_text[:60]}'")
                raw_out_text = text
            else:
                # 逐行加標點（ct-punc 模型）+ 句末語助詞規則。
                # SenseVoice 開 use_itn=True 已自帶標點與數字正規化，跳過 ct-punc 避免重複標點又省延遲。
                punct_lines = []
                for ln in text.split("\n"):
                    if ln.strip():
                        p = ln if use_sensevoice else self._add_punctuation(ln)
                        p = apply_punct_rules(p)
                        punct_lines.append(p)
                    else:
                        punct_lines.append(ln)
                text_with_punc = "\n".join(punct_lines)
                # 規則式列點排版（免 AI）：第一/第二/第三… → 1. 2. 3. 換行清單
                text_with_punc = format_lists(text_with_punc)
                # 純英文行轉英文標點慣例（半形 + 句首大寫），中英混雜行不動
                text_with_punc = localize_english_punct(text_with_punc)

                final_text = normalize_english_case(to_traditional(strip_short_trailing_period(text_with_punc)))
                if user_hotwords:
                    before_hw = final_text
                    final_text = apply_offline_hotwords(final_text, user_hotwords, score=self.hotwords_score)
                    if final_text != before_hw:
                        logger.info(f"熱詞修正生效 (score={self.hotwords_score:.1f}): '{before_hw[:60]}' -> '{final_text[:60]}'")
                final_text = apply_emoji(final_text)
                raw_out_text = to_traditional(text)

            _total_ms = (time.time() - start_time) * 1000
            logger.info(
                f"耗時分解: gate={locals().get('_gate_ms', 0):.0f}ms "
                f"decode(含gate)={locals().get('_decode_ms', _total_ms):.0f}ms "
                f"後處理={_total_ms - locals().get('_decode_ms', _total_ms):.0f}ms "
                f"total={_total_ms:.0f}ms 音訊={duration:.1f}s lang={asr_lang}"
            )
            logger.info(f"轉錄完成: {final_text[:100]}... (RTF: {rtf:.3f})")

            return {
                "success": True,
                "text": final_text,
                "raw_text": raw_out_text,  # 保留原始無標點文本
                "confidence": 0.95,  # sherpa-onnx 不提供置信度，給個默認值
                "duration": duration,
                "language": "zh-TW" if asr_lang in ("auto", "zh", "yue") else asr_lang,
                "model_type": "sherpa-onnx",
                "rtf": rtf,
                "process_time": elapsed,
                "vad_skipped": skipped_duration,  # VAD 跳過的靜音時長
            }

        except Exception as e:
            error_msg = f"音頻轉錄失敗: {str(e)}"
            logger.error(error_msg)
            logger.error(traceback.format_exc())
            return {"success": False, "error": error_msg, "type": "transcription_error"}

    def check_status(self):
        """檢查狀態"""
        try:
            import sherpa_onnx
            return {
                "success": True,
                "installed": True,
                "initialized": self.initialized,
                "streaming_initialized": self.streaming_initialized,
                "version": sherpa_onnx.__version__,
                "model_dir": self.model_dir,
                "streaming_model_dir": self.streaming_model_dir,
                "num_threads": self.num_threads,
                "models": {
                    "asr": self.recognizer is not None,
                    "streaming_asr": self.streaming_recognizer is not None,
                    "vad": self.vad is not None,  # Silero VAD 狀態
                    "punc": self.punc_model is not None,  # ct-punc 狀態
                },
                "active_streaming_sessions": len(self.streaming_sessions),
            }
        except ImportError:
            return {
                "success": False,
                "installed": False,
                "initialized": False,
                "streaming_initialized": False,
                "error": "sherpa-onnx 未安裝",
            }

    def get_performance_stats(self):
        """獲取性能統計"""
        return {
            "transcription_count": self.transcription_count,
            "total_audio_duration": round(self.total_audio_duration, 2),
            "average_duration": round(
                self.total_audio_duration / max(1, self.transcription_count), 2
            ),
            "vad_skipped_duration": round(self.vad_skipped_duration, 2),
            "vad_efficiency": round(
                self.vad_skipped_duration / max(0.01, self.total_audio_duration) * 100, 1
            ) if self.total_audio_duration > 0 else 0,
            "initialized": self.initialized,
            "engine": "sherpa-onnx",
            "num_threads": self.num_threads,
            "vad_enabled": self.vad is not None,
            # 串流 VAD 統計
            "streaming_vad_enabled": self.streaming_vad_enabled,
            "streaming_vad_total": self.streaming_vad_total,
            "streaming_vad_skipped": self.streaming_vad_skipped,
            "streaming_vad_efficiency": round(
                self.streaming_vad_skipped / max(1, self.streaming_vad_total) * 100, 1
            ),
        }

    # ========== 熱詞管理方法 ==========

    # 內建熱詞（不顯示給使用者，但會用於辨識）
    # 注意：模型使用簡體中文詞彙表，熱詞必須用簡體+空格分隔
    _BUILTIN_HOTWORDS = [
        # 產品相關
        "声 声 慢",        # 聲聲慢
        "语 音 转 录",     # 語音轉錄
        "转 录",           # 轉錄
        # 前端技術
        "异 步",           # 非同步
        "同 步",           # 同步
        "缓 存",           # 快取
        "优 化",           # 優化
        "渲 染",           # 渲染
        "组 件",           # 組件
        "框 架",           # 框架
        "状 态",           # 狀態
        "响 应 式",        # 響應式
        "面 包 屑",        # 麵包屑
        "导 航 栏",        # 導航欄
        "路 由",           # 路由
        "钩 子",           # 鉤子 (hooks)
        "插 件",           # 插件
        # 後端技術
        "接 口",           # 接口 (API)
        "函 数",           # 函數
        "回 调",           # 回調 (callback)
        "线 程",           # 線程
        "进 程",           # 進程
        "容 器",           # 容器
        "部 署",           # 部署
        "编 译",           # 編譯
        "调 试",           # 調試
        # 通用開發
        "依 赖",           # 依賴
        "模 块",           # 模組
        "配 置",           # 配置
        "环 境 变 量",     # 環境變數
        "异 常",           # 異常
        "错 误",           # 錯誤
        "日 志",           # 日誌
        "策 略",           # 策略
    ]

    def _get_hotwords_path(self):
        """取得熱詞檔案路徑"""
        user_data_dir = os.environ.get("ELECTRON_USER_DATA", ".")
        return os.path.join(user_data_dir, "hotwords.txt")

    def _get_hotwords_config_path(self):
        """取得熱詞設定檔路徑（持久化 enabled 與 score，重開軟體不歸零）"""
        user_data_dir = os.environ.get("ELECTRON_USER_DATA", ".")
        return os.path.join(user_data_dir, "hotwords_config.json")

    def _load_hotwords_config(self):
        cfg_path = self._get_hotwords_config_path()
        if not os.path.exists(cfg_path):
            return
        try:
            with open(cfg_path, 'r', encoding='utf-8') as f:
                data = json.load(f)
            if isinstance(data, dict):
                if "enabled" in data:
                    self.hotwords_enabled = bool(data["enabled"])
                if "score" in data:
                    self.hotwords_score = max(1.0, min(3.0, float(data["score"])))
            logger.info(f"載入熱詞設定: enabled={self.hotwords_enabled}, score={self.hotwords_score}")
        except Exception as e:
            logger.warning(f"載入熱詞設定檔失敗（改用預設值）: {e}")

    def _save_hotwords_config(self):
        cfg_path = self._get_hotwords_config_path()
        try:
            os.makedirs(os.path.dirname(cfg_path) or '.', exist_ok=True)
            with open(cfg_path, 'w', encoding='utf-8') as f:
                json.dump(
                    {"enabled": self.hotwords_enabled, "score": self.hotwords_score},
                    f,
                    ensure_ascii=False,
                    indent=2,
                )
        except Exception as e:
            logger.warning(f"儲存熱詞設定檔失敗: {e}")

    def _load_hotwords_file(self):
        """從檔案載入熱詞"""
        hotwords_path = self._get_hotwords_path()
        words = []

        if os.path.exists(hotwords_path):
            try:
                with open(hotwords_path, 'r', encoding='utf-8') as f:
                    for line in f:
                        line = line.strip()
                        # 跳過空行和註解
                        if line and not line.startswith('#'):
                            words.append(line)
                logger.info(f"載入 {len(words)} 個熱詞從 {hotwords_path}")
            except Exception as e:
                logger.error(f"載入熱詞檔案失敗: {e}")
        else:
            logger.info(f"熱詞檔案不存在: {hotwords_path}，將使用空列表")

        return words

    def _get_user_hotwords(self):
        """帶檔案 mtime/size 快取讀取使用者自訂熱詞（供離線熱詞後處理使用，不混入內建 30 詞）。"""
        hotwords_path = self._get_hotwords_path()
        try:
            st = os.stat(hotwords_path)
            sig = (hotwords_path, st.st_mtime_ns, st.st_size)
        except OSError:
            self._user_hotwords_cache = None
            return []
        if self._user_hotwords_cache and self._user_hotwords_cache[0] == sig:
            return self._user_hotwords_cache[1]
        words = self._load_hotwords_file()
        self._user_hotwords_cache = (sig, words)
        return words

    def _get_all_hotwords(self):
        """取得所有熱詞（包含內建 + 使用者自訂）"""
        user_words = self._load_hotwords_file()
        # 合併內建熱詞，避免重複
        all_words = list(self._BUILTIN_HOTWORDS)
        for word in user_words:
            if word not in all_words:
                all_words.append(word)
        return all_words

    def _save_hotwords_file(self, words):
        """儲存熱詞到檔案"""
        hotwords_path = self._get_hotwords_path()

        try:
            # 確保目錄存在
            os.makedirs(os.path.dirname(hotwords_path) or '.', exist_ok=True)

            with open(hotwords_path, 'w', encoding='utf-8') as f:
                f.write("# 熱詞列表 - 每行一個詞彙\n")
                for word in words:
                    if word.strip():
                        f.write(f"{word.strip()}\n")

            logger.info(f"儲存 {len(words)} 個熱詞到 {hotwords_path}")
            return True
        except Exception as e:
            logger.error(f"儲存熱詞檔案失敗: {e}")
            return False

    def get_hotwords(self):
        """取得熱詞設定"""
        words = self._load_hotwords_file()
        return {
            "success": True,
            "enabled": self.hotwords_enabled,
            "score": self.hotwords_score,
            "words": words,
        }

    def set_hotwords(self, config):
        """設定熱詞 (enabled, score, words)"""
        try:
            changed = False

            # 更新 enabled
            if "enabled" in config:
                new_enabled = bool(config["enabled"])
                if self.hotwords_enabled != new_enabled:
                    self.hotwords_enabled = new_enabled
                    changed = True
                    logger.info(f"熱詞功能: {'啟用' if new_enabled else '停用'}")

            # 更新 score
            if "score" in config:
                new_score = float(config["score"])
                # 限制分數範圍 1.0 - 3.0
                new_score = max(1.0, min(3.0, new_score))
                if self.hotwords_score != new_score:
                    self.hotwords_score = new_score
                    changed = True
                    logger.info(f"熱詞分數: {new_score}")

            # 更新 words
            if "words" in config:
                words = config["words"]
                if isinstance(words, list):
                    self._save_hotwords_file(words)
                    self._user_hotwords_cache = None
                    changed = True
                    logger.info(f"更新熱詞列表: {len(words)} 個詞")

            if changed:
                self._save_hotwords_config()

            # 如果有變更且串流辨識器已初始化，需要重新初始化
            if changed and self.streaming_initialized:
                logger.info("熱詞設定變更，重新初始化串流辨識器...")
                self.streaming_initialized = False
                self.streaming_recognizer = None
                # 清除所有進行中的串流會話
                if self.streaming_sessions:
                    logger.warning(f"清除 {len(self.streaming_sessions)} 個進行中的串流會話")
                    self.streaming_sessions.clear()
                # 重新初始化
                init_result = self.initialize_streaming()
                if not init_result["success"]:
                    return {
                        "success": False,
                        "error": f"重新初始化串流辨識器失敗: {init_result.get('error', '未知錯誤')}",
                    }

            return {
                "success": True,
                "enabled": self.hotwords_enabled,
                "score": self.hotwords_score,
                "words": self._load_hotwords_file(),
            }

        except Exception as e:
            error_msg = f"設定熱詞失敗: {str(e)}"
            logger.error(error_msg)
            logger.error(traceback.format_exc())
            return {"success": False, "error": error_msg}

    # ================================

    def run(self):
        """運行服務器主循環"""
        logger.info("Sherpa-ONNX 服務器啟動")

        # 初始化
        init_result = self.initialize()
        print(json.dumps(init_result, ensure_ascii=False))
        sys.stdout.flush()

        while self.running:
            try:
                line = sys.stdin.readline()
                if not line:
                    break

                line = line.strip()
                if not line:
                    continue

                try:
                    command = json.loads(line)
                except json.JSONDecodeError:
                    result = {"success": False, "error": "無效的 JSON 命令"}
                    print(json.dumps(result, ensure_ascii=False))
                    sys.stdout.flush()
                    continue

                # 處理命令
                action = command.get("action")

                if action == "transcribe":
                    audio_path = command.get("audio_path")
                    options = command.get("options", {})
                    result = self.transcribe_audio(audio_path, options)
                elif action == "status":
                    result = self.check_status()
                elif action == "stats":
                    result = {"success": True, "stats": self.get_performance_stats()}
                elif action == "tts":
                    # 操作模式「念出來」：Edge 神經網路語音（線上、免費、好聽），回傳 base64 MP3
                    tts_text = command.get("text", "") or ""
                    voice = command.get("voice", "zh-TW-HsiaoChenNeural")
                    rate = command.get("rate", "+0%")
                    if not tts_text.strip():
                        result = {"success": False, "error": "沒有文字可朗讀"}
                    else:
                        try:
                            import edge_tts, asyncio, base64

                            async def _synth():
                                comm = edge_tts.Communicate(tts_text, voice, rate=rate)
                                buf = bytearray()
                                async for chunk in comm.stream():
                                    if chunk.get("type") == "audio":
                                        buf += chunk["data"]
                                return bytes(buf)

                            audio = asyncio.run(_synth())
                            if not audio:
                                result = {"success": False, "error": "TTS 無音訊"}
                            else:
                                result = {"success": True, "audio_b64": base64.b64encode(audio).decode("ascii")}
                        except Exception as _e:
                            result = {"success": False, "error": f"Edge TTS 失敗: {_e}"}
                elif action == "text_transform":
                    # 操作模式：對選取文字做純文字轉換（簡繁互轉等）
                    mode = command.get("mode", "")
                    src = command.get("text", "") or ""
                    if mode in ("to_traditional", "s2tw"):
                        out = to_traditional(src)
                    elif mode in ("to_simplified", "tw2s"):
                        out = to_simplified(src)
                    else:
                        result = {"success": False, "error": f"未知轉換模式: {mode}"}
                        print(json.dumps(result, ensure_ascii=False))
                        sys.stdout.flush()
                        continue
                    result = {"success": True, "text": out}
                # ========== 語音符號（自訂表情/符號）==========
                elif action == "set_custom_emojis":
                    set_custom_emojis(command.get("emojis", {}) or {})
                    result = {"success": True}
                elif action == "get_emoji_map":
                    result = {"success": True, "builtin": get_builtin_emojis()}
                # ========== 串流辨識命令 ==========
                # ========== 邊錄邊算（precog）命令 ==========
                elif action == "precog_start":
                    result = self.precog_start(
                        command.get("profile", "standard"),
                        command.get("language", "auto"),
                    )
                elif action == "precog_feed":
                    result = self.precog_feed(command.get("audio_data"))
                elif action == "precog_abort":
                    result = self.precog_abort()
                elif action == "stream_init":
                    session_id = command.get("session_id")
                    options = command.get("options", {})
                    result = self.stream_init(session_id, options)
                elif action == "stream_feed":
                    session_id = command.get("session_id")
                    audio_data = command.get("audio_data")
                    is_final = command.get("is_final", False)
                    result = self.stream_feed(session_id, audio_data, is_final)
                elif action == "stream_end":
                    session_id = command.get("session_id")
                    result = self.stream_end(session_id)
                elif action == "init_streaming":
                    result = self.initialize_streaming()
                # ========== 熱詞命令 ==========
                elif action == "get_hotwords":
                    result = self.get_hotwords()
                elif action == "set_hotwords":
                    config = command.get("config", {})
                    result = self.set_hotwords(config)
                # ================================
                elif action == "exit":
                    result = {"success": True, "message": "服務器退出"}
                    print(json.dumps(result, ensure_ascii=False))
                    sys.stdout.flush()
                    break
                else:
                    result = {"success": False, "error": f"未知命令: {action}"}

                print(json.dumps(result, ensure_ascii=False))
                sys.stdout.flush()

            except KeyboardInterrupt:
                break
            except Exception as e:
                error_result = {
                    "success": False,
                    "error": str(e),
                    "traceback": traceback.format_exc(),
                }
                print(json.dumps(error_result, ensure_ascii=False))
                sys.stdout.flush()

        logger.info("Sherpa-ONNX 服務器退出")


if __name__ == "__main__":
    # 強制 stdout/stderr 用 UTF-8。打包成 exe 後預設會跟系統碼頁(Big5)，
    # 中文的尾位元組可能含 \ 或 } 而破壞 JSON，導致主程序收到的初始化回應解析失敗。
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
        # stdin 也要 UTF-8：打包 exe 預設用系統碼頁(Big5)讀 stdin，含中文的指令
        #（text_transform 簡繁、tts 念出來）會被解成 surrogate 而出錯。
        sys.stdin.reconfigure(encoding="utf-8")
    except Exception:
        pass

    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", type=str, default=None,
                        help="sherpa-onnx 模型目錄")
    args = parser.parse_args()

    # 常駐在背景時 Windows 會把辨識排到省電核心，解碼慢約十倍；明確要求不節流。
    qos_applied = disable_power_throttling()

    server = SherpaServer(model_dir=args.model_dir)
    logger.info(f"省電節流: {'已要求不節流' if qos_applied else '未變更（非 Windows 或系統不支援）'}")
    server.run()
