// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
import { mkdir, open, readFile, readdir, realpath, rm } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createVisualHyperProject, visualArtifactSchema, visualHyperProjectSchema } from "../packages/core/src/index.js";
import { openPanelForProject, ProjectStore, type PanelHandle } from "../packages/server/src/index.js";

export async function createEmptyProject(projectDir: string): Promise<void> {
  const now = new Date().toISOString();
  const defaults = createVisualHyperProject({ title: path.basename(projectDir) || "空白视频工程" });
  const project = visualHyperProjectSchema.parse({
    ...defaults,
    source: { kind: "placeholder", title: "空白视频工程" },
    settings: { ...defaults.settings, durationMs: 30_000 },
    scenes: [],
    tracks: [],
    captions: [],
    audio: [],
    assets: [],
    jobs: [],
    history: [],
    redoStack: [],
  });
  const artifact = visualArtifactSchema.parse({
    schemaVersion: "1",
    artifactId: `artifact-${project.projectId}`,
    workflowId: "kanvis-motion-explainer",
    mode: "animation",
    engine: "hyperframes",
    projectDir: ".",
    sourceRevision: project.revision,
    editRevision: 0,
    status: "preview-ready",
    capabilities: { preview: true, render: true, editableParameters: [] },
    canvas: {
      width: project.settings.width,
      height: project.settings.height,
      fps: project.settings.fps,
      durationFrames: Math.round(project.settings.durationMs * project.settings.fps / 1000),
    },
    editableLayers: [],
    outputs: [],
    history: [],
    redoStack: [],
    updatedAt: now,
  });
  const projectFile = path.join(projectDir, "visualhyper.project.json");
  const artifactFile = path.join(projectDir, "visualhyper.artifact.json");
  const projectContent = `${JSON.stringify(project, null, 2)}\n`;
  const artifactContent = `${JSON.stringify(artifact, null, 2)}\n`;
  const created: Array<{ file: string; content: string }> = [];
  try {
    for (const [file, content] of [[projectFile, projectContent], [artifactFile, artifactContent]] as const) {
      const handle = await open(file, "wx", 0o600);
      created.push({ file, content });
      try {
        await handle.writeFile(content, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
    }
  } catch (error) {
    await Promise.all(created.map(async ({ file, content }) => {
      if (await readFile(file, "utf8").catch(() => null) === content) await rm(file, { force: true });
    }));
    throw error;
  }
}

export async function startDesktopProject(projectDir: string, mode: "open" | "create", uiDir?: string): Promise<PanelHandle> {
  const requested = path.resolve(projectDir);
  if (mode === "create") {
    await mkdir(requested, { recursive: true });
    if ((await readdir(requested)).length !== 0) throw new Error("新工程需要选择空文件夹，不会覆盖现有文件。");
    await createEmptyProject(requested);
  }

  const projectDirReal = await realpath(requested);
  const projectStore = await ProjectStore.open(projectDirReal);
  if (await projectStore.exists()) {
    await projectStore.load();
  } else {
    const artifactRaw = await readFile(path.join(projectDirReal, "visualhyper.artifact.json"), "utf8").catch(() => null);
    if (artifactRaw === null) throw new Error("未找到 visualhyper.project.json 或 visualhyper.artifact.json。请选择有效的 Kanvis Studio 工程目录。");
    visualArtifactSchema.parse(JSON.parse(artifactRaw));
    throw new Error("此目录仅包含 visualhyper.artifact.json。完整工作台还需要 visualhyper.project.json；目录内容未更改，请选择完整工程。");
  }

  return openPanelForProject({ projectDir: projectDirReal, ...(uiDir ? { uiDir } : {}) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const projectDir = process.argv[2];
  const mode = process.argv[3];
  if (!projectDir || (mode !== "open" && mode !== "create")) throw new Error("Usage: desktop-entry.mjs <project-directory> <open|create>");
  const handle = await startDesktopProject(projectDir, mode, process.env.CUTPILOT_UI_DIR);
  console.log(`CUTPILOT_PANEL_URL=${handle.runtime.url}`);
  console.log(JSON.stringify({ ok: true, ...handle.runtime }));
  const shutdown = async () => { await handle.close().catch(() => undefined); process.exit(0); };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}
