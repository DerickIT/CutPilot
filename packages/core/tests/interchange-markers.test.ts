import { describe, expect, it } from "vitest";

import {
  createVisualHyperProject,
  exportArtifactToFcpxml,
  exportArtifactToOpenFilmHtml,
  removeTimelineMarker,
  upsertTimelineMarker,
  visualArtifactSchema,
} from "../src/index.js";

describe("OpenFilm interchange & markers", () => {
  const project = {
    ...createVisualHyperProject({ title: "Kanvis & OpenFilm Demo" }),
    assets: [
      { id: "v1", kind: "video" as const, name: "clip.mp4", relativePath: "assets/clip.mp4", mimeType: "video/mp4", durationMs: 6000 },
      { id: "a1", kind: "audio" as const, name: "bgm.mp3", relativePath: "assets/bgm.mp3", mimeType: "audio/mpeg", durationMs: 10000 },
    ],
    captions: [
      { id: "c1", sceneId: "s1", text: "第一句字幕", startMs: 0, endMs: 1500 },
    ],
  };

  const artifact = visualArtifactSchema.parse({
    schemaVersion: "1",
    artifactId: "demo-art",
    workflowId: "wf-demo",
    mode: "animation",
    engine: "hyperframes",
    projectDir: "hf_project",
    sourceRevision: 1,
    editRevision: 2,
    status: "preview-ready",
    capabilities: { preview: true, render: true, editableParameters: [] },
    canvas: { width: 1920, height: 1080, fps: 30, durationFrames: 300 },
    editableLayers: [
      {
        id: "layer-video",
        name: "主画面",
        kind: "video",
        assetId: "v1",
        startFrame: 0,
        durationFrames: 180,
        mediaStartFrame: 30,
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        rotation: 0,
        opacity: 1,
        visible: true,
        deleted: false,
        locked: false,
        allowedEdits: ["startFrame", "durationFrames", "x", "y", "width", "height", "opacity", "visible", "locked"],
      },
      {
        id: "layer-title",
        name: "标题",
        kind: "text",
        text: "Hello <World>",
        textStyle: { color: "#F5B841", fontSize: 64 },
        startFrame: 30,
        durationFrames: 90,
        x: 120,
        y: 200,
        width: 800,
        height: 120,
        rotation: 0,
        opacity: 0.95,
        visible: false,
        deleted: false,
        locked: false,
        allowedEdits: ["startFrame", "durationFrames", "x", "y", "width", "height", "opacity", "visible", "locked", "text", "textStyle"],
      },
    ],
    outputs: [],
    history: [],
    redoStack: [],
    updatedAt: "2026-12-04T00:00:00.000Z",
  });

  it("exports valid FCPXML 1.9 with assets, connected titles, captions, disabled flag, and markers", () => {
    const markers = upsertTimelineMarker([], {
      id: "m1",
      frame: 90,
      color: "yellow",
      name: "转折点",
      createdAt: "2026-12-04T00:00:00.000Z",
    });
    const xml = exportArtifactToFcpxml({ artifact, project, projectDir: "E:\\Projects\\demo", markers });
    expect(xml).toContain('<fcpxml version="1.9">');
    expect(xml).toContain('file:///E:/Projects/demo/assets/clip.mp4');
    expect(xml).toContain('<asset-clip ref="r2"');
    expect(xml).toContain('enabled="0"');
    expect(xml).toContain('Hello &lt;World&gt;');
    expect(xml).toContain('第一句字幕');
    expect(xml).toContain('<marker start="9000/3000s"');
  });

  it("exports OpenFilm-compatible film.html with viewport, sections, media fragments, disabled attr, and overrides", () => {
    const html = exportArtifactToOpenFilmHtml({ artifact, project });
    expect(html).toContain('<meta name="viewport" content="width=1920, height=1080">');
    expect(html).toContain('<video id="layer-video" src="assets/clip.mp4#t=1,7" at="0"');
    expect(html).toContain('<iframe id="layer-title" src="hf_project/index.html#t=0,3" at="1"');
    expect(html).toContain('disabled>');
    expect(html).toContain('overrides=');
    expect(html).toContain('<track kind="captions" src="captions.vtt"');
  });

  it("upserts, sorts, and removes timeline markers cleanly", () => {
    let list = upsertTimelineMarker([], { id: "b", frame: 120, color: "blue", createdAt: "2026-12-04T00:00:00.000Z" });
    list = upsertTimelineMarker(list, { id: "a", frame: 30, color: "red", name: "Hook", createdAt: "2026-12-04T00:00:00.000Z" });
    expect(list.map((m) => m.id)).toEqual(["a", "b"]);
    list = removeTimelineMarker(list, "a");
    expect(list.map((m) => m.id)).toEqual(["b"]);
  });
});
