// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
import type { Caption } from "@visualhyper/core";

function timestamp(value: string): number {
  const match = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})$/.exec(value.trim());
  if (!match) throw new Error(`无效字幕时间码：${value}`);
  return ((Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])) * 1000) + Number(match[4]);
}

export function parseSrt(input: string, sceneId: string): Caption[] {
  if (input.length > 5_000_000) throw new Error("SRT 文件不能超过 5 MB");
  const blocks = input.replace(/^\uFEFF/, "").replace(/\r/g, "").trim().split(/\n{2,}/);
  const captions: Caption[] = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((line) => line.trim());
    const timingIndex = lines.findIndex((line) => line.includes("-->"));
    if (timingIndex < 0) continue;
    const [startRaw, endRaw] = lines[timingIndex]!.split("-->").map((part) => part.trim().split(/\s+/)[0]!);
    const startMs = timestamp(startRaw!); const endMs = timestamp(endRaw!);
    if (endMs <= startMs) throw new Error(`字幕结束时间必须晚于开始时间：${lines[timingIndex]}`);
    const text = lines.slice(timingIndex + 1).join("\n").replace(/<[^>]+>/g, "").trim();
    if (!text) continue;
    captions.push({ id: `srt-${String(captions.length + 1).padStart(4, "0")}-${startMs}`, sceneId, startMs, endMs, text });
    if (captions.length > 10_000) throw new Error("单个 SRT 最多导入 10000 条字幕");
  }
  if (!captions.length) throw new Error("没有识别到有效的 SRT 字幕");
  return captions;
}
