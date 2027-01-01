// 即時輔助字幕匯出工具（支援帶時間軸的 .srt 字幕檔與純文字 .txt 逐字稿）

export function formatSrtTimestamp(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);

  const pad2 = (n) => String(n).padStart(2, "0");
  const pad3 = (n) => String(n).padStart(3, "0");
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${pad3(ms)}`;
}

export function buildSrtContent(segments = [], { includeSource = true } = {}) {
  if (!Array.isArray(segments) || segments.length === 0) return "";
  const blocks = [];
  let idx = 1;
  for (const seg of segments) {
    const text = (seg?.text || "").trim();
    if (!text) continue;
    const startSec = Math.max(0, Number(seg.start) || 0);
    const rawEnd = Number(seg.end);
    const endSec = Number.isFinite(rawEnd) && rawEnd > startSec ? rawEnd : startSec + 1.5;
    const prefix = includeSource && seg.source ? `[${seg.source}] ` : "";
    blocks.push(
      `${idx}\n${formatSrtTimestamp(startSec)} --> ${formatSrtTimestamp(endSec)}\n${prefix}${text}`
    );
    idx += 1;
  }
  return blocks.length > 0 ? `${blocks.join("\n\n")}\n` : "";
}

export function buildTxtTranscript(segments = [], { includeTimestamps = true, includeSource = true } = {}) {
  if (!Array.isArray(segments) || segments.length === 0) return "";
  const lines = [];
  for (const seg of segments) {
    const text = (seg?.text || "").trim();
    if (!text) continue;
    const parts = [];
    if (includeTimestamps && Number.isFinite(Number(seg.start))) {
      const totalSec = Math.max(0, Math.floor(Number(seg.start)));
      const mm = String(Math.floor(totalSec / 60)).padStart(2, "0");
      const ss = String(totalSec % 60).padStart(2, "0");
      parts.push(`[${mm}:${ss}]`);
    }
    if (includeSource && seg.source) {
      parts.push(`[${seg.source}]`);
    }
    const prefix = parts.length > 0 ? `${parts.join(" ")} ` : "";
    lines.push(`${prefix}${text}`);
  }
  return lines.length > 0 ? `${lines.join("\n")}\n` : "";
}
