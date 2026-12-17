// 生成一个合法的可导入视频项目（artifact + project），用于本地预览剪辑工作台。
// 用法: pnpm exec tsx scripts/make-sample-project.ts
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  createVisualHyperProject,
  visualArtifactSchema,
  visualHyperProjectSchema,
  type EditableLayer,
  type VisualArtifact,
} from "../packages/core/dist/index.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const PROJECT_DIR = path.join(ROOT, "sample-video-project");

const now = new Date().toISOString();

const TIMING: EditableLayer["allowedEdits"] = [
  "startFrame", "durationFrames", "x", "y", "width", "height", "opacity", "visible", "locked",
];
const TEXT: EditableLayer["allowedEdits"] = [
  "startFrame", "durationFrames", "text", "x", "y", "width", "height", "opacity", "visible", "locked",
];

const layers: EditableLayer[] = [
  {
    id: "video-main",
    name: "主视频",
    kind: "video",
    startFrame: 0,
    durationFrames: 900,
    x: 0,
    y: 0,
    width: 1080,
    height: 1920,
    rotation: 0,
    opacity: 1,
    visible: true,
    deleted: false,
    locked: false,
    allowedEdits: TIMING,
  },
  {
    id: "video-broll",
    name: "画中画素材",
    kind: "video",
    startFrame: 300,
    durationFrames: 240,
    x: 540,
    y: 1180,
    width: 480,
    height: 640,
    rotation: 0,
    opacity: 1,
    visible: true,
    deleted: false,
    locked: false,
    allowedEdits: TIMING,
  },
  {
    id: "audio-bgm",
    name: "背景音乐",
    kind: "audio",
    startFrame: 0,
    durationFrames: 900,
    x: 0,
    y: 0,
    width: 1080,
    height: 100,
    rotation: 0,
    opacity: 1,
    visible: true,
    deleted: false,
    locked: false,
    allowedEdits: ["startFrame", "durationFrames", "visible", "locked"],
  },
  {
    id: "text-title",
    name: "标题",
    kind: "text",
    text: "用 AI 把一篇文章，变成一支可发布的视频",
    startFrame: 0,
    durationFrames: 180,
    x: 80,
    y: 240,
    width: 920,
    height: 200,
    rotation: 0,
    opacity: 1,
    visible: true,
    deleted: false,
    locked: false,
    allowedEdits: TEXT,
  },
  {
    id: "caption-1",
    name: "字幕 1",
    kind: "caption",
    text: "第一步：把长文拆成可拍摄的镜头脚本",
    startFrame: 180,
    durationFrames: 300,
    x: 80,
    y: 1640,
    width: 920,
    height: 160,
    rotation: 0,
    opacity: 1,
    visible: true,
    deleted: false,
    locked: false,
    allowedEdits: TEXT,
  },
  {
    id: "caption-2",
    name: "字幕 2",
    kind: "caption",
    text: "第二步：用剪映式时间线精修节奏与转场",
    startFrame: 480,
    durationFrames: 300,
    x: 80,
    y: 1640,
    width: 920,
    height: 160,
    rotation: 0,
    opacity: 1,
    visible: true,
    deleted: false,
    locked: false,
    allowedEdits: TEXT,
  },
];

const artifact: VisualArtifact = {
  schemaVersion: "1",
  artifactId: "kanvis-sample-footage",
  workflowId: "kanvis-footage-demo",
  mode: "footage",
  engine: "hyperframes",
  projectDir: ".",
  sourceRevision: 1,
  editRevision: 0,
  status: "preview-ready",
  capabilities: { preview: true, render: true, editableParameters: [] },
  canvas: { width: 1080, height: 1920, fps: 30, durationFrames: 900 },
  editableLayers: layers,
  outputs: [
    { kind: "video", relativePath: "renders/preview.mp4", mimeType: "video/mp4" },
  ],
  history: [],
  redoStack: [],
  updatedAt: now,
};

const validatedArtifact = visualArtifactSchema.parse(artifact);

// 生成一个配套 project（供 /api/project 返回；含一个视频素材，便于兜底合成）
const project = createVisualHyperProject({ title: "Kanvis 示例视频项目" });
project.settings = { ...project.settings, durationMs: 30_000 };
project.assets = [
  {
    id: "asset-demo-clip",
    kind: "video",
    name: "demo-clip.mp4",
    relativePath: "assets/demo-clip.mp4",
    mimeType: "video/mp4",
    durationMs: 30_000,
  },
];
const validatedProject = visualHyperProjectSchema.parse(project);

await mkdir(PROJECT_DIR, { recursive: true });
await writeFile(
  path.join(PROJECT_DIR, "visualhyper.artifact.json"),
  `${JSON.stringify(validatedArtifact, null, 2)}\n`,
  "utf8",
);
await writeFile(
  path.join(PROJECT_DIR, "visualhyper.project.json"),
  `${JSON.stringify(validatedProject, null, 2)}\n`,
  "utf8",
);

console.log(`OK: wrote sample project to ${PROJECT_DIR}`);
console.log(`  artifact: ${validatedArtifact.editableLayers.length} layers, canvas ${validatedArtifact.canvas?.width}x${validatedArtifact.canvas?.height} @ ${validatedArtifact.canvas?.fps}fps`);
