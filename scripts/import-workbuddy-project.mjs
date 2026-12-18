import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";

const vault = "E:/IP项目/kanvis商业系统";
const projectDir = path.join(
  vault,
  "Kanvis Projects",
  "WorkBuddy七个关键插件-20260816040316",
);
const skillWork = path.join(
  vault,
  "03_项目执行库_projects/99_开源与技术资产/02_Kanvis官方Skill/kanvis-motion-overlay/work",
);
const srtFile =
  readdirSync(skillWork).find((name) => name.toLowerCase().endsWith(".srt")) ??
  "";
const srtPath = path.join(skillWork, srtFile);
const manifest = JSON.parse(
  readFileSync(path.join(projectDir, "kanvis.project.json"), "utf8"),
);

function parseTimestamp(value) {
  const match = value.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  if (!match) return 0;
  return (
    Number(match[1]) * 3600000 +
    Number(match[2]) * 60000 +
    Number(match[3]) * 1000 +
    Number(match[4].padEnd(3, "0").slice(0, 3))
  );
}

function cleanCaption(text) {
  return text
    .replace(/我个巴黎|我个把地|我把地/g, "WorkBuddy")
    .replace(/Humannisez也许|FhumanizeZH|HumanizeZH/gi, "HumanizerZH")
    .replace(/Weber Access|Web access/gi, "WebAccess")
    .replace(/SmartChance/gi, "SmartCharts")
    .replace(/Franian第一本|FrancNDF|FrontEndive|页面之作早FrontEndive/gi, "FrontendDev")
    .replace(/skil skanner|Skill Scanner/gi, "SkillScanner")
    .replace(/self improvement/gi, "SelfImprovement")
    .replace(/AI后的|AI后(?!t)|AIHOT/gi, "AIHot")
    .replace(/石槽清单/g, "实操清单")
    .replace(/评论去打/g, "评论区打")
    .replace(/skil/gi, "Skill")
    .replace(/\s+/g, " ")
    .trim();
}

const raw = existsSync(srtPath) ? readFileSync(srtPath, "utf8") : "";
const blocks = raw
  .split(/\r?\n\r?\n/)
  .map((block) => block.trim())
  .filter(Boolean);
const cues = [];
for (const block of blocks) {
  const lines = block.split(/\r?\n/);
  const timeLine = lines.find((line) => line.includes("-->"));
  if (!timeLine) continue;
  const [startText, endText] = timeLine.split("-->");
  const text = cleanCaption(
    lines
      .filter((line) => !/^\d+$/.test(line.trim()) && !line.includes("-->"))
      .join(""),
  );
  if (!text) continue;
  cues.push({
    startMs: parseTimestamp(startText),
    endMs: parseTimestamp(endText),
    text,
  });
}

const official = String(manifest.script || "")
  .replace(/\*\*/g, "")
  .split(/\n+/)
  .map((line) => line.trim())
  .filter(Boolean);

if (official.length && cues.length) {
  let cursor = 0;
  for (const cue of cues) {
    const candidate = official[cursor];
    if (!candidate) break;
    const overlap =
      candidate.includes(cue.text.slice(0, 6)) ||
      cue.text.includes(candidate.slice(0, 6));
    if (overlap || cue.text.length < 6) {
      cue.text = candidate;
      cursor += 1;
    }
  }
}

const fps = 30;
const width = 1920;
const height = 1080;
const durationMs = 298382;
const durationFrames = Math.round((durationMs / 1000) * fps);
const now = new Date().toISOString();

const captions = cues.map((cue, index) => ({
  id: `caption-${String(index + 1).padStart(3, "0")}`,
  sceneId: "scene-talking-head",
  startMs: cue.startMs,
  endMs: Math.max(cue.startMs + 400, cue.endMs),
  text: cue.text,
  style: { preset: "stroke-white" },
}));

const scenes = [
  {
    id: "scene-talking-head",
    name: "口播成片",
    durationMs,
    color: "#101820",
    elements: [],
  },
];

const project = {
  schemaVersion: "0.1",
  projectId: "project-workbuddy-seven-skills",
  revision: 0,
  status: "first-cut",
  createdAt: now,
  updatedAt: now,
  metadata: {
    title: "WorkBuddy七个关键插件",
    description: "从口播成片导入 Kanvis Studio：主视频 + 逐句字幕，可在时间轴上改字、改时间、导出。",
  },
  source: {
    kind: "text",
    title: "WorkBuddy七个关键插件",
    importedAt: now,
  },
  settings: {
    width,
    height,
    fps,
    durationMs,
    style: "short-video",
  },
  approvals: { coverApprovedAt: null, scriptApprovedAt: now },
  assets: [
    {
      id: "asset-main",
      kind: "video",
      name: "视频.mp4",
      relativePath: "input/视频.mp4",
      mimeType: "video/mp4",
      durationMs,
    },
  ],
  scenes,
  tracks: [
    { id: "track-scenes", kind: "scene", name: "场景", itemIds: ["scene-talking-head"], locked: false, muted: false },
    { id: "track-captions", kind: "caption", name: "字幕", itemIds: captions.map((item) => item.id), locked: false, muted: false },
    { id: "track-audio", kind: "audio", name: "音频", itemIds: ["audio-main"], locked: false, muted: false },
  ],
  captions,
  audio: [{ id: "audio-main", assetId: "asset-main", startMs: 0, durationMs, volume: 1 }],
  jobs: [],
  history: [],
  redoStack: [],
};

const edits = [
  "startFrame",
  "durationFrames",
  "x",
  "y",
  "width",
  "height",
  "opacity",
  "visible",
  "locked",
];

const artifact = {
  schemaVersion: "1",
  artifactId: "artifact-workbuddy-seven-skills",
  workflowId: "kanvis-footage",
  mode: "footage",
  engine: "hyperframes",
  projectDir: ".",
  sourceRevision: 1,
  editRevision: 0,
  status: "preview-ready",
  capabilities: { preview: true, render: true, editableParameters: [] },
  outputs: [
    { kind: "video", relativePath: "input/视频.mp4", mimeType: "video/mp4" },
  ],
  canvas: { width, height, fps, durationFrames },
  editableLayers: [
    {
      id: "video-main",
      name: "口播成片",
      kind: "video",
      startFrame: 0,
      durationFrames,
      x: 0,
      y: 0,
      width,
      height,
      rotation: 0,
      opacity: 1,
      visible: true,
      deleted: false,
      locked: false,
      allowedEdits: edits,
    },
    {
      id: "caption-band",
      name: "字幕条",
      kind: "caption",
      text: captions[0]?.text ?? "",
      startFrame: 0,
      durationFrames,
      x: 160,
      y: 860,
      width: 1600,
      height: 160,
      rotation: 0,
      opacity: 1,
      visible: true,
      deleted: false,
      locked: false,
      allowedEdits: [...edits, "text"],
    },
  ],
  history: [],
  redoStack: [],
  updatedAt: now,
};

writeFileSync(
  path.join(projectDir, "visualhyper.project.json"),
  `${JSON.stringify(project, null, 2)}\n`,
);
writeFileSync(
  path.join(projectDir, "visualhyper.artifact.json"),
  `${JSON.stringify(artifact, null, 2)}\n`,
);

console.log(
  JSON.stringify(
    {
      ok: true,
      projectDir,
      captions: captions.length,
      durationMs,
      srt: srtPath,
    },
    null,
    2,
  ),
);
