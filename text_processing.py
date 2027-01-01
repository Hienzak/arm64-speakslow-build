#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
文字後處理層（純函式、無狀態）— 從 sherpa_server.py 抽出。
職責：簡轉繁、全形→半形、去口吃疊字、合併英文字母、贅詞/語氣詞清理、
語助詞標點規則、規則式列點排版。供 sherpa_server 與測試使用。
"""

import re
import logging

# 簡轉繁轉換器
logger_init = logging.getLogger(__name__)
try:
    from opencc import OpenCC
    try:
        _opencc_converter = OpenCC('s2tw')  # 簡體→繁體（台灣標準字，吃不會變喫）
    except Exception:
        _opencc_converter = OpenCC('s2t')   # 沒有 s2tw 配置時退回 s2t
except Exception as _e:
    _opencc_converter = None
    logger_init.warning(f"OpenCC 不可用，將不進行簡轉繁轉換: {_e}")

# OpenCC 的 s2tw 把「账」轉成貝部的「賬」，但台灣標準字是巾部的「帳」(帳號/帳單/記帳)。
# 台灣不用「賬」，故一律修正；如有其他類似的台標字偏差也可加進來。
_TW_CHAR_FIX = str.maketrans({"賬": "帳"})


def to_traditional(text):
    """將簡體中文轉換為繁體中文（並修成台灣標準字）"""
    if not text or _opencc_converter is None:
        return text
    try:
        return _opencc_converter.convert(text).translate(_TW_CHAR_FIX)
    except Exception:
        return text

# 繁轉簡轉換器（供「操作模式」語音指令「轉成簡體」使用）
try:
    from opencc import OpenCC as _OpenCC2
    try:
        _opencc_t2s = _OpenCC2('tw2s')  # 繁體（台灣）→簡體
    except Exception:
        _opencc_t2s = _OpenCC2('t2s')   # 退回一般繁→簡
except Exception:
    _opencc_t2s = None

def to_simplified(text):
    """將繁體中文轉換為簡體中文"""
    if not text or _opencc_t2s is None:
        return text
    try:
        return _opencc_t2s.convert(text)
    except Exception:
        return text


def normalize_ascii_width(text):
    """全形英文字母 / 數字 → 半形（不動中文與全形標點，避免破壞，。？）"""
    if not text:
        return text
    out = []
    for ch in text:
        code = ord(ch)
        if 0xFF10 <= code <= 0xFF19 or 0xFF21 <= code <= 0xFF3A or 0xFF41 <= code <= 0xFF5A:
            out.append(chr(code - 0xFEE0))  # 全形數字/字母 → 半形
        else:
            out.append(ch)
    return ''.join(out)


# 有效疊字白名單（AA 形式，含簡繁）。不在名單內的連續重複中文字 → 視為口吃收成 1 個。
_VALID_REDUP = set((
    # 家庭稱謂
    "爸爸 妈妈 媽媽 爹爹 哥哥 姐姐 弟弟 妹妹 爷爷 爺爺 奶奶 公公 婆婆 叔叔 婶婶 嬸嬸 伯伯 姑姑 舅舅 姨姨 宝宝 寶寶 乖乖 囡囡 妞妞 弟弟 哥哥 "
    # 動作（看一看）
    "看看 想想 试试 試試 走走 说说 說說 讲讲 講講 聊聊 玩玩 等等 找找 问问 問問 摸摸 抱抱 亲亲 親親 拍拍 数数 數數 闻闻 聞聞 尝尝 嚐嚐 写写 寫寫 读读 讀讀 算算 比比 量量 翻翻 查查 学学 學學 练练 練練 唱唱 跳跳 笑笑 猜猜 瞧瞧 望望 听听 聽聽 坐坐 站站 歇歇 动动 動動 转转 轉轉 晃晃 逛逛 试试 摇摇 搖搖 "
    # 副詞
    "慢慢 快快 刚刚 剛剛 常常 偏偏 渐渐 漸漸 轻轻 輕輕 重重 默默 悄悄 纷纷 紛紛 久久 早早 迟迟 遲遲 连连 連連 频频 頻頻 屡屡 屢屢 苦苦 深深 浅浅 淺淺 远远 遠遠 近近 团团 團團 牢牢 死死 紧紧 緊緊 松松 鬆鬆 稳稳 穩穩 偷偷 暗暗 明明 空空 满满 滿滿 处处 處處 时时 時時 步步 层层 層層 点点 點點 滴滴 一一 "
    # 量詞/名詞
    "个个 個個 条条 條條 件件 种种 種種 样样 樣樣 天天 年年 月月 日日 夜夜 人人 家家 户户 戶戶 村村 区区 區區 场场 場場 "
    # 形容
    "好好 多多 少少 大大 小小 长长 長長 短短 胖胖 瘦瘦 圆圆 圓圓 扁扁 红红 紅紅 绿绿 綠綠 蓝蓝 藍藍 黄黄 黃黃 黑黑 白白 亮亮 甜甜 酸酸 辣辣 咸咸 鹹鹹 香香 臭臭 暖暖 凉凉 涼涼 热热 熱熱 冷冷 软软 軟軟 硬硬 厚厚 薄薄 嫩嫩 脆脆 高高 低低 矮矮 满满 "
    # 語氣/擬聲（含語助詞疊用）
    "谢谢 謝謝 拜拜 嗯嗯 哈哈 呵呵 嘿嘿 嘻嘻 哼哼 喵喵 汪汪 咚咚 叮叮 啦啦 唉唉 哎哎 "
    "呀呀 啊啊 哇哇 哦哦 喔喔 嗚嗚 噢噢 咦咦"
).split())


def _is_cjk(ch):
    return 0x4E00 <= ord(ch) <= 0x9FFF


def collapse_repeats(text, extra_valid_redup=None):
    """去除口吃式重複字，但保留有效疊字（含使用者熱詞中的疊字名，如 珊珊/婷婷）。
    - XX 在白名單（慢慢、謝謝、看看...或熱詞疊字）→ 保留 2 個
    - 前或後也是「不同字的疊字」→ 視為 AABB 疊詞（吃吃喝喝、開開心心）→ 保留 2 個
    - 否則視為口吃 → 收成 1 個（吃吃牛肉→吃牛肉、我我→我）
    - 非中文（英文/數字/標點）不動
    """
    if not text:
        return text
    valid_redup = _VALID_REDUP if not extra_valid_redup else (_VALID_REDUP | set(extra_valid_redup))
    # 先切成連續段 (字, 次數)
    runs = []
    i, n = 0, len(text)
    while i < n:
        ch = text[i]
        j = i
        while j < n and text[j] == ch:
            j += 1
        runs.append((ch, j - i))
        i = j

    out = []
    for k, (ch, run) in enumerate(runs):
        if run >= 2 and _is_cjk(ch):
            prev_dup = k > 0 and runs[k - 1][1] >= 2 and runs[k - 1][0] != ch and _is_cjk(runs[k - 1][0])
            next_dup = k + 1 < len(runs) and runs[k + 1][1] >= 2 and runs[k + 1][0] != ch and _is_cjk(runs[k + 1][0])
            if (ch + ch) in valid_redup or prev_dup or next_dup:
                out.append(ch * 2)   # 有效疊字 / AABB 疊詞 → 保留 2
            else:
                out.append(ch)       # 口吃 → 收成 1
        else:
            out.append(ch * run)
    return ''.join(out)


def merge_spaced_letters(text):
    """合併被空白拆開的單一英文字母（Paraformer 常把英文逐字母吐出：
    "h e n t" → "hent"），但保留正常的英文詞間空白（"hello world" 不動）。
    """
    if not text or ' ' not in text:
        return text
    import re
    # 連續的「單一字母 + 空白」序列 → 去掉中間空白（用 ASCII lookaround，
    # 不用 \b，因為中文也算 word char 會誤判，導致 開h 連在一起時抓不到 h）
    return re.sub(
        r'(?<![A-Za-z])([A-Za-z](?: [A-Za-z])+)(?![A-Za-z])',
        lambda m: m.group(1).replace(' ', ''),
        text
    )


# 常見發語詞 / 口頭禪：連續重複（即使只重複 2 次）多半是口吃，收成 1 次。
_FILLER_WORDS = ["其實", "然後", "就是", "那個", "這個", "反正", "所以",
                 "可是", "但是", "不過", "而且", "對啊", "對對", "那就", "之類"]


def collapse_phrase_repeats(text):
    """去除「詞組」層級的口吃重複：
    - 任何 2~4 字詞連續重複 3 次以上 → 收成 1 次（其實其實其實 → 其實）
    - 發語詞（_FILLER_WORDS）連續重複 2 次以上 → 收成 1 次（然後然後 → 然後）
    - 一般 2 字詞剛好重複 2 次（快樂快樂）暫不處理，避免誤刪正常疊詞（研究研究）
    """
    if not text:
        return text
    import re
    # 1) 任意 2~4 字詞重複 3+ 次 → 1 次
    text = re.sub(r'([一-鿿]{2,4})\1{2,}', r'\1', text)
    # 2) 發語詞重複 2+ 次 → 1 次
    for w in _FILLER_WORDS:
        text = re.sub(r'(?:' + re.escape(w) + r'){2,}', w, text)
    return text


def normalize_interjections(text):
    """語助詞正規化：哎/誒 → 欸；移除單獨的遲疑語助詞 呃。"""
    if not text:
        return text
    text = text.replace('哎', '欸').replace('誒', '欸')
    text = text.replace('呃', '')
    return text


# 句末片語 → 標點規則。標點模型常漏「！」，這裡用結尾片語補判 ？/！。
# 註：此時文字仍為簡體（to_traditional 在最後才做），故用簡體片語。
_PUNCT_RULES = {
    "？": ["什么啊", "怎么啊", "为什么啊", "可以吗", "好吗", "是不是", "对不对",
           "行不行", "好不好", "要不要", "有没有", "是吗", "对吗", "能不能"],
    "！": ["怎样啦", "这样啦", "干嘛啦", "什么啦", "这样啊", "欸呀呀", "太棒了",
           "好厉害", "真的假的", "不会吧", "天啊", "我的天"],
}


# 句末「單字語助詞」→ 標點（主規則，命中率高）。
# 疑問語氣 → ？；感嘆/驚嘆語氣 → ！。（含簡繁，文字此時為簡體但一併納入）
_END_PARTICLE_PUNCT = {
    '吗': '？', '嗎': '？', '呢': '？',
    '啊': '！', '呀': '！', '啦': '！', '哇': '！',
    '喔': '！', '哦': '！', '噢': '！', '耶': '！', '欸': '！',
}
_PARTICLE_CLASS = '吗嗎呢啊呀啦哇喔哦噢耶欸'


def apply_punct_rules(text):
    """修正句末標點：
    1) 句末單字語助詞（啊→！、吗→？...）—— 主規則
    2) 句末多字片語（对不对→？、真的假的→！...）—— 補充
    只在句末標點（。！？）或字串結尾前作用；句中的「啊，」等逗號不動。
    """
    if not text:
        return text
    import re

    # 1) 句末單字語助詞 + 句末標點 → 換標點
    text = re.sub(
        r'([' + _PARTICLE_CLASS + r'])([。！？])',
        lambda m: m.group(1) + _END_PARTICLE_PUNCT.get(m.group(1), m.group(2)),
        text
    )
    # 句末單字語助詞在字串結尾、沒有標點 → 補上
    text = re.sub(
        r'([' + _PARTICLE_CLASS + r'])$',
        lambda m: m.group(1) + _END_PARTICLE_PUNCT[m.group(1)],
        text
    )

    # 2) 多字片語補充（針對非語助詞結尾，如 对不对 / 是不是）
    for mark, phrases in _PUNCT_RULES.items():
        for p in phrases:
            ep = re.escape(p)
            text = re.sub(ep + r'[。，！？]', p + mark, text)
            text = re.sub(ep + r'$', p + mark, text)

    # 3) 台灣語尾「吼/齁」常被辨識成「哈」。
    # 判斷依據：吼永遠是「單獨一個 + 在句尾」（對吼、好吼），
    # 真正的哈幾乎都是疊字（哈哈）或詞組（哈囉/哈密瓜）。
    # 故：前後都不是哈、後面接標點或行尾的單獨哈 → 還原成吼。
    text = re.sub(r'(?<!哈)哈(?=[。！？，、]|$)', '吼', text, flags=re.M)

    # 4) 句尾「好」也常是「吼」——但只敢做保守子集：
    # 「動詞+好」（搞好/修好/寫好/準備好）是合法句尾的大宗，不能亂動。
    # 唯有「好」前面已經是另一個語助詞（了/啊/嘛/耶/喔/欸/吧/呢/哦/對）時，
    # 它不可能是動補結構 → 必是語尾吼。例：搞好了好 → 搞好了吼、對好 → 對吼。
    text = re.sub(r'(?<=[了啊嘛耶喔欸吧呢哦對])好(?=[。！？，、]|$)', '吼', text, flags=re.M)
    return text


# 語音表情符號：聽寫時講「X表情 / X符號」→ 直接替換成 emoji（免切操作模式）。
# 一定要帶「表情/符號」後綴才換，避免把「火焰」這種正常詞吃掉。
_EMOJI_MAP = {
    "火焰": "🔥", "火": "🔥", "燃燒": "🔥",
    "哭": "😭", "大哭": "😭", "哭哭": "😢", "想哭": "😢", "哭泣": "😭", "淚": "😢", "流淚": "😢",
    "感動": "🥹", "感人": "🥹", "委屈": "🥺", "可憐": "🥺", "拜託你": "🥺",
    "笑": "😂", "大笑": "🤣", "哈哈": "😄", "微笑": "🙂", "笑死": "🤣", "孝死": "🤣", "笑死了": "🤣",
    "無奈": "😅", "尷尬": "😅",
    "愛心": "❤️", "愛": "❤️", "紅心": "❤️",
    "愛你": "😍", "花痴": "😍", "戀愛": "😍",
    "讚": "👍", "比讚": "👍", "棒": "👍", "贊": "👍", "點讚": "👍", "點贊": "👍", "比贊": "👍", "大拇指": "👍", "拇指": "👍", "大拇哥": "👍", "倒讚": "👎", "倒贊": "👎", "噓": "👎",
    "生氣": "😡", "憤怒": "😡", "怒": "😡",
    "驚訝": "😮", "嚇到": "😱", "驚嚇": "😱",
    "思考": "🤔",
    "派對": "🎉", "慶祝": "🎉", "灑花": "🎉", "撒花": "🎉",
    "酷": "😎", "墨鏡": "😎",
    "睡覺": "😴", "想睡": "😴", "累": "😩",
    "噁心": "🤢", "嘔吐": "🤮",
    "骷髏": "💀",
    "便便": "💩", "大便": "💩",
    "錢": "💰", "金錢": "💰",
    "禮物": "🎁",
    "拜託": "🙏", "祈禱": "🙏", "感謝": "🙏",
    "鼓掌": "👏", "拍手": "👏",
    "揮手": "👋", "掰掰": "👋",
    "星星": "⭐", "閃亮": "✨", "亮晶晶": "✨",
    "問號": "？", "驚嘆號": "！", "驚歎號": "！", "感嘆號": "！", "感歎號": "！", "紅色問號": "❓", "紅色驚嘆號": "❗",
    "勾勾": "✅", "打勾": "✅", "正確": "✅",
    "叉叉": "❌", "錯誤": "❌",
    # 表情類
    "邪惡": "😈", "惡魔": "😈", "魔鬼": "😈", "壞笑": "😈",
    "天使": "😇",
    "親親": "😘", "啾咪": "😘", "飛吻": "😘",
    "親一個": "💋", "嘴唇": "💋",
    "翻白眼": "🙄", "白眼": "🙄",
    "噓": "🤫", "安靜": "🤫",
    "暈": "😵", "頭暈": "😵", "暈倒": "😵",
    "發燒": "🤒", "生病": "🤒",
    "流汗": "😓", "冷汗": "😰",
    "流口水": "🤤", "嘴饞": "🤤",
    "得意": "😏", "奸笑": "😏",
    "委屈": "🥺", "可憐": "🥺", "拜託你": "🥺",
    "傻眼": "😳", "害羞": "☺️",
    "閉嘴": "🤐",
    "錢眼": "🤑", "發財": "🤑",
    "戴口罩": "😷", "口罩": "😷",
    "肌肉": "💪", "加油": "💪",
    "比心": "🫶", "愛心手": "🫶",
    "握手": "🤝", "合作": "🤝",
    "眼睛": "👀", "看": "👀",
    "一百分": "💯", "滿分": "💯", "一百": "💯",
    "爆炸": "💥", "炸開": "💥",
    "心碎": "💔",
    "怦然心動": "💓", "心動": "💓",
    # 角色 / 動物
    "小丑": "🤡",
    "機器人": "🤖",
    "鬼": "👻", "幽靈": "👻",
    "外星人": "👽",
    "獨角獸": "🦄",
    "小狗": "🐶", "狗": "🐶",
    "小貓": "🐱", "貓": "🐱",
    "豬": "🐷",
    # 物件 / 場景
    "炸彈": "💣",
    "閃電": "⚡",
    "彩虹": "🌈",
    "太陽": "☀️",
    "月亮": "🌙",
    "下雪": "❄️", "雪花": "❄️",
    "下雨": "🌧️",
    "咖啡": "☕",
    "喝酒": "🍺", "啤酒": "🍺", "乾杯": "🍻",
    "蛋糕": "🎂", "生日": "🎂",
    "披薩": "🍕", "比薩": "🍕",
    "漢堡": "🍔",
    "音樂": "🎵", "唱歌": "🎤",
    "點子": "💡", "燈泡": "💡", "靈感": "💡",
    "鎖": "🔒",
    "鑰匙": "🔑",
    "通知": "🔔", "鈴鐺": "🔔",
    "搜尋": "🔍", "放大鏡": "🔍",
    "等待": "⏳", "沙漏": "⏳",
    "時鐘": "⏰", "鬧鐘": "⏰",
    "冠軍": "🏆", "獎盃": "🏆",
    "金牌": "🥇",
    "皇冠": "👑", "王冠": "👑",
    "鑽石": "💎",
    "玫瑰": "🌹", "花": "🌹",
    "火箭": "🚀", "起飛": "🚀",
    "地球": "🌍",
    "車": "🚗", "汽車": "🚗",
    "警告": "⚠️", "注意": "⚠️",
    "禁止": "🚫", "不准": "🚫",
    # 標點 / 括號符號（講「X符號」插入，例如「書名號符號」→《》）。
    # 成對的括號/引號直接插一對，游標移進去打字即可。
    "書名號": "《》", "雙書名號": "《》", "單書名號": "〈〉", "小書名號": "〈〉",
    "引號": "「」", "雙引號": "『』", "單引號": "「」",
    "括號": "（）", "小括號": "（）", "圓括號": "（）",
    "中括號": "【】", "方括號": "［］", "大括號": "｛｝",
    "句號": "。", "逗號": "，", "頓號": "、",
    "冒號": "：", "分號": "；",
    "破折號": "——", "刪節號": "……", "省略號": "……", "間隔號": "・",
    # 數學 / 其他符號
    "等號": "=", "等於": "=", "加號": "+", "減號": "-", "乘號": "×", "除號": "÷",
    "正負": "±", "大於": ">", "小於": "<", "大於等於": "≥", "小於等於": "≤",
    "不等於": "≠", "約等於": "≈", "百分號": "%", "百分比": "%",
    "度": "°", "攝氏": "℃", "華氏": "℉",
    "井號": "#", "井字號": "#", "小老鼠": "@", "美元": "$", "錢字號": "$",
    "向右箭頭": "→", "向左箭頭": "←", "向上箭頭": "↑", "向下箭頭": "↓", "箭頭": "→",
    "星號": "＊", "波浪號": "～", "豎線": "｜",
}
# 使用者自訂的符號（從 DB 載入，覆蓋/補充內建表）。可在執行中更新。
_CUSTOM_EMOJI = {}
_EFFECTIVE_EMOJI = dict(_EMOJI_MAP)


def _build_emoji_re(keys):
    return re.compile(
        # 名字「前面」被標點模型硬塞的逗號/頓號/空白也吃掉，否則插符號會變「，！」。
        r"[，、\s]?"
        + "(" + "|".join(sorted(map(re.escape, keys), key=len, reverse=True)) + ")"
        # 名字與「表情」之間、以及「表情」之後，標點模型常塞句點 → 一併吃掉。
        # 「表」常被聽成「錶」，一併認。
        + r"[。，、！？\s]{0,3}的?(?:[表錶]情符號|[表錶]情|符號|emoji)[。，、！？\s]?",
        re.I,
    )


_EMOJI_RE = _build_emoji_re(_EFFECTIVE_EMOJI.keys())


def set_custom_emojis(mapping):
    """設定使用者自訂符號（{觸發詞: 符號}）。立即生效，與內建表合併（自訂優先）。"""
    global _CUSTOM_EMOJI, _EFFECTIVE_EMOJI, _EMOJI_RE
    _CUSTOM_EMOJI = {str(k).strip(): str(v) for k, v in (mapping or {}).items() if str(k).strip() and str(v)}
    _EFFECTIVE_EMOJI = {**_EMOJI_MAP, **_CUSTOM_EMOJI}
    _EMOJI_RE = _build_emoji_re(_EFFECTIVE_EMOJI.keys())


def get_builtin_emojis():
    """回傳內建符號對照表（給設定頁顯示用）。"""
    return dict(_EMOJI_MAP)


def apply_emoji(text):
    """把「X表情 / X符號」換成對應 emoji（X 要在表中，否則整段保留不動）。
    容忍標點模型在中間/結尾塞的句點，並認「錶」=「表」。內建 + 使用者自訂。"""
    if not text:
        return text
    return _EMOJI_RE.sub(lambda m: _EFFECTIVE_EMOJI.get(m.group(1), m.group(0)), text)


def strip_short_trailing_period(text):
    """很短的單詞 / 短句，結尾的「。」拿掉（選字重唸換字、單詞口述時很煩）。
    只處理：單行、結尾是。、句中無其他。！？、本體 ≤5 個字元。
    「！」「？」保留 —— 那是刻意的語氣 / 疑問。"""
    if not text:
        return text
    if "\n" in text.strip():
        return text  # 多行（多句 / 列點）不動
    t = text.rstrip()
    if t.endswith("。"):
        body = t[:-1]
        if not any(p in body for p in "。！？") and len(body.strip()) <= 5:
            return body
    return text


# 自動列點（第一二三→1.2.3）預設「關閉」：誤觸率偏高，使用者多半不想被自動分點。
# 由設定 auto_format_lists 控制；渲染端每次辨識用 options 帶進來、後端據此設旗標。
_FORMAT_LISTS_ENABLED = False


def set_format_lists_enabled(enabled):
    global _FORMAT_LISTS_ENABLED
    _FORMAT_LISTS_ENABLED = bool(enabled)


def format_lists(text):
    """規則式列點排版（免 AI）：偵測「第一…第二…第三…」連續列舉，
    轉成換行的「1. 2. 3.」清單，開頭引言補上冒號。
    觸發條件：以「第一」開頭、>=2 項；排除「第一次/第二次」這種時間詞。
    預設關閉（_FORMAT_LISTS_ENABLED），需使用者在設定頁開啟才生效。"""
    if not _FORMAT_LISTS_ENABLED:
        return text
    if not text:
        return text
    import re
    markers = []
    for m in re.finditer(r'第([一二三四五六七八九十兩两])', text):
        after = text[m.end():m.end() + 1]
        if after in '次名件':  # 第一次=次數、第一名=名次、第一件=計數，都不是列點
            continue
        markers.append((m, m.group(1)))
    if len(markers) < 2 or markers[0][1] != '一':
        return text

    intro = text[:markers[0][0].start()].strip().rstrip('，,、：:；; 。　')
    items = []
    for i, (m, _ord) in enumerate(markers):
        start = m.end()
        end = markers[i + 1][0].start() if i + 1 < len(markers) else len(text)
        seg = text[start:end]
        # 去掉項目開頭的「量詞(+名詞)」與連接詞：第一「件事情，」/「個是」/「點，」/「，」…
        seg = re.sub(
            r'^(?:[個个件位種种項项條条張张份步點点] ?)?'
            r'(?:事情|事兒|事儿|事|東西|东西|原因|問題|问题|地方|方面|步驟|步骤)?'
            r'(?:是|為|为|要|就是)?[，,、：:。　\s]*',
            '', seg)
        seg = seg.strip().rstrip('。，,、；;　 ')
        if seg:
            items.append(seg)
    if len(items) < 2:
        return text

    body = '\n'.join(f'{i + 1}. {it}' for i, it in enumerate(items))
    return (intro + '：\n' + body) if intro else body


# 講英文時的 uh/um/ah 常被雙語模型聽成這些中文語氣字 — 英文為主的行裡視為 filler
_EN_FILLER_CJK = set('啊嗯呃哦喔欸唉誒呀嘛')


def smart_join(parts):
    """拼接多段辨識結果：兩段交界若都是英數字元，補一個空格
    （中文直接相連；英文不補會黏成 youtranscribe 這種字）。"""
    out = ''
    for p in parts:
        if not p:
            continue
        if out and out[-1].isascii() and out[-1].isalnum() \
                and p[0].isascii() and p[0].isalnum():
            out += ' '
        out += p
    return out


def _is_english_dominant(line):
    """判斷一行是否「英文為主」：沒有中日韓字元，或僅夾雜少量語氣 filler
    （講英文時的 uh/ah 被聽成 啊/嗯）。真正的中英混雜句回傳 False。"""
    cjk = [ch for ch in line if _is_cjk(ch)]
    ascii_letters = sum(1 for ch in line if ch.isascii() and ch.isalpha())
    if not cjk:
        return ascii_letters > 0
    return (
        ascii_letters >= 12
        and len(cjk) <= 1 + ascii_letters // 15
        and all(ch in _EN_FILLER_CJK for ch in cjk)
    )


def localize_english_punct(text):
    """英文為主的行「去中文腔」：標點模型對英文也會輸出全形標點
    （hello，how are you？），轉成英文慣例：半形標點 + 標點後空格 +
    句首大寫 + 獨立 i → I；夾雜的中文語氣 filler（啊/嗯）一併清除。
    真正的中英混雜行保留中文標點（中文句子夾英文，全形才對）。"""
    if not text:
        return text
    out_lines = []
    for line in text.split('\n'):
        if not line or not _is_english_dominant(line):
            out_lines.append(line)
            continue
        l = re.sub('[' + ''.join(_EN_FILLER_CJK) + ']+', ' ', line)  # filler → 空格
        for a, b in [('，', ', '), ('。', '. '), ('？', '? '), ('！', '! '),
                     ('：', ': '), ('；', '; '), ('、', ', ')]:
            l = l.replace(a, b)
        l = re.sub(r'\s+([,.?!:;])', r'\1', l)   # 標點前不留空格
        l = re.sub(r'\s{2,}', ' ', l).strip()     # 收斂多餘空格
        l = re.sub(r'(^|[.?!]\s+)([a-z])',
                   lambda m: m.group(1) + m.group(2).upper(), l)  # 句首大寫
        l = re.sub(r'\bi\b', 'I', l)               # i / i'm → I / I'm
        out_lines.append(l)
    return '\n'.join(out_lines)


# 台灣發音同音字修正（issue #21）：Paraformer 是大陸語料模型，台灣音「ㄌㄜˋㄙㄜˋ」
# 對不上「垃圾」(lā jī) 的發音，會被聽成同音的「樂色／勒色」。賬→帳那種字級
# translate 救不了詞級錯字，這裡做詞級替換；用負向環視避開「音樂色彩、可樂色素、
# 勾勒色彩」等正常詞（樂/勒 前面若是這些字，代表它屬於前一個詞，不是 lèsè）。
_TW_SOUND_FIX = [
    (re.compile(r"(?<![音娛娱快可歡欢享玩行作康安喜逸苦])[樂乐]色"), "垃圾"),
    (re.compile(r"(?<!勾)勒色"), "垃圾"),
]


def fix_tw_pronunciation(text):
    if not text:
        return text
    for pat, rep in _TW_SOUND_FIX:
        text = pat.sub(rep, text)
    return text


# 阿拉伯數字還原（ITN）：把「連續 3 個以上的中文數字」還原成阿拉伯數字
# （如 一二三→123、二〇二四→2024，通常是逐字唸的號碼 / 年份）。
# 刻意只碰「純數字連續串（≥3）」：避開含十百千的數詞（二十三、一百）、
# 詞中單字（一月、星期一、第一）、與「三四 / 五六」這類「幾個」的口語，避免誤傷。
_CN_DIGIT = {"零": "0", "〇": "0", "一": "1", "二": "2", "三": "3", "四": "4",
             "五": "5", "六": "6", "七": "7", "八": "8", "九": "9"}
_CN_DIGIT_RUN = re.compile("[" + "".join(_CN_DIGIT.keys()) + "]{3,}")


def arabic_numerals(text):
    if not text:
        return text
    return _CN_DIGIT_RUN.sub(lambda m: "".join(_CN_DIGIT[c] for c in m.group(0)), text)


def clean_transcript(text, extra_valid_redup=None):
    """辨識前清理（標點之前）：全形→半形 + 合併英文 + 去口吃 + 語助詞正規化 + 數字還原"""
    if not text:
        return text
    text = normalize_ascii_width(text)
    text = merge_spaced_letters(text)
    text = collapse_repeats(text, extra_valid_redup=extra_valid_redup)
    text = collapse_phrase_repeats(text)
    text = normalize_interjections(text)
    text = fix_tw_pronunciation(text)
    text = arabic_numerals(text)
    return text


# =========================================================================
# 離線／串流共用熱詞後處理（支援台灣國語模糊音、多音字、強度分級與別名替換）
# - 別名語法：正字=錯字1,錯字2（或全形 ＝ / 、 / ，），於任何強度皆優先精準替換
# - 多音字與台灣異音：使用 pypinyin heteronym=True + 台灣常見姓氏／人名補音
# - 台灣模糊音：平捲舌（zh/ch/sh↔z/c/s）與前後鼻音（en↔eng、in↔ing、an↔ang）
# - 強度分級（對應 UI「熱詞強度」拉桿 1.0～3.0）：
#   * 溫和 (<1.8)：2 字中文採台灣模糊音＋同聲調（例如 預緊→預警，且太急不誤改台積）；≥3 字台灣模糊音不限聲調
#   * 標準 (1.8～2.4)：2 字放寬聲調；≥3 字額外容忍 1 字核心近音（ü↔i、n↔l、f↔h、r↔l、huang↔wang 等）
#   * 強烈 (>=2.5)：2 字開放「1 字模糊音＋1 字同聲調高近音對」（如 ü↔i、博安→柏翰）；
#                   ≥3 字開放更廣近音容錯（如 林心儀→林欣穎、陳博安→陳柏翰）
# - 英文／中英夾雜熱詞：不分大小寫、容忍 ASR 拆空白（如 fast api → FastAPI）
# =========================================================================

try:
    from pypinyin import lazy_pinyin as _lazy_pinyin, Style as _PinyinStyle
except Exception as _pyp_err:
    _lazy_pinyin = None
    _PinyinStyle = None
    logger_init.warning(f"pypinyin 不可用，離線中文熱詞拼音比對將停用: {_pyp_err}")

_CJK_RUN_RE = re.compile(r"[\u4e00-\u9fff]+")
_CJK_SPACED_RE = re.compile(r"(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])")
_ASCII_TOKEN_RE = re.compile(r"[A-Z]+(?=[A-Z][a-z]|[^A-Za-z]|$)|[A-Z]?[a-z]+|\d+|[^\sA-Za-z0-9]+")
_ALIAS_ITEM_RE = re.compile(r"[,，、;；]+")
_HOTWORD_INDEX_CACHE = {"key": None, "value": None}
_CHAR_SYLLABLE_CACHE = {}

_PINYIN_INITIALS = (
    "zh", "ch", "sh",
    "b", "p", "m", "f", "d", "t", "n", "l",
    "g", "k", "h", "j", "q", "x", "r", "z", "c", "s", "y", "w",
)

# 台灣常見姓氏／人名／現代常用破音字與兩岸異音補充（避免 pypinyin heteronym 帶入康熙冷僻古音如「台→si4」「移→yi4」）
_TW_EXTRA_PINYIN = {
    "柏": ("bo2", "bai3"),
    "曾": ("zeng1", "ceng2"),
    "沈": ("shen3", "chen2"),
    "單": ("shan4", "dan1"), "单": ("shan4", "dan1"),
    "解": ("xie4", "jie3"),
    "查": ("zha1", "cha2"),
    "區": ("ou1", "qu1"), "区": ("ou1", "qu1"),
    "仇": ("qiu2", "chou2"),
    "任": ("ren2", "ren4"),
    "樂": ("le4", "yue4"), "乐": ("le4", "yue4"),
    "和": ("he2", "han4"),
    "茜": ("qian4", "xi1"),
    "微": ("wei2", "wei1"),
    "期": ("qi2", "qi1"),
    "企": ("qi4", "qi3"),
    "亞": ("ya3", "ya4"), "亚": ("ya3", "ya4"),
    "究": ("jiu4", "jiu1"),
    "寂": ("ji2", "ji4"),
    "夕": ("xi4", "xi1"),
    "液": ("ye4", "yi4"),
    "暫": ("zhan4", "zan4"), "暂": ("zhan4", "zan4"),
    "淳": ("chun2", "zhun1"),
    "雋": ("jun4", "juan4"), "隽": ("jun4", "juan4"),
    "華": ("hua2", "hua4"), "华": ("hua2", "hua4"),
    "紀": ("ji4", "ji3"), "纪": ("ji4", "ji3"),
    "朴": ("piao2", "pu3"),
    "長": ("chang2", "zhang3"), "长": ("chang2", "zhang3"),
    "重": ("chong2", "zhong4"),
    "行": ("xing2", "hang2"),
    "朝": ("chao2", "zhao1"),
    "盛": ("sheng4", "cheng2"),
    "都": ("du1", "dou1"),
    "曲": ("qu1", "qu3"),
    "殷": ("yin1", "yan1"),
    "蓋": ("ge3", "gai4"), "盖": ("ge3", "gai4"),
    "繆": ("miao4", "mou2"), "缪": ("miao4", "mou2"),
    "燕": ("yan1", "yan4"),
}

_FUZZY_INITIAL_MAP = {"zh": "z", "ch": "c", "sh": "s"}
# 僅合併純前後鼻音尾（en/in/an ↔ eng/ing/ang）；不動 iang/uang，避免把「江/建」「黃/煥」混成一團
_FUZZY_FINAL_MAP = {"eng": "en", "ing": "in", "ang": "an"}

_CORE_NEAR_FINALS_UMLAUT = frozenset({
    frozenset(("u", "i")),
    frozenset(("v", "i")),
    frozenset(("un", "in")),
    frozenset(("uan", "ian")),
    frozenset(("ue", "ie")),
})
_UMLAUT_INITIALS = frozenset(("y", "j", "q", "x", "l", "n"))
_CORE_NEAR_INITIAL_PAIRS = frozenset({
    frozenset(("n", "l")),
    frozenset(("f", "h")),
    frozenset(("r", "l")),
})
_CORE_NEAR_WHOLE_PAIRS = frozenset({
    frozenset(("huang", "wan")),
    frozenset(("huan", "wan")),
    frozenset(("hui", "wei")),
})
_WIDE_NEAR_FINAL_PAIRS = frozenset({
    frozenset(("in", "i")),
    frozenset(("un", "en")),
    frozenset(("uan", "an")),
    frozenset(("ian", "in")),
    frozenset(("uo", "o")),
    frozenset(("ou", "o")),
    frozenset(("ei", "i")),
    frozenset(("ai", "an")),
    frozenset(("ao", "ou")),
})
_WIDE_NEAR_INITIAL_PAIRS = frozenset({
    frozenset(("b", "p")),
    frozenset(("d", "t")),
    frozenset(("g", "k")),
    frozenset(("j", "q")),
    frozenset(("z", "c")),
    frozenset(("x", "s")),
    frozenset(("j", "z")),
    frozenset(("q", "c")),
})


def _normalize_hotword(word):
    w = (word or "").strip()
    if not w:
        return ""
    # 相容舊版 Zipformer 格式（如「声 声 慢」或「台 積 電」）：收掉中文字之間的空白
    w = _CJK_SPACED_RE.sub("", w)
    return w


def parse_hotword_entry(raw):
    """解析單行熱詞：支援一般詞（「柏翰」）與別名語法（「柏翰=博涵,博安」）。
    回傳 (target_word, [alias1, alias2, ...])。
    """
    s = (raw or "").strip()
    if not s:
        return "", []
    parts = re.split(r"[=＝]", s, maxsplit=1)
    target = _normalize_hotword(parts[0])
    aliases = []
    if len(parts) == 2 and parts[1].strip():
        for item in _ALIAS_ITEM_RE.split(parts[1]):
            a = _normalize_hotword(item)
            if a and a != target:
                aliases.append(a)
    return target, aliases


def extract_hotword_redups(words):
    """從使用者熱詞中抽出疊字（如 王珊珊 → 珊珊），避免 clean_transcript 的去口吃把疊字人名砍成兩字。"""
    redups = set()
    if not words:
        return redups
    for raw in words:
        target, aliases = parse_hotword_entry(raw)
        for item in [target, *aliases]:
            for i in range(len(item) - 1):
                if item[i] == item[i + 1] and _is_cjk(item[i]):
                    redups.add(item[i] * 2)
    return redups


def format_hotword_for_streaming(raw):
    """把使用者熱詞轉為串流 Zipformer 吃得下的「簡體＋中文逐字空白」格式（去掉別名段）。"""
    target, _ = parse_hotword_entry(raw)
    if not target:
        return ""
    simp = to_simplified(target)
    # 若含中文，在中文字之間補空白（英數片段保持相連，避免拆壞英文單字）
    tokens = re.findall(r"[\u4e00-\u9fff]|[^\u4e00-\u9fff\s]+", simp)
    return " ".join(tokens)


def _parse_syllable(raw_syl):
    """將帶聲調拼音（如 qing2 / yu4 / lv3）正規化為 (fuzzy_init, fuzzy_final, tone, fuzzy_whole)。"""
    s = (raw_syl or "").strip().lower().replace("u:", "v").replace("ü", "v")
    if not s:
        return None
    if s[-1] in "12345":
        tone = int(s[-1])
        base = s[:-1]
    else:
        tone = 5
        base = s
    if not base:
        return None
    init = ""
    for cand in _PINYIN_INITIALS:
        if base.startswith(cand):
            init = cand
            break
    final = base[len(init):]
    fi = _FUZZY_INITIAL_MAP.get(init, init)
    ff = _FUZZY_FINAL_MAP.get(final, final)
    return (fi, ff, tone, fi + ff)


def _char_syllables(ch, primary_raw=None):
    """取得單一中文字的現代常用讀音集合（主讀音 + 台灣補音，排除冷僻古音）。"""
    cache_key = (ch, primary_raw)
    cached = _CHAR_SYLLABLE_CACHE.get(cache_key)
    if cached is not None:
        return cached
    raw_list = []
    if primary_raw:
        raw_list.append(primary_raw)
    elif _lazy_pinyin is not None and _PinyinStyle is not None:
        res = _lazy_pinyin(
            ch,
            style=_PinyinStyle.TONE3,
            neutral_tone_with_five=True,
        )
        if res:
            raw_list.append(res[0])
    extra = _TW_EXTRA_PINYIN.get(ch)
    if extra:
        raw_list.extend(extra)
    parsed = []
    seen = set()
    for r in raw_list:
        p = _parse_syllable(r)
        if p and p not in seen:
            seen.add(p)
            parsed.append(p)
    result = tuple(parsed)
    _CHAR_SYLLABLE_CACHE[cache_key] = result
    return result


def _text_char_syllables(s):
    """以詞組上下文取每字主讀音（lazy_pinyin），再疊加台灣補音，兼顧上下文精準度與多音字。"""
    if _lazy_pinyin is None or _PinyinStyle is None:
        return tuple(() for _ in s)
    py = _lazy_pinyin(s, style=_PinyinStyle.TONE3, neutral_tone_with_five=True)
    if len(py) == len(s):
        return tuple(_char_syllables(ch, primary_raw=py[idx]) for idx, ch in enumerate(s))
    return tuple(_char_syllables(ch) for ch in s)


def _is_core_near(s1, s2):
    """台灣國語高混淆近音對（不含已完全相同的模糊音）：
    - ü ↔ i 族（yu↔yi、ju↔ji、qu↔qi、xu↔xi、jun↔jin 君/靜、xun↔xin 勳/欣、xuan↔xian 軒/賢）
    - n↔l、f↔h、r↔l（同韻母）
    - h↔w / h↔空（huang↔wang 黃/王、huan↔wan、hui↔wei、han↔an 翰/安）
    """
    fi1, ff1, _, w1 = s1
    fi2, ff2, _, w2 = s2
    if fi1 == fi2 and fi1 in _UMLAUT_INITIALS and frozenset((ff1, ff2)) in _CORE_NEAR_FINALS_UMLAUT:
        return True
    if ff1 == ff2 and frozenset((fi1, fi2)) in _CORE_NEAR_INITIAL_PAIRS:
        return True
    if ff1 == ff2 and ((fi1 == "h" and fi2 == "") or (fi2 == "h" and fi1 == "")):
        return True
    if frozenset((w1, w2)) in _CORE_NEAR_WHOLE_PAIRS:
        return True
    return False


def _is_wide_near(s1, s2):
    """較寬近音對（僅限 ≥3 字熱詞且強烈模式，並要求其餘字已模糊音命中）：
    包含 yin↔yi（穎/儀）、相近鼻音尾、清濁/發音部位相近聲母。
    """
    if _is_core_near(s1, s2):
        return True
    fi1, ff1, _, _ = s1
    fi2, ff2, _, _ = s2
    if fi1 == fi2 and frozenset((ff1, ff2)) in _WIDE_NEAR_FINAL_PAIRS:
        return True
    if ff1 == ff2 and frozenset((fi1, fi2)) in _WIDE_NEAR_INITIAL_PAIRS:
        return True
    return False


def _char_pair_relation(cand_syls, hw_syls):
    """比較兩個中文字的讀音集合，回傳最精準的匹配等級：
    0 = 台灣模糊音 + 同聲調（最準）
    1 = 台灣模糊音（異聲調）
    2 = 核心近音對 + 同聲調（如 yi4 ↔ yu4）
    3 = 核心近音對（異聲調）
    4 = 較寬近音對（不限聲調）
    None = 不相近
    """
    best = None
    for a in cand_syls:
        for b in hw_syls:
            if a[0] == b[0] and a[1] == b[1]:
                if a[2] == b[2]:
                    return 0
                if best is None or 1 < best:
                    best = 1
            elif _is_core_near(a, b):
                rel = 2 if a[2] == b[2] else 3
                if best is None or rel < best:
                    best = rel
            elif _is_wide_near(a, b):
                if best is None or 4 < best:
                    best = 4
    return best


def _match_cjk_hotword(cand_char_syls, hw_char_syls, score):
    """根據強度分級（score: 1.0~3.0）判斷候選中文片段是否命中熱詞。
    回傳 match_rank（數字越小越精準），不命中回傳 None。
    """
    L = len(hw_char_syls)
    rels = []
    for k in range(L):
        rel = _char_pair_relation(cand_char_syls[k], hw_char_syls[k])
        if rel is None:
            return None
        rels.append(rel)

    if L == 2:
        # 2 字皆模糊音命中
        if rels[0] <= 1 and rels[1] <= 1:
            if rels[0] == 0 and rels[1] == 0:
                return 0  # 全同聲調模糊音：三檔皆中（例如 預緊 → 預警）
            if score >= 1.8:
                return 1  # 異聲調模糊音：標準／強烈皆中（例如 關羽 → 冠宇）
            return None   # 溫和模式防誤傷（太急不誤改台積）
        # 強烈模式 (>=2.5)：1 字模糊音命中 + 1 字同聲調核心近音對（例如 yi4 jing3 → yu4 jing3）
        if score >= 2.5:
            fuzzy_cnt = sum(1 for r in rels if r <= 1)
            core_same_tone_cnt = sum(1 for r in rels if r == 2)
            if fuzzy_cnt == 1 and core_same_tone_cnt == 1:
                return 2
        return None

    # L >= 3
    fuzzy_cnt = sum(1 for r in rels if r <= 1)
    if fuzzy_cnt == L:
        return 0 if all(r == 0 for r in rels) else 1
    # 允許最多 1 個字為近音偏差（其餘 L-1 ≥ 2 字必須台灣模糊音命中）
    if fuzzy_cnt == L - 1:
        other = max(rels)
        if score >= 1.8 and other <= 3:
            return 2  # 標準／強烈：核心近音 1 字（王怡君 → 黃怡君、林依靜 → 林怡君）
        if score >= 2.5 and other <= 4:
            return 3  # 強烈：較寬近音 1 字（林心儀 → 林欣穎、陳博安 → 陳柏翰）
    return None


def _build_ascii_hotword_regex(word):
    """將英文/符號熱詞轉為不分大小寫且容忍拆空白的 regex 片段。"""
    parts = re.split(r"\s+", word.strip())
    seg_patterns = []
    for part in parts:
        tokens = _ASCII_TOKEN_RE.findall(part)
        if not tokens:
            continue
        piece = ""
        for idx, tok in enumerate(tokens):
            if idx == 0:
                piece = re.escape(tok)
                continue
            prev = tokens[idx - 1]
            # 像 Next.js / Node.js：模型常把點唸成空白（"next js"），同時匹配 next.js 與 next js
            if tok == "." and idx + 1 < len(tokens):
                piece += r"(?:\s*\.\s*|\s+)"
            elif prev == ".":
                piece += re.escape(tok)
            else:
                piece += r"\s*" + re.escape(tok)
        seg_patterns.append(piece)
    if not seg_patterns:
        return None
    inner = r"\s*".join(seg_patterns)
    return rf"(?<![A-Za-z0-9]){inner}(?![A-Za-z0-9])"


def _build_mixed_hotword_regex(word):
    """中英夾雜熱詞（如 GPT模型、3D列印）：英文段不分大小寫、容忍中英交界空白。"""
    chunks = re.findall(r"[\u4e00-\u9fff]+|[^\u4e00-\u9fff\s]+", word)
    if not chunks:
        return None
    segs = []
    for ch in chunks:
        if all(_is_cjk(c) for c in ch):
            segs.append(re.escape(ch))
        else:
            tokens = _ASCII_TOKEN_RE.findall(ch)
            segs.append(r"\s*".join(re.escape(t) for t in tokens) if tokens else re.escape(ch))
    inner = r"\s*".join(segs)
    prefix = r"(?<![A-Za-z0-9])" if (word[0].isascii() and word[0].isalnum()) else ""
    suffix = r"(?![A-Za-z0-9])" if (word[-1].isascii() and word[-1].isalnum()) else ""
    return f"{prefix}{inner}{suffix}"


def _compile_hotword_index(words):
    key = tuple(words)
    if _HOTWORD_INDEX_CACHE["key"] == key and _HOTWORD_INDEX_CACHE["value"] is not None:
        return _HOTWORD_INDEX_CACHE["value"]

    # 先解析別名語法（正字=錯字1,錯字2），同時把正字本身納入自動拼音/英文比對
    alias_pairs = []  # [(alias, target)]
    seen_alias = set()
    normalized = []
    seen = set()
    for raw in words:
        w, aliases = parse_hotword_entry(raw)
        if not w:
            continue
        for a in aliases:
            if a not in seen_alias:
                seen_alias.add(a)
                alias_pairs.append((a, w))
        if w not in seen:
            seen.add(w)
            normalized.append(w)

    # 最長詞優先，避免短詞先切斷長詞
    normalized.sort(key=len, reverse=True)
    alias_pairs.sort(key=lambda kv: len(kv[0]), reverse=True)

    alias_regex = None
    alias_map = {}
    if alias_pairs:
        branches = []
        for idx, (alias, target) in enumerate(alias_pairs):
            gname = f"AL{idx}"
            if alias.isascii():
                pat = _build_ascii_hotword_regex(alias) or re.escape(alias)
            else:
                pat = re.escape(alias)
            branches.append(f"(?P<{gname}>{pat})")
            alias_map[gname] = target
        alias_regex = re.compile("|".join(branches), re.IGNORECASE)

    zh_by_len = {}  # length -> [(hotword, tuple_of_char_syllables)]
    regex_rules = []  # [(compiled_pattern, replacement)]

    for w in normalized:
        has_cjk = any(_is_cjk(ch) for ch in w)
        all_cjk = has_cjk and all(_is_cjk(ch) for ch in w)
        if all_cjk:
            n = len(w)
            if n >= 2 and _lazy_pinyin is not None:
                char_syls = _text_char_syllables(w)
                if all(char_syls):
                    zh_by_len.setdefault(n, []).append((w, char_syls))
        elif has_cjk:
            pat = _build_mixed_hotword_regex(w)
            if pat:
                regex_rules.append((re.compile(pat, re.IGNORECASE), w))
        else:
            pat = _build_ascii_hotword_regex(w)
            if pat:
                regex_rules.append((re.compile(pat, re.IGNORECASE), w))

    # 把英文／混雜規則合併成單一最長優先正則，防止短規則二次改寫長規則結果
    combined_regex = None
    group_map = {}
    if regex_rules:
        branches = []
        for idx, (pat, rep) in enumerate(regex_rules):
            gname = f"HW{idx}"
            branches.append(f"(?P<{gname}>{pat.pattern})")
            group_map[gname] = rep
        combined_regex = re.compile("|".join(branches), re.IGNORECASE)

    index = {
        "alias_regex": alias_regex,
        "alias_map": alias_map,
        "zh_by_len": zh_by_len,
        "zh_lengths": sorted(zh_by_len.keys(), reverse=True),
        "combined_regex": combined_regex,
        "group_map": group_map,
    }
    _HOTWORD_INDEX_CACHE["key"] = key
    _HOTWORD_INDEX_CACHE["value"] = index
    return index


def apply_offline_hotwords(text, words, score=2.0):
    """離線／串流熱詞後處理：僅套用使用者自訂熱詞清單，並依 score (1.0~3.0) 決定容錯強度。"""
    if not text or not words:
        return text
    try:
        eff_score = max(1.0, min(3.0, float(score)))
    except (TypeError, ValueError):
        eff_score = 2.0

    index = _compile_hotword_index(words)

    # 0) 顯式別名替換（正字=錯字1,錯字2）：最長優先、任何強度皆立即生效
    alias_regex = index["alias_regex"]
    if alias_regex is not None:
        alias_map = index["alias_map"]
        text = alias_regex.sub(lambda m: alias_map[m.lastgroup], text)

    # 1) 英文 / 中英夾雜熱詞（單次最長優先掃描，不重疊覆寫）
    combined_regex = index["combined_regex"]
    if combined_regex is not None:
        group_map = index["group_map"]
        text = combined_regex.sub(lambda m: group_map[m.lastgroup], text)

    # 2) 純中文熱詞（按連續中文段落做最長優先滑動視窗比對，含多音字、台灣模糊音與強度容錯）
    zh_lengths = index["zh_lengths"]
    if zh_lengths and _lazy_pinyin is not None:
        zh_by_len = index["zh_by_len"]
        min_len = zh_lengths[-1]

        def _replace_cjk_run(match):
            run = match.group(0)
            m_len = len(run)
            if m_len < min_len:
                return run
            run_syls = _text_char_syllables(run)
            out = []
            i = 0
            while i < m_len:
                best_hw = None
                best_len = 0
                best_rank = None
                for L in zh_lengths:
                    if i + L > m_len:
                        continue
                    seg_str = run[i:i + L]
                    seg_syls = run_syls[i:i + L]
                    # 若原文已經完全等於熱詞，直接鎖定保留並跳過，防止短熱詞切壞長熱詞
                    exact_hit = None
                    for hw, _ in zh_by_len[L]:
                        if seg_str == hw:
                            exact_hit = hw
                            break
                    if exact_hit is not None:
                        best_hw = exact_hit
                        best_len = L
                        best_rank = -1
                        break

                    if not all(seg_syls):
                        continue
                    for hw, hw_syls in zh_by_len[L]:
                        rank = _match_cjk_hotword(seg_syls, hw_syls, eff_score)
                        if rank is not None and (best_rank is None or rank < best_rank):
                            best_hw = hw
                            best_len = L
                            best_rank = rank
                    if best_hw is not None:
                        break
                if best_hw is not None:
                    out.append(best_hw)
                    i += best_len
                else:
                    out.append(run[i])
                    i += 1
            return "".join(out)

        text = _CJK_RUN_RE.sub(_replace_cjk_run, text)

    return text


# 常見純大寫英文縮寫白名單（避免被誤轉小寫；使用者個人詞庫會在之後覆寫保留精確大小寫）
_KEEP_UPPER_ACRONYMS = frozenset({
    "AI", "API", "CPU", "GPU", "NPU", "UI", "UX", "OS", "PC", "OK",
    "ID", "IP", "URL", "USB", "PDF", "SRT", "TXT", "WAV", "MP3", "MP4",
    "ARM", "ARM64", "X64", "X86", "SQL", "CLI", "SDK", "MCP", "LLM",
    "ASR", "TTS", "VAD", "HDMI", "FPS", "GB", "MB", "KB", "TB", "TW",
    "US", "UK", "VIP", "PR", "CI", "CD", "JSON", "HTML", "CSS", "HTTP",
    "HTTPS", "SSH", "VPN", "DNS", "WASAPI", "NVIDIA", "AMD", "OMG",
    "LOL", "CEO", "CTO", "PM", "KPI", "OKR", "FAQ", "PPT", "SOP",
    "IT", "HR", "QA", "RD", "BGM", "NPC", "DLC", "RPG", "OBS", "RAM",
    "SSD", "HDD", "WIFI", "BIOS", "HDMI", "RGB", "LED", "LCD", "OLED",
    "USB", "LTE", "GPS", "NFC", "QR", "DIY", "FYI", "ASAP", "TBD",
})

_UPPER_WORD_RE = re.compile(r"\b([A-Z]{2,}(?:'[A-Z]+)?|[A-Z](?:'[A-Z]+))\b")
_SENTENCE_START_RE = re.compile(r"(?:^|[.!?。！？\n]\s*)([a-z])")
_FILLER_STRIP_RE = re.compile(r"[\s。！？，、.,!?~…·\-_\"'「」『』（）()]+")
_SINGLE_FILLER_WORDS = frozenset({
    "嗯", "恩", "啊", "哦", "喔", "呃", "额", "哼", "嘛", "欸", "诶", "唉", "哎",
    "哈", "呵", "唔", "呜", "嗚",
    "uh", "um", "mm", "hmm", "ah", "oh", "er", "eh", "huh", "mhm",
})


def normalize_english_case(text):
    """修正串流 Zipformer / BPE 英文詞彙輸出全大寫的問題（例如 HELLO WORLD -> Hello world）。
    - 僅處理「全大寫」英文詞，已含大小寫混排的詞（如 FastAPI、GitHub、iPhone）原樣保留。
    - 保留常見縮寫（AI、API、CPU、OMG、SRT 等）與第一人稱 I / I'm / I've / I'll / I'd。
    - 句首英文字自動首字大寫；後續若套用個人詞庫會以使用者設定的大小寫覆寫。
    """
    if not text:
        return text
    if not any("A" <= ch <= "Z" for ch in text):
        return text

    def _fix_word(m):
        w = m.group(1)
        # 處理帶縮寫撇號：I'M -> I'm, DON'T -> don't
        if "'" in w:
            base, suffix = w.split("'", 1)
            if base == "I":
                return "I'" + suffix.lower()
            return base.lower() + "'" + suffix.lower()
        if w in _KEEP_UPPER_ACRONYMS:
            return w
        return w.lower()

    out = _UPPER_WORD_RE.sub(_fix_word, text)
    # 英文第一人稱單獨大寫 I 保留（避免小寫 i）
    out = re.sub(r"(?<![A-Za-z])i(?![A-Za-z])", "I", out)
    # 句首小寫英文字母自動轉大寫
    out = _SENTENCE_START_RE.sub(lambda m: m.group(0)[:-1] + m.group(1).upper(), out)
    return out


def is_filler_hallucination(text):
    """判斷辨識結果是否為靜音／環境底噪誘發的單字語氣詞幻聽（如「嗯」「啊」「哦」）。"""
    if not text:
        return True
    core = _FILLER_STRIP_RE.sub("", text).lower()
    if not core:
        return True
    if core in _SINGLE_FILLER_WORDS:
        return True
    # 重複單字語氣詞（如「嗯嗯」「啊啊」）
    if len(core) <= 3 and len(set(core)) == 1 and core[0] in _SINGLE_FILLER_WORDS:
        return True
    return False




