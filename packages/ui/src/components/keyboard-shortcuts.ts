// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT

/**
 * Keyboard shortcut system adapted from JianYing (剪映) and professional NLE conventions.
 * Reference: OpenCut Classic keyboard model (MIT), enhanced with JianYing-style mappings.
 *
 * Design principles:
 * - Single-key shortcuts (V/C/M) only fire when no input/textarea is focused
 * - Ctrl/Cmd combos work globally except when typing in inputs
 * - All shortcuts are seek-safe: they check current frame bounds before acting
 */

export type EditorShortcutAction =
  | "undo"
  | "redo"
  | "toggle-playback"
  | "seek-prev-frame"
  | "seek-next-frame"
  | "seek-prev-second"
  | "seek-next-second"
  | "split-at-playhead"
  | "delete-selected"
  | "duplicate-clip"
  | "select-all"
  | "deselect-all"
  | "zoom-in"
  | "zoom-out"
  | "zoom-fit"
  | "toggle-left-panel"
  | "toggle-right-panel"
  | "toggle-fullscreen"
  | "toggle-mute"
  | "seek-to-start"
  | "seek-to-end"
  | "ripple-delete"
  | "cycle-playback-speed"
  | "pause-playback"
  | "toggle-hand-tool"
  | "toggle-snap"
  | "toggle-marker"
  | "toggle-disable"
  | "copy-attributes"
  | "paste-attributes";

export function editorShortcutAction(input: {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
}): EditorShortcutAction | null {
  const command = input.ctrlKey || input.metaKey;

  // Ctrl/Cmd combos (work even with simple focus, also support Windows IME via event.code)
  const key = input.key.toLowerCase();
  if (command && (key === "z" || input.code === "KeyZ")) return input.shiftKey ? "redo" : "undo";
  if (command && (key === "y" || input.code === "KeyY")) return "redo";
  if (command && (key === "b" || input.code === "KeyB")) return "split-at-playhead";
  if (command && (key === "d" || input.code === "KeyD")) return "duplicate-clip";
  // Ctrl+Shift+A = 反选（deselect），必须先于 Ctrl+A 判断，否则 select-all 会吞掉
  if (command && input.shiftKey && (key === "a" || input.code === "KeyA")) return "deselect-all";
  if (command && input.shiftKey && (key === "c" || input.code === "KeyC")) return "copy-attributes";
  if (command && input.shiftKey && (key === "v" || input.code === "KeyV")) return "paste-attributes";
  if (command && (key === "a" || input.code === "KeyA")) return "select-all";
  if (command && input.key === "=" || (command && input.key === "+")) return "zoom-in";
  if (command && input.key === "-") return "zoom-out";
  if (command && input.key === "0") return "zoom-fit";

  // OpenFilm-inspired Shift single-letter shortcuts (markers + non-destructive clip disable)
  if (!command && input.shiftKey && input.key.toLowerCase() === "m") return "toggle-marker";
  if (!command && input.shiftKey && input.key.toLowerCase() === "e") return "toggle-disable";

  // Single-key shortcuts (JianYing style — only when not typing)
  if (input.code === "Space") return "toggle-playback";
  if (input.key === "ArrowLeft") return input.shiftKey ? "seek-prev-second" : "seek-prev-frame";
  if (input.key === "ArrowRight") return input.shiftKey ? "seek-next-second" : "seek-next-frame";
  if (input.key === "ArrowUp") return "seek-to-start";
  if (input.key === "ArrowDown") return "seek-to-end";
  if (input.key === "Delete" || input.key === "Backspace") {
    return input.shiftKey ? "ripple-delete" : "delete-selected";
  }
  if (input.key.toLowerCase() === "v") return "toggle-left-panel";
  if (input.key.toLowerCase() === "c") return "split-at-playhead";
  if (input.key.toLowerCase() === "m") return "toggle-mute";
  if (input.key === "Tab") return "toggle-right-panel";
  if (input.key.toLowerCase() === "f") return "toggle-fullscreen";
  // M3 spec 4.3：L 倍速循环（1x→2x→4x→8x→1x）；K 暂停；H 平移工具切换；S 吸附切换
  if (input.key.toLowerCase() === "l") return "cycle-playback-speed";
  if (input.key.toLowerCase() === "k") return "pause-playback";
  if (input.key.toLowerCase() === "h") return "toggle-hand-tool";
  if (input.key.toLowerCase() === "s") return "toggle-snap";

  return null;
}

/**
 * Human-readable shortcut labels for UI display.
 * Format follows JianYing conventions for familiarity.
 */
export const SHORTCUT_LABELS: Record<string, string> = {
  "toggle-playback": "空格",
  "seek-prev-frame": "←",
  "seek-next-frame": "→",
  "seek-prev-second": "Shift+←",
  "seek-next-second": "Shift+→",
  "seek-to-start": "↑",
  "seek-to-end": "↓",
  "undo": "Ctrl+Z",
  "redo": "Ctrl+Shift+Z",
  "split-at-playhead": "Ctrl+B / C",
  "delete-selected": "Delete",
  "ripple-delete": "Shift+Delete",
  "duplicate-clip": "Ctrl+D",
  "select-all": "Ctrl+A",
  "deselect-all": "Ctrl+Shift+A",
  "zoom-in": "Ctrl++",
  "zoom-out": "Ctrl+-",
  "zoom-fit": "Ctrl+0",
  "toggle-left-panel": "V",
  "toggle-right-panel": "Tab",
  "toggle-fullscreen": "F",
  "toggle-mute": "M",
  "cycle-playback-speed": "L",
  "pause-playback": "K",
  "toggle-hand-tool": "H",
  "toggle-snap": "S",
  "toggle-marker": "Shift+M",
  "toggle-disable": "Shift+E",
  "copy-attributes": "Ctrl+Shift+C",
  "paste-attributes": "Ctrl+Shift+V",
};

/**
 * Quick reference help text for the keyboard shortcuts panel.
 * Displayed in a compact grid format.
 */
export const SHORTCUT_HELP_GROUPS: Array<{ title: string; items: Array<{ action: string; label: string }> }> = [
  {
    title: "播放",
    items: [
      { action: "toggle-playback", label: "播放/暂停" },
      { action: "pause-playback", label: "暂停（K）" },
      { action: "cycle-playback-speed", label: "倍速循环（1/2/4/8x）" },
      { action: "seek-prev-frame", label: "上一帧" },
      { action: "seek-next-frame", label: "下一帧" },
      { action: "seek-prev-second", label: "上一秒" },
      { action: "seek-next-second", label: "下一秒" },
      { action: "seek-to-start", label: "跳到开头" },
      { action: "seek-to-end", label: "跳到结尾" },
    ],
  },
  {
    title: "编辑",
    items: [
      { action: "undo", label: "撤销" },
      { action: "redo", label: "重做" },
      { action: "split-at-playhead", label: "分割片段" },
      { action: "delete-selected", label: "删除片段" },
      { action: "ripple-delete", label: "波纹删除" },
      { action: "duplicate-clip", label: "复制片段" },
      { action: "toggle-disable", label: "停用/启用片段" },
      { action: "copy-attributes", label: "复制图层属性" },
      { action: "paste-attributes", label: "选择性粘贴属性" },
      { action: "toggle-marker", label: "添加/移除标记" },
      { action: "select-all", label: "全选" },
      { action: "deselect-all", label: "取消全选" },
    ],
  },
  {
    title: "视图与工具",
    items: [
      { action: "zoom-in", label: "放大时间轴" },
      { action: "zoom-out", label: "缩小时间轴" },
      { action: "zoom-fit", label: "适配时间轴" },
      { action: "toggle-hand-tool", label: "平移工具" },
      { action: "toggle-snap", label: "吸附开关" },
      { action: "toggle-left-panel", label: "切换素材面板" },
      { action: "toggle-right-panel", label: "切换属性面板" },
      { action: "toggle-fullscreen", label: "全屏预览" },
      { action: "toggle-mute", label: "静音切换" },
    ],
  },
];
