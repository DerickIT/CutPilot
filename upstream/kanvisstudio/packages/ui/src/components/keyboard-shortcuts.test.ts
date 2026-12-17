// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT

/**
 * 键盘快捷键映射单测。
 *
 * 核心回归目标（spec 里程碑 1 G0）：Ctrl+B / Delete 单触发架构。
 * editorShortcutAction 是唯一映射表，返回 null 表示无动作（由调用方决定是否派发）。
 * 本测试固化「一个按键输入 → 至多一个 action」的契约，防止双轨制回退。
 */
import { describe, expect, it } from "vitest";

import { editorShortcutAction, SHORTCUT_LABELS, SHORTCUT_HELP_GROUPS } from "./keyboard-shortcuts";

describe("editorShortcutAction", () => {
  it("Ctrl+B 只映射到 split-at-playhead（G0 单触发回归）", () => {
    expect(editorShortcutAction({ key: "b", ctrlKey: true })).toBe("split-at-playhead");
    expect(editorShortcutAction({ key: "B", metaKey: true })).toBe("split-at-playhead");
  });

  it("Delete / Backspace 映射到 delete-selected；Shift+Delete 映射到 ripple-delete", () => {
    expect(editorShortcutAction({ key: "Delete" })).toBe("delete-selected");
    expect(editorShortcutAction({ key: "Backspace" })).toBe("delete-selected");
    expect(editorShortcutAction({ key: "Delete", shiftKey: true })).toBe("ripple-delete");
  });

  it("Ctrl+A = select-all；Ctrl+Shift+A = deselect-all（Shift+A 必须先于 A 判定，否则被 A 吞掉）", () => {
    expect(editorShortcutAction({ key: "a", ctrlKey: true })).toBe("select-all");
    expect(editorShortcutAction({ key: "A", ctrlKey: true, shiftKey: true })).toBe("deselect-all");
  });

  it("Ctrl+Z = undo；Ctrl+Shift+Z / Ctrl+Y = redo（含中文输入法 Process 兼容）", () => {
    expect(editorShortcutAction({ key: "z", ctrlKey: true })).toBe("undo");
    expect(editorShortcutAction({ key: "z", ctrlKey: true, shiftKey: true })).toBe("redo");
    expect(editorShortcutAction({ key: "y", ctrlKey: true })).toBe("redo");
    expect(editorShortcutAction({ key: "Process", code: "KeyZ", ctrlKey: true })).toBe("undo");
    expect(editorShortcutAction({ key: "Process", code: "KeyZ", ctrlKey: true, shiftKey: true })).toBe("redo");
    expect(editorShortcutAction({ key: "Process", code: "KeyY", ctrlKey: true })).toBe("redo");
  });

  it("单字母键映射：L 倍速 / K 暂停 / H 平移 / S 吸附 / M 静音 / F 全屏 / V 左面板 / C 分割", () => {
    expect(editorShortcutAction({ key: "l" })).toBe("cycle-playback-speed");
    expect(editorShortcutAction({ key: "k" })).toBe("pause-playback");
    expect(editorShortcutAction({ key: "h" })).toBe("toggle-hand-tool");
    expect(editorShortcutAction({ key: "s" })).toBe("toggle-snap");
    expect(editorShortcutAction({ key: "m" })).toBe("toggle-mute");
    expect(editorShortcutAction({ key: "f" })).toBe("toggle-fullscreen");
    expect(editorShortcutAction({ key: "v" })).toBe("toggle-left-panel");
    // C 在剪映也作分割（与 Ctrl+B 等价的单键），spec keyboard-shortcuts.ts 明确映射
    expect(editorShortcutAction({ key: "c" })).toBe("split-at-playhead");
  });

  it("空格 = toggle-playback；方向键逐帧/逐秒/起止", () => {
    expect(editorShortcutAction({ key: " ", code: "Space" })).toBe("toggle-playback");
    expect(editorShortcutAction({ key: "ArrowLeft" })).toBe("seek-prev-frame");
    expect(editorShortcutAction({ key: "ArrowRight" })).toBe("seek-next-frame");
    expect(editorShortcutAction({ key: "ArrowLeft", shiftKey: true })).toBe("seek-prev-second");
    expect(editorShortcutAction({ key: "ArrowRight", shiftKey: true })).toBe("seek-next-second");
    expect(editorShortcutAction({ key: "ArrowUp" })).toBe("seek-to-start");
    expect(editorShortcutAction({ key: "ArrowDown" })).toBe("seek-to-end");
  });

  it("Ctrl+= / Ctrl++ / Ctrl+- / Ctrl+0 缩放", () => {
    expect(editorShortcutAction({ key: "=", ctrlKey: true })).toBe("zoom-in");
    expect(editorShortcutAction({ key: "+", ctrlKey: true })).toBe("zoom-in");
    expect(editorShortcutAction({ key: "-", ctrlKey: true })).toBe("zoom-out");
    expect(editorShortcutAction({ key: "0", ctrlKey: true })).toBe("zoom-fit");
  });

  it("Ctrl+D = duplicate-clip", () => {
    expect(editorShortcutAction({ key: "d", ctrlKey: true })).toBe("duplicate-clip");
  });

  it("OpenFilm 扩展快捷键：Shift+M 标记 / Shift+E 停用 / Ctrl+Shift+C 复制属性 / Ctrl+Shift+V 粘贴属性", () => {
    expect(editorShortcutAction({ key: "M", shiftKey: true })).toBe("toggle-marker");
    expect(editorShortcutAction({ key: "E", shiftKey: true })).toBe("toggle-disable");
    expect(editorShortcutAction({ key: "C", ctrlKey: true, shiftKey: true })).toBe("copy-attributes");
    expect(editorShortcutAction({ key: "V", metaKey: true, shiftKey: true })).toBe("paste-attributes");
  });

  it("未识别的按键返回 null（不误派发）", () => {
    expect(editorShortcutAction({ key: "x" })).toBeNull();
    expect(editorShortcutAction({ key: "5" })).toBeNull();
    expect(editorShortcutAction({ key: "q", ctrlKey: true })).toBeNull();
  });

  it("单触发契约：同一输入只有一个 action，不存在多返回", () => {
    // 抽样若干组合，断言返回值是字符串（单一 action）或 null，不会是数组/多值
    const samples = [
      { key: "b", ctrlKey: true },
      { key: "Delete" },
      { key: "l" },
      { key: "a", ctrlKey: true, shiftKey: true },
      { key: "z", ctrlKey: true },
    ];
    for (const input of samples) {
      const action = editorShortcutAction(input);
      expect(action === null || typeof action === "string").toBe(true);
    }
  });
});

describe("SHORTCUT_LABELS / SHORTCUT_HELP_GROUPS", () => {
  it("每个 action 都有可读 label（帮助面板不漏项）", () => {
    const labeled = new Set(Object.keys(SHORTCUT_LABELS));
    // 抽样新增的 M3/M4 action 必须有 label，否则帮助面板会显示空白
    for (const action of ["cycle-playback-speed", "pause-playback", "toggle-hand-tool", "toggle-snap", "deselect-all", "ripple-delete"] as const) {
      expect(labeled.has(action), `${action} 缺少 label`).toBe(true);
    }
  });

  it("帮助分组覆盖播放/编辑/视图三类，且每项 action 在 LABELS 中有定义", () => {
    expect(SHORTCUT_HELP_GROUPS.length).toBeGreaterThanOrEqual(3);
    const titles = SHORTCUT_HELP_GROUPS.map((g) => g.title);
    expect(titles).toEqual(expect.arrayContaining(["播放", "编辑", "视图与工具"]));
    const labeled = new Set(Object.keys(SHORTCUT_LABELS));
    for (const group of SHORTCUT_HELP_GROUPS) {
      for (const item of group.items) {
        expect(labeled.has(item.action), `帮助面板项 ${item.action} 未在 SHORTCUT_LABELS 中定义`).toBe(true);
      }
    }
  });
});
