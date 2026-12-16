// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT

import { describe, expect, it } from "vitest";

import { motionPackageToLayers, parseMotionPackage } from "./motion-import";

const validPackage = JSON.stringify({
  schema: "kanvis-motion-package/1",
  name: "测试动效",
  fps: 30,
  width: 1080,
  height: 1920,
  components: [{ id: "kinetic-title", name: "动感标题", bounds: { x: 100, y: 200, width: 600, height: 240 }, durationInFrames: 90, defaultProps: { title: "你好" }, propsSchema: {} }],
  timeline: [{ id: "Title1", componentId: "kinetic-title", startFrame: 30, durationInFrames: 60, trackIndex: 1, position: { x: 10, y: 20, scale: 0.5 }, props: { title: "新标题" } }],
});

describe("AI 动效包导入", () => {
  it("只解析数据协议并转换为可编辑图层", () => {
    const pkg = parseMotionPackage(validPackage);
    const [layer] = motionPackageToLayers(pkg, { width: 540, height: 960, fps: 60 });
    expect(layer).toBeDefined();
    if (!layer) throw new Error("缺少转换后的动效图层");
    expect(layer).toMatchObject({ componentId: "kinetic-title", startFrame: 60, durationFrames: 120, x: 55, y: 110, width: 150, height: 60 });
    expect(layer.motionProps).toMatchObject({ title: "新标题", _trackIndex: 1 });
  });

  it("拒绝脚本和未知组件引用", () => {
    expect(() => parseMotionPackage("export const component = () => null")).toThrow(/JSON/);
    expect(() => parseMotionPackage(validPackage.replace('"kinetic-title","startFrame"', '"missing","startFrame"'))).toThrow(/未知组件/);
  });
});
