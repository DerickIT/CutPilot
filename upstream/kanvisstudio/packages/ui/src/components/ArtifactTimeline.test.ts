// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT

/**
 * 时间线纯函数单测（spec 里程碑 4 任务 7）。
 *
 * 覆盖：parseTimecodeInput（4 种格式）/ collectSnapPoints（吸附点收集）/
 * findNearestSnap（最近邻吸附 + 阈值）/ canSplitLayerAtFrame / canSplitCaptionAtMs /
 * captionStartFrame / clipPreviewFrame / timelineSeekFrame / audioWaveformBg（确定性缓存）。
 * 这些函数无副作用、无 React 依赖，是拖拽与吸附逻辑的核心，单测可防回归。
 */
import { describe, expect, it } from "vitest";

import {
  audioWaveformBg,
  canSplitCaptionAtMs,
  canSplitLayerAtFrame,
  captionStartFrame,
  clipPreviewFrame,
  collectSnapPoints,
  findNearestSnap,
  packTimelineLanes,
  parseTimecodeInput,
  timelineSeekFrame,
} from "./ArtifactTimeline";

const fps = 30;

describe("packTimelineLanes", () => {
  it("将不重叠片段收进同一车道，重叠片段另开车道", () => {
    const lanes = packTimelineLanes([
      { id: "late", startFrame: 40, durationFrames: 10 },
      { id: "base", startFrame: 0, durationFrames: 30 },
      { id: "overlap", startFrame: 20, durationFrames: 30 },
      { id: "after", startFrame: 55, durationFrames: 10 },
    ]);

    expect(lanes.map((lane) => lane.map((item) => item.id))).toEqual([
      ["base", "late", "after"],
      ["overlap"],
    ]);
  });

  it("首尾相接不视为重叠", () => {
    const lanes = packTimelineLanes([
      { id: "a", startFrame: 0, durationFrames: 30 },
      { id: "b", startFrame: 30, durationFrames: 20 },
    ]);
    expect(lanes).toHaveLength(1);
  });
});

describe("parseTimecodeInput", () => {
  it("纯秒数：30 → 30s → 900 帧", () => {
    expect(parseTimecodeInput("30", fps)).toBe(900);
  });

  it("分:秒：1:30 → 90s → 2700 帧", () => {
    expect(parseTimecodeInput("1:30", fps)).toBe(2700);
  });

  it("帧后缀：120f → 120 帧（按 fps 直译，不换算秒）", () => {
    expect(parseTimecodeInput("120f", fps)).toBe(120);
    expect(parseTimecodeInput("120 frames", fps)).toBe(120);
  });

  it("分:秒:帧（与 m:ss:FF 显示对齐）：1:05:12 → 65s + 12帧", () => {
    // 1*60 + 5 = 65s → 1950 帧；+ 12 帧 = 1962
    expect(parseTimecodeInput("1:05:12", fps)).toBe(1950 + 12);
  });

  it("时:分:秒:帧：00:01:05:10 → 65s + 10帧", () => {
    expect(parseTimecodeInput("00:01:05:10", fps)).toBe(1950 + 10);
  });

  it("非法输入返回 null", () => {
    expect(parseTimecodeInput("", fps)).toBeNull();
    expect(parseTimecodeInput("abc", fps)).toBeNull();
    expect(parseTimecodeInput("1:2:3:4:5", fps)).toBeNull();
    expect(parseTimecodeInput(":30", fps)).toBeNull();
    expect(parseTimecodeInput("-5", fps)).toBeNull();
  });

  it("负数返回 null（数字正则不匹配负号，且最终 seconds<0 兜底也返回 null）", () => {
    expect(parseTimecodeInput("-1", fps)).toBeNull();
    expect(parseTimecodeInput("-5", fps)).toBeNull();
  });

  it("空白容错：前后空格被 trim", () => {
    expect(parseTimecodeInput("  30  ", fps)).toBe(900);
  });
});

describe("collectSnapPoints", () => {
  it("包含 0、当前帧、所有未删除图层的起止帧", () => {
    const layers = [
      { startFrame: 10, durationFrames: 20, deleted: false },
      { startFrame: 100, durationFrames: 50, deleted: false },
    ];
    const points = collectSnapPoints(layers, 60);
    expect(points).toContain(0);
    expect(points).toContain(60);
    expect(points).toContain(10);
    expect(points).toContain(30); // 10+20
    expect(points).toContain(100);
    expect(points).toContain(150); // 100+50
  });

  it("跳过 deleted=true 的图层", () => {
    const layers = [
      { startFrame: 10, durationFrames: 20, deleted: false },
      { startFrame: 100, durationFrames: 50, deleted: true },
    ];
    const points = collectSnapPoints(layers, 0);
    expect(points).toContain(10);
    expect(points).not.toContain(100);
    expect(points).not.toContain(150);
  });

  it("结果升序排序且去重", () => {
    const layers = [
      { startFrame: 30, durationFrames: 0, deleted: false }, // 30 出现两次（起=止）
      { startFrame: 10, durationFrames: 20, deleted: false }, // 10, 30
    ];
    const points = collectSnapPoints(layers, 10);
    // 去重：30 只出现一次
    expect(points.filter((p) => p === 30).length).toBe(1);
    // 升序
    const sorted = [...points].sort((a, b) => a - b);
    expect(points).toEqual(sorted);
  });
});

describe("findNearestSnap", () => {
  const points = [0, 30, 60, 100];

  it("阈值内返回最近点", () => {
    expect(findNearestSnap(31, points, 3)).toBe(30);
    expect(findNearestSnap(58, points, 3)).toBe(60);
  });

  it("恰好等于某点返回自身", () => {
    expect(findNearestSnap(60, points, 3)).toBe(60);
  });

  it("超出阈值返回 null", () => {
    expect(findNearestSnap(45, points, 3)).toBeNull();
    expect(findNearestSnap(200, points, 3)).toBeNull();
  });

  it("等距时取首个最小 delta", () => {
    // 30 与 60 之间 45 等距，阈值 20 内
    const r = findNearestSnap(45, points, 20);
    expect(r === 30 || r === 60).toBe(true);
  });
});

describe("canSplitLayerAtFrame", () => {
  const base = {
    allowedEdits: ["startFrame", "durationFrames"] as Array<"startFrame" | "durationFrames">,
    durationFrames: 100,
    locked: false,
    startFrame: 10,
  };

  it("帧在图层内部且未锁定且允许编辑 → true", () => {
    expect(canSplitLayerAtFrame(base, 50)).toBe(true);
  });

  it("帧等于起点/终点 → false（必须严格内部）", () => {
    expect(canSplitLayerAtFrame(base, 10)).toBe(false);
    expect(canSplitLayerAtFrame(base, 110)).toBe(false); // 10+100
  });

  it("锁定图层 → false", () => {
    expect(canSplitLayerAtFrame({ ...base, locked: true }, 50)).toBe(false);
  });

  it("allowedEdits 缺少 startFrame/durationFrames → false", () => {
    expect(canSplitLayerAtFrame({ ...base, allowedEdits: ["startFrame"] }, 50)).toBe(false);
  });
});

describe("canSplitCaptionAtMs", () => {
  const caption = { startMs: 1000, endMs: 4000 };

  it("中间点可分割", () => {
    expect(canSplitCaptionAtMs(caption, 2000)).toBe(true);
  });

  it("等于起点/终点 → false", () => {
    expect(canSplitCaptionAtMs(caption, 1000)).toBe(false);
    expect(canSplitCaptionAtMs(caption, 4000)).toBe(false);
  });

  it("非整数毫秒 → false", () => {
    expect(canSplitCaptionAtMs(caption, 2000.5)).toBe(false);
  });
});

describe("captionStartFrame", () => {
  it("startMs → 帧（按 fps 换算，下限 0）", () => {
    expect(captionStartFrame({ startMs: 1000 }, 30)).toBe(30);
    expect(captionStartFrame({ startMs: 1500 }, 30)).toBe(45);
    expect(captionStartFrame({ startMs: -100 }, 30)).toBe(0);
  });
});

describe("clipPreviewFrame", () => {
  it("返回起点 + 入场偏移（约 0.5s，不超时长）", () => {
    // durationFrames=100，fps=30 → offset=min(99, round(15))=15 → 10+15=25
    expect(clipPreviewFrame({ startFrame: 10, durationFrames: 100 }, 30)).toBe(25);
  });

  it("极短片段偏移钳到 durationFrames-1", () => {
    // durationFrames=3 → offset=min(2, 15)=2 → 10+2=12
    expect(clipPreviewFrame({ startFrame: 10, durationFrames: 3 }, 30)).toBe(12);
  });

  it("单帧片段偏移为 0", () => {
    expect(clipPreviewFrame({ startFrame: 10, durationFrames: 1 }, 30)).toBe(10);
  });
});

describe("timelineSeekFrame", () => {
  it("ratio 0 → 0 帧", () => {
    expect(timelineSeekFrame(0, 1000)).toBe(0);
  });

  it("ratio 1 → 末帧（durationFrames-1）", () => {
    expect(timelineSeekFrame(1, 1000)).toBe(999);
  });

  it("ratio 钳到 [0,1]", () => {
    expect(timelineSeekFrame(-0.5, 1000)).toBe(0);
    expect(timelineSeekFrame(1.5, 1000)).toBe(999);
  });

  it("中间 ratio 按比例取整", () => {
    expect(timelineSeekFrame(0.5, 1000)).toBe(500);
  });
});

describe("audioWaveformBg", () => {
  it("同一 seed 返回同一 data-URI（确定性 + 缓存）", () => {
    const a = audioWaveformBg("layer-1");
    const b = audioWaveformBg("layer-1");
    expect(a).toBe(b);
    expect(a.startsWith("url(\"data:image/svg+xml,")).toBe(true);
  });

  it("不同 seed 返回不同 URI", () => {
    const a = audioWaveformBg("layer-1");
    const b = audioWaveformBg("layer-2");
    expect(a).not.toBe(b);
  });
});
