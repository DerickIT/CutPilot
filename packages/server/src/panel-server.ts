import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DomainError,
  MARKER_COLORS,
  RevisionConflictError,
  applyOperationsInputSchema,
  artifactBatchOperationSchema,
  buildWorkflowPrompt,
  editableLayerPatchSchema,
  exportArtifactToFcpxml,
  exportArtifactToOpenFilmHtml,
} from "@visualhyper/core";
import { npxArguments, npxExecutable, runCommand } from "@visualhyper/hyperframes-adapter";
import { z } from "zod";

import { ArtifactStore } from "./artifact-store.js";
import { findAduSkillDir, importAduProject, probeAduSkill, runAduPipeline } from "./adu-motion-adapter.js";
import { ArtifactWatcher } from "./artifact-watcher.js";
import { EXTERNAL_MCP_PATH, handleExternalMcpRequest } from "./external-mcp.js";
import { MarkerStore } from "./marker-store.js";
import { assertPathInside, canonicalProjectDir } from "./paths.js";
import { ProjectStore } from "./project-store.js";
import { PreviewManager } from "./preview-manager.js";
import { RenderJobManager } from "./render-job-manager.js";
import { inspectRemotionProject, type RemotionProtocolTimelineItem } from "./remotion-intake.js";
import { fetchRelayModels, getPublicAIRelayConfig, runAIChatEdit, saveAIRelayConfig, testRelayConnection } from "./ai-relay.js";
import { planCaptionsWithModel } from "./semantic-ai.js";
import { getShowcaseExportJob, startShowcaseExport } from "./showcase-exporter.js";
import { clearRuntime, probeRuntime, readRuntime, writeRuntime, type PanelRuntime } from "./runtime.js";
import { WorkflowRegistry } from "./workflow-registry.js";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const defaultUiDir = [
  path.resolve(moduleDir, "../../ui/dist"),
  path.resolve(moduleDir, "../packages/ui/dist"),
].find((candidate) => existsSync(path.join(candidate, "index.html")))
  ?? path.resolve(moduleDir, "../../ui/dist");
const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};

async function streamFileWithRange(request: IncomingMessage, response: ServerResponse, filePath: string, mime: string, cacheControl = "private, max-age=3600"): Promise<void> {
  const info = await stat(filePath);
  if (!info.isFile()) throw new DomainError("ASSET_NOT_FOUND", "Media file was not found.");
  const range = request.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) throw new DomainError("INVALID_RANGE", "Invalid media byte range.");
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= info.size) {
      response.writeHead(416, { "content-range": `bytes */${info.size}` });
      response.end();
      return;
    }
    response.writeHead(206, {
      "content-type": mime,
      "content-range": `bytes ${start}-${end}/${info.size}`,
      "content-length": end - start + 1,
      "accept-ranges": "bytes",
      "cache-control": cacheControl,
      "x-content-type-options": "nosniff",
    });
    createReadStream(filePath, { start, end }).pipe(response);
    return;
  }
  response.writeHead(200, {
    "content-type": mime,
    "content-length": info.size,
    "accept-ranges": "bytes",
    "cache-control": cacheControl,
    "x-content-type-options": "nosniff",
  });
  createReadStream(filePath).pipe(response);
}

async function serveArtifactOutput(request: IncomingMessage, response: ServerResponse, artifacts: ArtifactStore, index: number): Promise<void> {
  const resolved = await artifacts.load();
  const output = resolved?.outputs[index];
  if (!output) throw new DomainError("OUTPUT_NOT_FOUND", `Artifact output does not exist at index ${index}.`);
  const info = await stat(output.absolutePath);
  if (!info.isFile()) throw new DomainError("OUTPUT_NOT_FOUND", "Artifact output is not a file.");
  const range = request.headers.range;
  const mime = output.mimeType ?? contentTypes[path.extname(output.absolutePath).toLowerCase()] ?? "application/octet-stream";
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) throw new DomainError("INVALID_RANGE", "Invalid media byte range.");
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Number(match[2]) : info.size - 1;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end >= info.size) {
      response.writeHead(416, { "content-range": `bytes */${info.size}` }); response.end(); return;
    }
    response.writeHead(206, { "content-type": mime, "accept-ranges": "bytes", "content-range": `bytes ${start}-${end}/${info.size}`, "content-length": end - start + 1, "cache-control": "no-store" });
    createReadStream(output.absolutePath, { start, end }).pipe(response);
    return;
  }
  response.writeHead(200, { "content-type": mime, "accept-ranges": "bytes", "content-length": info.size, "cache-control": "no-store", "x-content-type-options": "nosniff" });
  createReadStream(output.absolutePath).pipe(response);
}

export type PanelHandle = {
  runtime: PanelRuntime;
  reused: boolean;
  close: () => Promise<void>;
};

const localPanels = new Map<string, PanelHandle>();

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
  });
  response.end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage, maxBytes = 2 * 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk);
    total += buffer.length;
    if (total > maxBytes) throw new DomainError("REQUEST_TOO_LARGE", `Request exceeds ${maxBytes} bytes.`);
    chunks.push(buffer);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function requireLocalWrite(request: IncomingMessage, origin: string): void {
  const requestOrigin = request.headers.origin;
  if (requestOrigin && requestOrigin !== origin) throw new DomainError("INVALID_ORIGIN", "Cross-origin write request rejected.");
  const fetchSite = String(request.headers["sec-fetch-site"] ?? "").toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    throw new DomainError("INVALID_FETCH_SITE", "Cross-site write request rejected.");
  }
}

function requireJsonWrite(request: IncomingMessage, origin: string): void {
  requireLocalWrite(request, origin);
  const contentType = String(request.headers["content-type"] ?? "");
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new DomainError("UNSUPPORTED_MEDIA_TYPE", "Write requests require application/json.");
  }
}

async function serveStatic(response: ServerResponse, uiDir: string, pathname: string): Promise<void> {
  const requested = pathname === "/" ? "index.html" : pathname.slice(1);
  let candidate: string;
  try {
    candidate = assertPathInside(uiDir, path.join(uiDir, requested));
  } catch {
    sendJson(response, 403, { error: "Forbidden" });
    return;
  }
  let info = await stat(candidate).catch(() => null);
  if (!info?.isFile() && !path.extname(requested)) {
    candidate = path.join(uiDir, "index.html");
    info = await stat(candidate).catch(() => null);
  }
  if (!info?.isFile()) {
    sendJson(response, 503, { error: "Kanvis Studio UI has not been built. Run pnpm build." });
    return;
  }
  response.writeHead(200, {
    "content-type": contentTypes[path.extname(candidate).toLowerCase()] ?? "application/octet-stream",
    "cache-control": candidate.endsWith("index.html") ? "no-cache" : "public, max-age=31536000, immutable",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; media-src 'self' http://127.0.0.1:* blob:; font-src 'self' data:; frame-src http://127.0.0.1:* https://kanvis-chen.github.io; object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
  });
  createReadStream(candidate).pipe(response);
}

export async function startPanelServer(options: { projectDir: string; port?: number; uiDir?: string }): Promise<PanelHandle> {
  const projectDir = await canonicalProjectDir(options.projectDir);
  const store = await ProjectStore.open(projectDir);
  if (!await store.exists()) await store.create();
  const workflows = new WorkflowRegistry(projectDir);
  const artifacts = new ArtifactStore(projectDir);
  const markerStore = new MarkerStore(projectDir);
  const renderJobs = new RenderJobManager({ projectStore: store, artifactStore: artifacts });
  const previews = new PreviewManager();
  await renderJobs.recover();
  const instanceId = randomUUID();
  const uiDir = options.uiDir ?? defaultUiDir;
  const eventClients = new Set<ServerResponse>();
  const artifactWatcher = new ArtifactWatcher({
    store: artifacts,
    onUpdate: (artifact) => {
      for (const client of eventClients) {
        client.write(`event: artifact\ndata: ${JSON.stringify({
          artifactId: artifact.artifact.artifactId,
          sourceRevision: artifact.artifact.sourceRevision,
          status: artifact.artifact.status,
        })}\n\n`);
      }
    },
    onError: (error) => {
      for (const client of eventClients) client.write(`event: artifact-error\ndata: ${JSON.stringify({ message: error.message })}\n\n`);
    },
  });
  let baseUrl = "";
  let traceWriteQueue: Promise<unknown> = Promise.resolve();

  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://visualhyper.local");
      if (url.pathname === EXTERNAL_MCP_PATH) {
        await handleExternalMcpRequest(request, response, {
          projectStore: store,
          artifactStore: artifacts,
          markerStore,
          previewManager: previews,
          renderJobManager: renderJobs,
          panelUrl: baseUrl,
        });
        return;
      }
      if (request.method === "GET" && url.pathname === "/healthz") {
        sendJson(response, 200, { ok: true, instanceId, projectDir, projectFile: store.projectFile });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/project") {
        sendJson(response, 200, await store.load());
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/assets") {
        sendJson(response, 200, { assets: (await store.load()).assets });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/workflows") {
        const mode = url.searchParams.get("mode") ?? undefined;
        if (mode && !["animation", "avatar", "footage"].includes(mode)) throw new DomainError("INVALID_MODE", `Unknown creation mode: ${mode}`);
        sendJson(response, 200, { workflows: await workflows.list(mode as "animation" | "avatar" | "footage" | undefined) });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/style-skills") {
        const materialType = url.searchParams.get("materialType") ?? undefined;
        if (materialType && !["animation", "avatar", "footage"].includes(materialType)) {
          throw new DomainError("INVALID_MATERIAL_TYPE", `Unknown material type: ${materialType}`);
        }
        sendJson(response, 200, {
          styleSkills: await workflows.listStyleSkills(materialType as "animation" | "avatar" | "footage" | undefined),
        });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/style-skills/import") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          skillDir: z.string().min(1).max(2_048),
          mode: z.enum(["animation", "avatar", "footage"]).default("avatar"),
        }).strict().parse(await readJson(request));
        const imported = await workflows.importStyleSkill(input.skillDir, input.mode);
        const summary = (await workflows.listStyleSkills(input.mode)).find((entry) => entry.workflowId === imported.manifest.id);
        if (!summary) throw new DomainError("STYLE_SKILL_IMPORT_FAILED", "Imported Style Skill was not registered.");
        sendJson(response, 201, { styleSkill: summary });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/remotion/inspect") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({ sourceDir: z.string().min(1).max(2_048) }).strict().parse(await readJson(request));
        const inspection = await inspectRemotionProject(input.sourceDir);
        sendJson(response, 200, { inspection });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/remotion/import-media") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          sourceDir: z.string().min(1).max(2_048),
          entryPoint: z.string().min(1).max(512),
          compositionId: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,79}$/),
          confirmedExecute: z.literal(true),
        }).strict().parse(await readJson(request));
        const inspection = await inspectRemotionProject(input.sourceDir);
        if (!inspection.entryPoints.includes(input.entryPoint)) throw new DomainError("REMOTION_ENTRY_INVALID", "入口文件不在已检查的 Remotion 工程中。");
        const component = inspection.components.find((item) => item.id === input.compositionId);
        if (!component) throw new DomainError("REMOTION_COMPOSITION_NOT_FOUND", "未找到所选 Remotion Composition。");
        const sourceDir = await realpath(path.resolve(input.sourceDir));
        const entryPoint = await realpath(assertPathInside(sourceDir, path.resolve(sourceDir, input.entryPoint)));
        assertPathInside(sourceDir, entryPoint);
        const assetId = `asset-remotion-${randomUUID()}`;
        const assetsDir = assertPathInside(projectDir, path.join(projectDir, "assets"));
        await mkdir(assetsDir, { recursive: true });
        const targetFile = assertPathInside(assetsDir, path.join(assetsDir, `${assetId}.mp4`));
        const remotionCli = `@remotion/cli@${inspection.packageVersion?.replace(/^[^\d]*/, "") || "latest"}`;
        const result = await runCommand(npxExecutable(), npxArguments(["--yes", "--prefer-offline", "--package", remotionCli, "remotion", "render", entryPoint, input.compositionId, targetFile, "--codec", "h264", "--overwrite"]), { cwd: sourceDir, maxOutputBytes: 8 * 1024 * 1024 });
        if (result.exitCode !== 0) {
          await unlink(targetFile).catch(() => undefined);
          throw new DomainError("REMOTION_RENDER_FAILED", `Remotion 媒体导入失败：${(result.stderr || result.stdout).trim().slice(-1_500)}`);
        }
        await store.addAsset({ asset: { id: assetId, kind: "video", name: `${inspection.sourceName}-${input.compositionId}.mp4`, relativePath: `assets/${assetId}.mp4`, mimeType: "video/mp4", ...(component.durationInFrames && component.fps ? { durationMs: Math.round(component.durationInFrames / component.fps * 1_000) } : {}) } });
        const resolved = await artifacts.load();
        if (!resolved?.artifact.canvas) throw new DomainError("ARTIFACT_CANVAS_MISSING", "Kanvis 工程缺少画布。");
        const canvas = resolved.artifact.canvas;
        const durationFrames = Math.min(canvas.durationFrames, component.durationInFrames && component.fps ? Math.max(3, Math.round(component.durationInFrames / component.fps * canvas.fps)) : canvas.durationFrames);
        const added = await artifacts.addLayer({ baseRevision: resolved.artifact.editRevision, layer: { id: `remotion-${input.compositionId.toLowerCase()}-${Date.now().toString(36)}`, name: `${inspection.sourceName} · ${input.compositionId}`, kind: "video", assetId, startFrame: 0, durationFrames, x: 0, y: 0, width: canvas.width, height: canvas.height, rotation: 0, opacity: 1, visible: true, locked: false } });
        sendJson(response, 201, { artifact: added, assetId, level: "media", editable: ["timing", "position", "size", "opacity", "effects"] });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/remotion/import-native") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({ sourceDir: z.string().min(1).max(2_048) }).strict().parse(await readJson(request));
        const inspection = await inspectRemotionProject(input.sourceDir);
        if (!inspection.protocolComponents.length) throw new DomainError("REMOTION_PROTOCOL_REQUIRED", "未找到可安全导入的 MOTION_COMPONENTS 协议。");
        const sourceDir = path.resolve(input.sourceDir);
        const packagesDir = assertPathInside(projectDir, path.join(projectDir, ".visualhyper", "remotion-packages"));
        const packageDir = assertPathInside(packagesDir, path.join(packagesDir, inspection.sourceHash));
        await mkdir(packagesDir, { recursive: true });
        if (!existsSync(packageDir)) await cp(sourceDir, packageDir, { recursive: true, filter: (source) => !source.split(path.sep).some((part) => part === "node_modules" || part === ".git" || part === "dist") });
        await writeFile(path.join(packageDir, "kanvis.manifest.json"), JSON.stringify({ importedAt: new Date().toISOString(), inspection }, null, 2), "utf8");
        const initial = await artifacts.load();
        if (!initial?.artifact.canvas) throw new DomainError("ARTIFACT_CANVAS_MISSING", "Kanvis 工程缺少画布。");
        let revision = initial.artifact.editRevision;
        let latest = initial;
        const canvas = initial.artifact.canvas;
        const timeline: RemotionProtocolTimelineItem[] = inspection.protocolTimeline.length ? inspection.protocolTimeline : inspection.protocolComponents.map((component, index) => ({ componentId: component.id, startFrame: index * 90, durationInFrames: component.durationInFrames ?? 90 }));
        const inRangeTimeline = timeline.map((instance, sourceIndex) => ({ instance, sourceIndex })).filter(({ instance }) => instance.startFrame < canvas.durationFrames);
        let importedCount = 0;
        let alreadyImportedCount = 0;
        for (const { instance, sourceIndex } of inRangeTimeline) {
          const component = inspection.protocolComponents.find((entry) => entry.id === instance.componentId)!;
          const layerId = `remotion-native-${inspection.sourceHash}-${sourceIndex}`;
          if (latest.artifact.editableLayers.some((layer) => !layer.deleted && layer.id === layerId)) { alreadyImportedCount += 1; continue; }
          const position = instance.position ?? component.defaultPosition ?? { x: 0, y: 0, scale: 1 };
          const bounds = component.bounds ?? { x: 0, y: 0, width: Math.round(canvas.width * .7), height: Math.round(canvas.height * .2) };
          const startFrame = instance.startFrame;
          const durationFrames = Math.max(1, Math.min(instance.durationInFrames, canvas.durationFrames - startFrame));
          latest = await artifacts.addLayer({ baseRevision: revision, layer: { id: layerId, name: component.name, kind: "motion-component", text: String((instance.props ?? component.defaultProps).title ?? component.name), startFrame, durationFrames, x: Math.round(bounds.x + position.x), y: Math.round(bounds.y + position.y), width: Math.round(bounds.width * position.scale), height: Math.round(bounds.height * position.scale), rotation: 0, opacity: 1, visible: true, locked: false, componentId: component.id, backgroundOpacity: instance.backgroundOpacity ?? 0, motionProps: { ...component.defaultProps, ...(instance.props ?? {}), _propsSchema: component.propsSchema, _runtime: "remotion-tsx", _sourceHash: inspection.sourceHash, _sourceIndex: sourceIndex, _sourcePackage: `.visualhyper/remotion-packages/${inspection.sourceHash}`, _sourceName: inspection.sourceName } } });
          revision = latest.artifact.editRevision;
          importedCount += 1;
        }
        sendJson(response, 201, { artifact: latest, level: inspection.level, sourceHash: inspection.sourceHash, componentCount: inspection.protocolComponents.length, instanceCount: importedCount, alreadyImportedCount, skippedOutOfRangeCount: timeline.length - inRangeTimeline.length, editable: ["source", "timeline", "props", "timing", "position", "size", "opacity"] });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/remotion/render-native-preview") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({ sourceDir: z.string().min(1).max(2_048), componentId: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,79}$/), confirmedExecute: z.literal(true) }).strict().parse(await readJson(request));
        const inspection = await inspectRemotionProject(input.sourceDir);
        const component = inspection.protocolComponents.find((entry) => entry.id === input.componentId);
        if (!component?.sourceFile) throw new DomainError("REMOTION_COMPONENT_SOURCE_MISSING", "未定位该 TSX 组件的源文件。");
        const sourceDir = await realpath(path.resolve(input.sourceDir));
        const sourceFile = await realpath(assertPathInside(sourceDir, path.resolve(sourceDir, component.sourceFile)));
        assertPathInside(sourceDir, sourceFile);
        const wrapperFile = path.join(sourceDir, `.kanvis-native-preview-${randomUUID()}.tsx`);
        const relativeImport = `./${path.relative(sourceDir, sourceFile).replaceAll("\\", "/").replace(/\.(?:tsx?|jsx?)$/i, "")}`;
        const current = await artifacts.load();
        if (!current?.artifact.canvas) throw new DomainError("ARTIFACT_CANVAS_MISSING", "Kanvis 工程缺少画布。");
        const previewId = "KanvisNativePreview";
        const wrapper = `import React from "react";\nimport { Composition, registerRoot } from "remotion";\nimport * as Pack from ${JSON.stringify(relativeImport)};\nconst item = (Pack.MOTION_COMPONENTS ?? []).find((entry: any) => entry.id === ${JSON.stringify(component.id)});\nif (!item?.component) throw new Error("Kanvis component not found");\nconst Root = () => <Composition id=${JSON.stringify(previewId)} component={item.component} durationInFrames={${component.durationInFrames ?? 90}} fps={${current.artifact.canvas.fps}} width={${current.artifact.canvas.width}} height={${current.artifact.canvas.height}} defaultProps={${JSON.stringify(component.defaultProps)}} />;\nregisterRoot(Root);\n`;
        const assetsDir = assertPathInside(projectDir, path.join(projectDir, "assets"));
        await mkdir(assetsDir, { recursive: true });
        const assetId = `asset-remotion-native-${randomUUID()}`;
        const targetFile = assertPathInside(assetsDir, path.join(assetsDir, `${assetId}.mp4`));
        await writeFile(wrapperFile, wrapper, "utf8");
        try {
          const remotionCli = `@remotion/cli@${inspection.packageVersion?.replace(/^[^\d]*/, "") || "latest"}`;
          const result = await runCommand(npxExecutable(), npxArguments(["--yes", "--prefer-offline", "--package", remotionCli, "remotion", "render", wrapperFile, previewId, targetFile, "--codec", "h264", "--overwrite"]), { cwd: sourceDir, maxOutputBytes: 8 * 1024 * 1024 });
          if (result.exitCode !== 0) throw new DomainError("REMOTION_NATIVE_RENDER_FAILED", `原生 TSX 渲染失败：${(result.stderr || result.stdout).trim().slice(-2_000)}`);
        } finally { await unlink(wrapperFile).catch(() => undefined); }
        await store.addAsset({ asset: { id: assetId, kind: "video", name: `${inspection.sourceName}-${component.id}-native.mp4`, relativePath: `assets/${assetId}.mp4`, mimeType: "video/mp4", durationMs: Math.round((component.durationInFrames ?? 90) / current.artifact.canvas.fps * 1_000) } });
        sendJson(response, 201, { assetId, outputFile: targetFile, componentId: component.id, runtime: "remotion-tsx", rendered: true });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/remotion/export-roundtrip") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        z.object({}).strict().parse(await readJson(request));
        const current = await artifacts.load();
        if (!current?.artifact.canvas) throw new DomainError("ARTIFACT_CANVAS_MISSING", "Kanvis 工程缺少画布。");
        const layers = current.artifact.editableLayers.filter((layer) => !layer.deleted && layer.kind === "motion-component" && layer.motionProps?._runtime === "remotion-tsx");
        if (!layers.length) throw new DomainError("REMOTION_NATIVE_EMPTY", "当前工程没有可导出的原生 TSX 组件。");
        const sourceHashes = [...new Set(layers.map((layer) => String(layer.motionProps?._sourceHash ?? "")).filter(Boolean))];
        const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
        const exportDir = assertPathInside(projectDir, path.join(projectDir, "exports", `kanvis-remotion-roundtrip-${stamp}`));
        await mkdir(exportDir, { recursive: true });
        for (const sourceHash of sourceHashes) {
          const sourceDir = assertPathInside(projectDir, path.join(projectDir, ".visualhyper", "remotion-packages", sourceHash));
          if (existsSync(sourceDir)) await cp(sourceDir, path.join(exportDir, "sources", sourceHash), { recursive: true, filter: (source) => !source.endsWith("kanvis.manifest.json") });
        }
        const timeline = layers.map((layer) => ({ id: layer.id, componentId: layer.componentId, startFrame: layer.startFrame, durationInFrames: layer.durationFrames, position: { x: layer.x, y: layer.y, width: layer.width, height: layer.height, rotation: layer.rotation }, opacity: layer.opacity, backgroundOpacity: layer.backgroundOpacity, props: Object.fromEntries(Object.entries(layer.motionProps ?? {}).filter(([key]) => !key.startsWith("_"))), sourceHash: layer.motionProps?._sourceHash }));
        await writeFile(path.join(exportDir, "kanvis.motion-project.json"), JSON.stringify({ schemaVersion: "1.0", exportedAt: new Date().toISOString(), canvas: current.artifact.canvas, sources: sourceHashes, timeline }, null, 2), "utf8");
        await writeFile(path.join(exportDir, "README.md"), "# Kanvis Remotion Roundtrip\n\n`sources/` 保留原始 TSX 工程，`kanvis.motion-project.json` 保留 Kanvis 中的时间线和参数修改。AI 修改源码后，在 Kanvis 中重新检查并使用“原生导入”。\n", "utf8");
        sendJson(response, 201, { exportDir, sourceCount: sourceHashes.length, instanceCount: timeline.length });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/adu/probe") {
        sendJson(response, 200, await probeAduSkill(projectDir, url.searchParams.get("skillDir") ?? undefined));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/ai/semantic-captions") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({ captions: z.array(z.object({ id: z.string(), text: z.string(), startMs: z.number().nonnegative(), endMs: z.number().positive() }).strict()).max(10_000), fps: z.number().positive().max(240), density: z.number().min(0).max(1).default(.65) }).strict().parse(await readJson(request));
        sendJson(response, 200, await planCaptionsWithModel(input.captions, input.fps, input.density));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/adu/import-project") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({ sourceDir: z.string().min(1).max(2_048) }).strict().parse(await readJson(request));
        const imported = await importAduProject(input.sourceDir, projectDir);
        const current = await artifacts.load();
        if (!current?.artifact.canvas) throw new DomainError("ARTIFACT_CANVAS_MISSING", "Kanvis 工程缺少画布。");
        const existing = current.artifact.editableLayers.find((layer) => !layer.deleted && layer.kind === "motion-component" && layer.motionProps?._runtime === "adu-motion-video" && layer.motionProps?._sourceHash === imported.sourceHash);
        if (existing) {
          sendJson(response, 200, { artifact: current, ...imported, alreadyImported: true, editable: imported.manifest.editable });
          return;
        }
        const added = await artifacts.addLayer({ baseRevision: current.artifact.editRevision, layer: {
          id: `adu-scene-${imported.sourceHash.slice(0, 12)}`,
          name: `${String(imported.manifest.sourceName)} · 阿杜动效工程`,
          kind: "motion-component",
          text: String(imported.manifest.sourceName),
          startFrame: 0,
          durationFrames: current.artifact.canvas.durationFrames,
          x: 0,
          y: 0,
          width: current.artifact.canvas.width,
          height: current.artifact.canvas.height,
          rotation: 0,
          opacity: 1,
          visible: true,
          locked: false,
          componentId: "adu-motion-scene",
          backgroundOpacity: 0,
          motionProps: { _runtime: "adu-motion-video", _sourceHash: imported.sourceHash, _sourcePackage: `.visualhyper/adu-projects/${imported.sourceHash}`, title: imported.manifest.sourceName },
        } });
        sendJson(response, 201, { artifact: added, ...imported, alreadyImported: false, editable: imported.manifest.editable });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/adu/generate") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({ brief: z.string().min(1).max(100_000), talkPath: z.string().min(1).max(2_048), layout: z.enum(["portrait", "landscape"]).default("portrait"), skillDir: z.string().max(2_048).optional() }).strict().parse(await readJson(request));
        const talkPath = path.resolve(input.talkPath);
        if (!(await stat(talkPath).catch(() => undefined))?.isFile()) throw new DomainError("ADU_TALK_NOT_FOUND", `口播视频不存在：${talkPath}`);
        const skillDir = findAduSkillDir(projectDir, input.skillDir);
        if (!skillDir) throw new DomainError("ADU_SKILL_NOT_FOUND", "未找到阿杜动效 Skill。");
        const jobDir = assertPathInside(projectDir, path.join(projectDir, ".visualhyper", "adu-jobs", `${Date.now()}-${randomUUID().slice(0, 8)}`));
        await mkdir(jobDir, { recursive: true });
        const briefFile = path.join(jobDir, "brief.md");
        const planFile = path.join(jobDir, "plan.json");
        const sourceDir = path.join(jobDir, "project");
        const outputFile = path.join(jobDir, "output.mp4");
        await writeFile(briefFile, `layout: ${input.layout}\n\n${input.brief}`, "utf8");
        await runAduPipeline(skillDir, ["auto-plan", briefFile, planFile], 180_000);
        await runAduPipeline(skillDir, ["auto-build", planFile, talkPath, sourceDir], 300_000);
        // One segment is slower but avoids Edge/Playwright screenshot-process crashes seen
        // under the skill's default five-way parallel export on memory-constrained desktops.
        await runAduPipeline(skillDir, ["render", sourceDir, outputFile, "1"], 900_000);
        const imported = await importAduProject(sourceDir, projectDir);
        const assetId = `adu-${imported.sourceHash.slice(0, 16)}`;
        const assetTarget = assertPathInside(projectDir, path.join(projectDir, "assets", `${assetId}.mp4`));
        await mkdir(path.dirname(assetTarget), { recursive: true });
        await cp(outputFile, assetTarget);
        await store.addAsset({ asset: { id: assetId, kind: "video", name: `${path.basename(sourceDir)}.mp4`, relativePath: `assets/${assetId}.mp4`, mimeType: "video/mp4" } });
        const current = await artifacts.load();
        if (!current?.artifact.canvas) throw new DomainError("ARTIFACT_CANVAS_MISSING", "Kanvis 工程缺少画布。");
        const added = await artifacts.addLayer({ baseRevision: current.artifact.editRevision, layer: { id: `adu-video-${imported.sourceHash.slice(0, 16)}`, name: `${String(imported.manifest.sourceName)} · 成片`, kind: "video", assetId, startFrame: 0, durationFrames: current.artifact.canvas.durationFrames, x: 0, y: 0, width: current.artifact.canvas.width, height: current.artifact.canvas.height, rotation: 0, opacity: 1, visible: true, locked: false } });
        sendJson(response, 201, { artifact: added, sourceHash: imported.sourceHash, packageDir: imported.packageDir, outputFile: assetTarget, assetId, jobDir });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/motion-packages/versions") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({ baseRevision: z.number().int().nonnegative(), name: z.string().min(1).max(160), payload: z.string().min(1).max(1_000_000) }).strict().parse(await readJson(request));
        JSON.parse(input.payload);
        const registered = await artifacts.registerMotionPackageVersion(input);
        sendJson(response, 201, { artifact: registered.resolved, versionId: registered.versionId });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/projects/open") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({ projectDir: z.string().min(1).max(2_048) }).strict().parse(await readJson(request));
        const targetDir = await canonicalProjectDir(input.projectDir).catch(() => {
          throw new DomainError("INVALID_PROJECT_DIR", `工程文件夹不存在或无法访问：${path.resolve(input.projectDir)}`);
        });
        const hasProject = await Promise.all([
          stat(path.join(targetDir, "visualhyper.project.json")).then((info) => info.isFile()).catch(() => false),
          stat(path.join(targetDir, "visualhyper.artifact.json")).then((info) => info.isFile()).catch(() => false),
        ]).then((results) => results.some(Boolean));
        if (!hasProject) throw new DomainError("NOT_A_KANVIS_PROJECT", "该目录不是 Kanvis 工程：未找到 visualhyper.project.json 或 visualhyper.artifact.json。只有 MP4 时请作为扁平视频素材导入。");
        const panel = await openPanelForProject({ projectDir: targetDir, uiDir });
        sendJson(response, 200, { projectDir: panel.runtime.projectDir, url: panel.runtime.url, reused: panel.reused });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/artifact") {
        sendJson(response, 200, { artifact: await artifacts.load() });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/preview") {
        sendJson(response, 200, { preview: previews.current() });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/artifact-output") {
        const index = Number(url.searchParams.get("index"));
        if (!Number.isInteger(index) || index < 0 || index > 99) throw new DomainError("INVALID_OUTPUT_INDEX", "Output index must be between 0 and 99.");
        await serveArtifactOutput(request, response, artifacts, index);
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/events") {
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        response.write(`event: connected\ndata: ${JSON.stringify({ instanceId })}\n\n`);
        eventClients.add(response);
        request.on("close", () => eventClients.delete(response));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/operations") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = applyOperationsInputSchema.parse(await readJson(request));
        const project = await store.apply(input);
        if (input.operations.some((operation) => operation.type !== "project.setStatus")) await artifacts.markRenderDirty();
        for (const client of eventClients) client.write(`event: project\ndata: ${JSON.stringify({ revision: project.revision })}\n\n`);
        sendJson(response, 200, project);
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/workflow-prompt") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          workflowId: z.string().min(1).max(64),
          values: z.record(z.string(), z.union([z.string(), z.array(z.string())])),
        }).strict().parse(await readJson(request));
        const registered = await workflows.get(input.workflowId);
        if (!registered) throw new DomainError("WORKFLOW_NOT_FOUND", `Workflow is not registered: ${input.workflowId}`);
        if (!registered.capability.available) throw new DomainError("WORKFLOW_UNAVAILABLE", registered.capability.message);
        sendJson(response, 200, {
          prompt: buildWorkflowPrompt({ manifest: registered.manifest, values: input.values, projectDir }),
        });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/assets/upload") {
        requireLocalWrite(request, new URL(baseUrl).origin);
        const name = url.searchParams.get("name") ?? "untitled";
        const kind = url.searchParams.get("kind") ?? "image";
        const mime = url.searchParams.get("mime") ?? "application/octet-stream";
        if (!["image", "video", "audio"].includes(kind)) throw new DomainError("INVALID_ASSET_KIND", `Asset kind must be image, video, or audio.`);
        if (name.includes("/") || name.includes("\\") || name.includes("..") || name.length > 200) {
          throw new DomainError("INVALID_ASSET_NAME", "Asset name must be a simple file name.");
        }
        const assetId = `asset-${randomUUID()}`;
        const allowedExtensions: Record<string, Set<string>> = {
          image: new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]),
          video: new Set([".mp4", ".mov", ".webm", ".m4v"]),
          audio: new Set([".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac"]),
        };
        const safeExt = path.extname(name).toLowerCase();
        if (!allowedExtensions[kind]?.has(safeExt)) throw new DomainError("INVALID_ASSET_EXTENSION", `Unsupported ${kind} file extension: ${safeExt || "missing"}.`);
        if (mime !== "application/octet-stream" && !mime.toLowerCase().startsWith(`${kind}/`) && !(kind === "video" && mime === "application/quicktime")) {
          throw new DomainError("INVALID_ASSET_MIME", `File MIME type does not match ${kind}.`);
        }
        const safeName = `${assetId}${safeExt}`;
        const assetsDir = assertPathInside(projectDir, path.join(projectDir, "assets"));
        await mkdir(assetsDir, { recursive: true });
        const targetFile = assertPathInside(assetsDir, path.join(assetsDir, safeName));
        const partialFile = assertPathInside(assetsDir, `${targetFile}.part`);
        const writeStream = createWriteStream(partialFile, { flags: "wx" });
        let totalBytes = 0;
        const MAX_UPLOAD = 500 * 1024 * 1024;
        try { await new Promise<void>((resolve, reject) => {
          request.on("data", (chunk: Buffer) => {
            totalBytes += chunk.length;
            if (totalBytes > MAX_UPLOAD) { reject(new DomainError("UPLOAD_TOO_LARGE", `Upload exceeds ${MAX_UPLOAD} bytes.`)); writeStream.destroy(); return; }
            writeStream.write(chunk);
          });
          request.on("end", () => { writeStream.end(() => resolve()); });
          request.on("error", reject);
          writeStream.on("error", reject);
        }); } catch (error) { await unlink(partialFile).catch(() => undefined); throw error; }
        await rename(partialFile, targetFile);
        const info = await stat(targetFile);
        if (!info.isFile() || info.size === 0) {
          await unlink(targetFile).catch(() => undefined);
          throw new DomainError("UPLOAD_EMPTY", "Uploaded file is empty.");
        }
        let durationMs: number | undefined;
        if (kind === "video" || kind === "audio") {
          try {
            const probe = await runCommand("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "json", targetFile], { cwd: projectDir });
            const seconds = probe.exitCode === 0 ? Number(JSON.parse(probe.stdout).format?.duration) : NaN;
            if (!Number.isFinite(seconds) || seconds <= 0) throw new DomainError("MEDIA_DURATION_INVALID", "无法读取媒体时长，请确认文件完整且格式受支持。");
            durationMs = Math.round(seconds * 1000);
          } catch (error) {
            await unlink(targetFile).catch(() => undefined);
            throw error;
          }
        }
        const project = await store.addAsset({ asset: { id: assetId, kind: kind as "image" | "video" | "audio", name, relativePath: `assets/${safeName}`, mimeType: mime, ...(durationMs === undefined ? {} : {durationMs}) } });
        for (const client of eventClients) client.write(`event: project\ndata: ${JSON.stringify({ revision: project.revision })}\n\n`);
        sendJson(response, 201, { asset: { id: assetId, name, kind, relativePath: `assets/${safeName}`, mimeType: mime, ...(durationMs === undefined ? {} : {durationMs}) }, sizeBytes: info.size });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/ai/config") {
        sendJson(response, 200, { config: await getPublicAIRelayConfig() });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/ai/config") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          baseUrl: z.string().max(512),
          apiKey: z.string().max(512).optional(),
          model: z.string().max(160),
          preset: z.string().max(64).optional(),
        }).strict().parse(await readJson(request));
        sendJson(response, 200, { config: await saveAIRelayConfig(input) });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/ai/models") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          baseUrl: z.string().max(512).optional(),
          apiKey: z.string().max(512).optional(),
        }).strict().parse(await readJson(request));
        const res = await fetchRelayModels(input);
        sendJson(response, res.ok ? 200 : 400, res);
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/ai/test") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          baseUrl: z.string().max(512).optional(),
          apiKey: z.string().max(512).optional(),
          model: z.string().max(160).optional(),
        }).strict().parse(await readJson(request));
        const res = await testRelayConnection(input);
        sendJson(response, res.ok ? 200 : 400, res);
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/ai/chat") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          message: z.string().min(1).max(4_000),
          currentFrame: z.number().int().nonnegative().default(0),
          selectedLayerId: z.string().max(128).optional(),
          history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(2_000) })).max(8).optional(),
        }).strict().parse(await readJson(request));
        const resolved = await artifacts.load();
        if (!resolved?.artifact) throw new DomainError("ARTIFACT_NOT_FOUND", "当前工程尚未生成可编辑工程快照。");
        const currentMarkers = await markerStore.load();
        const chatRes = await runAIChatEdit({
          message: input.message,
          artifact: resolved.artifact,
          currentFrame: input.currentFrame,
          markers: currentMarkers,
          ...(input.selectedLayerId ? { selectedLayerId: input.selectedLayerId } : {}),
          ...(input.history ? { historyMessages: input.history } : {}),
        });
        sendJson(response, 200, chatRes);
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/markers") {
        sendJson(response, 200, { markers: await markerStore.load() });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/markers") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          action: z.enum(["upsert", "delete"]).default("upsert"),
          id: z.string().min(1).max(128),
          frame: z.number().int().nonnegative().optional(),
          color: z.enum(MARKER_COLORS).default("yellow"),
          name: z.string().max(120).optional(),
          layerId: z.string().min(1).max(128).optional(),
        }).strict().parse(await readJson(request));
        const markers = input.action === "delete"
          ? await markerStore.remove(input.id)
          : await markerStore.upsert({
              id: input.id,
              frame: input.frame ?? 0,
              color: input.color,
              ...(input.name ? { name: input.name } : {}),
              ...(input.layerId ? { layerId: input.layerId } : {}),
              createdAt: new Date().toISOString(),
            });
        for (const client of eventClients) client.write(`event: markers\ndata: ${JSON.stringify({ count: markers.length })}\n\n`);
        sendJson(response, 200, { markers });
        return;
      }
      if (request.method === "GET" && (url.pathname === "/api/export/fcpxml" || url.pathname === "/api/export/openfilm-html")) {
        const resolved = await artifacts.load();
        if (!resolved?.artifact) throw new DomainError("ARTIFACT_NOT_FOUND", "当前工程尚未生成可编辑工程快照。");
        const project = await store.load();
        const isFcpxml = url.pathname.endsWith("/fcpxml");
        const content = isFcpxml
          ? exportArtifactToFcpxml({
              artifact: resolved.artifact,
              project,
              projectDir,
              markers: await markerStore.load(),
            })
          : exportArtifactToOpenFilmHtml({ artifact: resolved.artifact, project });
        const fileName = isFcpxml ? `${resolved.artifact.artifactId}.fcpxml` : "film.html";
        if (url.searchParams.get("download") === "1") {
          response.writeHead(200, {
            "content-type": isFcpxml ? "application/xml; charset=utf-8" : "text/html; charset=utf-8",
            "content-disposition": `attachment; filename="${encodeURIComponent(fileName)}"`,
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
          });
          response.end(content);
          return;
        }
        sendJson(response, 200, { fileName, content });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/ai-trace") {
        const tracePath = assertPathInside(projectDir, path.join(projectDir, ".visualhyper", "ai-trace.json"));
        let events: unknown[] = [];
        if (existsSync(tracePath)) {
          try {
            const parsed = JSON.parse(await readFile(tracePath, "utf8"));
            if (Array.isArray(parsed)) events = parsed;
          } catch {
            events = [];
          }
        }
        sendJson(response, 200, { events });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/ai-trace") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const payload = z.object({
          code: z.string().min(1).max(128),
          log: z.string().min(1).max(2_000),
          tag: z.string().min(1).max(64),
          color: z.string().max(32).default("#38BDF8"),
          layerId: z.string().max(128).optional(),
          trackId: z.string().max(128).optional(),
          progress: z.number().min(0).max(100).optional(),
        }).strict().parse(await readJson(request));
        const event = { id: `tr-${Date.now().toString(36)}-${randomUUID().slice(0, 4)}`, at: new Date().toISOString(), ...payload };
        const traceDir = assertPathInside(projectDir, path.join(projectDir, ".visualhyper"));
        const tracePath = assertPathInside(traceDir, path.join(traceDir, "ai-trace.json"));
        traceWriteQueue = traceWriteQueue.catch(() => undefined).then(async () => {
          await mkdir(traceDir, { recursive: true });
          let existing: unknown[] = [];
          if (existsSync(tracePath)) {
            try {
              const parsed = JSON.parse(await readFile(tracePath, "utf8"));
              if (Array.isArray(parsed)) existing = parsed;
            } catch {
              existing = [];
            }
          }
          existing.push(event);
          const temp = `${tracePath}.${process.pid}.${Date.now()}.tmp`;
          await writeFile(temp, JSON.stringify(existing.slice(-120), null, 2), { encoding: "utf8", flag: "wx" });
          try {
            await rename(temp, tracePath);
          } catch (error) {
            await unlink(temp).catch(() => undefined);
            throw error;
          }
        });
        await traceWriteQueue;
        for (const client of eventClients) client.write(`event: ai-trace\ndata: ${JSON.stringify(event)}\n\n`);
        sendJson(response, 201, { ok: true, event });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/assets/file") {
        const assetId = url.searchParams.get("id") ?? "";
        const project = await store.load();
        const asset = project.assets.find((item) => item.id === assetId);
        if (!asset) throw new DomainError("ASSET_NOT_FOUND", "Asset was not found.");
        const assetFile = assertPathInside(projectDir, path.join(projectDir, asset.relativePath));
        const mime = asset.mimeType || contentTypes[path.extname(assetFile).toLowerCase()] || "application/octet-stream";
        await streamFileWithRange(request, response, assetFile, mime);
        return;
      }
      if (request.method === "GET" && url.pathname.startsWith("/media/")) {
        const rel = decodeURIComponent(url.pathname.slice(1));
        const mediaRoot = path.join(projectDir, "media");
        const mediaFile = assertPathInside(mediaRoot, path.join(projectDir, rel));
        const mime = contentTypes[path.extname(mediaFile).toLowerCase()] ?? "application/octet-stream";
        await streamFileWithRange(request, response, mediaFile, mime, "no-cache");
        return;
      }
      if (request.method === "GET" && (url.pathname === "/api/showcase/videos" || url.pathname === "/api/showcase/stream")) {
        const showcaseRoots = [
          ...(process.env.KANVIS_SHOWCASE_ROOT?.split(path.delimiter).map((dir) => dir.trim()).filter(Boolean) ?? []),
          path.resolve(projectDir, "outputs"),
          path.resolve(projectDir, "renders"),
        ].filter((dir): dir is string => typeof dir === "string" && dir.length > 0 && existsSync(dir));

        type ShowcaseItem = { id: string; name: string; folder: string; absPath: string; sizeMb: number; mtimeMs: number; aspect: "landscape" | "portrait" };
        const found: ShowcaseItem[] = [];
        for (const rootDir of showcaseRoots) {
          const entries = await readdir(rootDir, { withFileTypes: true }).catch(() => []);
          for (const entry of entries) {
            if (entry.isFile() && entry.name.toLowerCase().endsWith(".mp4")) {
              const absPath = path.join(rootDir, entry.name);
              const info = await stat(absPath).catch(() => null);
              if (info && info.size > 50_000) {
                const isPort = /1080x1920|竖屏|竖版|9x16/i.test(entry.name);
                found.push({
                  id: Buffer.from(absPath, "utf8").toString("base64url"),
                  name: entry.name,
                  folder: path.basename(rootDir),
                  absPath,
                  sizeMb: Number((info.size / 1_048_576).toFixed(1)),
                  mtimeMs: info.mtimeMs,
                  aspect: isPort ? "portrait" : "landscape",
                });
              }
            } else if (entry.isDirectory()) {
              const subDir = path.join(rootDir, entry.name);
              const subEntries = await readdir(subDir, { withFileTypes: true }).catch(() => []);
              for (const sub of subEntries) {
                if (sub.isFile() && sub.name.toLowerCase().endsWith(".mp4")) {
                  const absPath = path.join(subDir, sub.name);
                  const info = await stat(absPath).catch(() => null);
                  if (info && info.size > 50_000) {
                    const isPort = /1080x1920|竖屏|竖版|9x16/i.test(sub.name);
                    found.push({
                      id: Buffer.from(absPath, "utf8").toString("base64url"),
                      name: sub.name,
                      folder: entry.name,
                      absPath,
                      sizeMb: Number((info.size / 1_048_576).toFixed(1)),
                      mtimeMs: info.mtimeMs,
                      aspect: isPort ? "portrait" : "landscape",
                    });
                  }
                }
              }
            }
          }
        }
        found.sort((a, b) => {
          const pri = (name: string) =>
            /宣传V3_数字人动态编排/i.test(name) ? 8
              : /动效工作台V3_50特效全览宣传片/i.test(name) ? 7
              : /50特效与调用教程/i.test(name) ? 6
              : /50大口播高级动效/i.test(name) ? 5
              : /AI自动剪辑过程演示/i.test(name) ? 4
              : /Codex自动剪辑5个Skill|装完这5个Skill.*Codex/i.test(name) ? 3
              : /WorkBuddy操控微信.*横屏/i.test(name) ? 2
              : /WorkBuddy操控微信/i.test(name) ? 1 : 0;
          const aPri = pri(a.name);
          const bPri = pri(b.name);
          if (aPri !== bPri) return bPri - aPri;
          return b.mtimeMs - a.mtimeMs;
        });
        const unique = found.filter((item, idx, arr) => arr.findIndex((x) => x.absPath === item.absPath) === idx).slice(0, 20);

        if (url.pathname === "/api/showcase/videos") {
          sendJson(response, 200, {
            videos: unique.map(({ id, name, folder, sizeMb, aspect }) => ({
              id,
              name,
              folder,
              sizeMb,
              aspect,
              url: `/api/showcase/stream?id=${encodeURIComponent(id)}`,
            })),
          });
          return;
        }

        const reqId = url.searchParams.get("id") ?? "";
        const target = unique.find((item) => item.id === reqId);
        if (!target) throw new DomainError("ASSET_NOT_FOUND", "Showcase video not found.");
        const info = await stat(target.absPath);
        const range = request.headers.range;
        if (range) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(range);
          if (!match) throw new DomainError("INVALID_RANGE", "Invalid media byte range.");
          const start = match[1] ? Number(match[1]) : 0;
          const end = match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
          if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= info.size) {
            response.writeHead(416, { "content-range": `bytes */${info.size}` });
            response.end();
            return;
          }
          response.writeHead(206, {
            "content-type": "video/mp4",
            "content-range": `bytes ${start}-${end}/${info.size}`,
            "accept-ranges": "bytes",
            "content-length": end - start + 1,
            "cache-control": "private, max-age=3600",
          });
          createReadStream(target.absPath, { start, end }).pipe(response);
        } else {
          response.writeHead(200, {
            "content-type": "video/mp4",
            "content-length": info.size,
            "accept-ranges": "bytes",
            "cache-control": "private, max-age=3600",
          });
          createReadStream(target.absPath).pipe(response);
        }
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/showcase/export") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          visualMode: z.enum(["beams", "fusion", "swarm"]).default("beams"),
          speed: z.number().min(0.5).max(4).default(1),
          videoUrl: z.string().max(2_048).default(""),
          durationSec: z.number().min(4).max(60).optional(),
          fps: z.number().int().min(15).max(60).optional(),
          width: z.number().int().min(640).max(3840).optional(),
          height: z.number().int().min(360).max(2160).optional(),
        }).strict().parse(await readJson(request));
        const job = startShowcaseExport({
          baseUrl,
          projectDir,
          ...input,
        });
        sendJson(response, 202, { job });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/showcase/export/status") {
        const jobId = url.searchParams.get("jobId") ?? "";
        const job = getShowcaseExportJob(jobId);
        if (!job) throw new DomainError("JOB_NOT_FOUND", `Showcase export job not found: ${jobId}`);
        sendJson(response, 200, { job });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/showcase/export/file") {
        const name = path.basename(url.searchParams.get("name") ?? "");
        if (!name || !name.toLowerCase().endsWith(".mp4")) {
          throw new DomainError("INVALID_FILE_NAME", "Invalid showcase MP4 file name.");
        }
        const target = assertPathInside(path.join(projectDir, "renders"), path.join(projectDir, "renders", name));
        const info = await stat(target);
        response.writeHead(200, {
          "content-type": "video/mp4",
          "content-length": info.size,
          "content-disposition": `attachment; filename="${encodeURIComponent(name)}"`,
          "cache-control": "no-store",
        });
        createReadStream(target).pipe(response);
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/render") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          quality: z.enum(["draft", "standard", "high"]).default("standard"),
          format: z.enum(["mp4", "webm", "gif", "prores", "webm-alpha", "prores-alpha"]).default("mp4"),
        }).strict().parse(await readJson(request));
        const job = await renderJobs.start(input.quality, input.format);
        sendJson(response, 202, { job });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/preview") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        await readJson(request);
        const resolved = await artifacts.load();
        if (!resolved?.artifact.capabilities.preview) throw new DomainError("PREVIEW_UNAVAILABLE", "This video project does not support preview.");
        sendJson(response, 200, { preview: await previews.start(resolved.engineProjectDir) });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/artifact/parameter") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          baseRevision: z.number().int().nonnegative(),
          parameterId: z.string().min(1),
          value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
        }).strict().parse(await readJson(request));
        sendJson(response, 200, { artifact: await artifacts.updateParameter(input) });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/artifact/quality-ignore") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          baseRevision: z.number().int().nonnegative(),
          issueKey: z.string().min(1).max(256),
          ignored: z.boolean(),
        }).strict().parse(await readJson(request));
        sendJson(response, 200, { artifact: await artifacts.setQualityIssueIgnored(input) });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/artifact/layer") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          baseRevision: z.number().int().nonnegative(),
          layerId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/),
          patch: editableLayerPatchSchema,
        }).strict().parse(await readJson(request));
        const artifact = await artifacts.updateLayer(input);
        const engineHtmlPatched = await artifacts.synchronizeGeneratedOverlay(await store.load());
        sendJson(response, 200, { artifact: { ...artifact, engineHtmlPatched: artifact.engineHtmlPatched || engineHtmlPatched } });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/artifact/layer/split") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          baseRevision: z.number().int().nonnegative(),
          layerId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/),
          splitFrame: z.number().int().nonnegative(),
        }).strict().parse(await readJson(request));
        const artifact = await artifacts.splitLayer(input);
        const engineHtmlPatched = await artifacts.synchronizeGeneratedOverlay(await store.load());
        sendJson(response, 200, { artifact: { ...artifact, engineHtmlPatched: artifact.engineHtmlPatched || engineHtmlPatched } });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/artifact/layer/delete") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          baseRevision: z.number().int().nonnegative(),
          layerId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/),
        }).strict().parse(await readJson(request));
        const artifact = await artifacts.deleteLayer(input);
        const engineHtmlPatched = await artifacts.synchronizeGeneratedOverlay(await store.load());
        sendJson(response, 200, { artifact: { ...artifact, engineHtmlPatched: artifact.engineHtmlPatched || engineHtmlPatched } });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/artifact/layers") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          baseRevision: z.number().int().nonnegative(),
          layer: z.object({
            id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/),
            name: z.string().min(1).max(160).optional(),
            kind: z.enum(["video", "audio", "image", "text", "caption", "shape", "motion-graphic", "motion-component"]),
            assetId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/).optional(),
            text: z.string().max(20_000).optional(),
            textStyle: z.object({
              fontFamily: z.string().min(1).max(200).optional(),
              fontSize: z.number().finite().min(8).max(400).optional(),
              fontWeight: z.number().int().min(100).max(900).optional(),
              color: z.string().min(1).max(64).optional(),
              backgroundColor: z.string().min(1).max(64).optional(),
              textAlign: z.enum(["left", "center", "right"]).optional(),
            }).strict().optional(),
            startFrame: z.number().int().nonnegative(),
            durationFrames: z.number().int().positive(),
            x: z.number().finite(),
            y: z.number().finite(),
            width: z.number().finite().nonnegative(),
            height: z.number().finite().nonnegative(),
            rotation: z.number().finite(),
            opacity: z.number().finite().min(0).max(1),
            visible: z.boolean(),
            locked: z.boolean(),
            componentId: z.string().min(1).max(80).optional(),
            motionProps: z.record(z.string(), z.unknown()).optional(),
            backgroundOpacity: z.number().finite().min(0).max(1).optional(),
          }).strict(),
        }).strict().parse(await readJson(request));
        const artifact = await artifacts.addLayer(input);
        const engineHtmlPatched = await artifacts.synchronizeGeneratedOverlay(await store.load());
        sendJson(response, 200, { artifact: { ...artifact, engineHtmlPatched: artifact.engineHtmlPatched || engineHtmlPatched } });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/artifact/batch") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({
          baseRevision: z.number().int().nonnegative(),
          label: z.string().min(1).max(200).optional(),
          operations: z.array(artifactBatchOperationSchema).min(1).max(100),
        }).strict().parse(await readJson(request));
        const artifact = await artifacts.applyBatch(input);
        const engineHtmlPatched = await artifacts.synchronizeGeneratedOverlay(await store.load());
        sendJson(response, 200, { artifact: { ...artifact, engineHtmlPatched: artifact.engineHtmlPatched || engineHtmlPatched } });
        return;
      }
      if (request.method === "POST" && (url.pathname === "/api/artifact/undo" || url.pathname === "/api/artifact/redo")) {
        requireJsonWrite(request, new URL(baseUrl).origin);
        await readJson(request);
        const artifact = url.pathname.endsWith("undo") ? await artifacts.undoEdit() : await artifacts.redoEdit();
        const engineHtmlPatched = await artifacts.synchronizeGeneratedOverlay(await store.load());
        sendJson(response, 200, { artifact: { ...artifact, engineHtmlPatched: artifact.engineHtmlPatched || engineHtmlPatched } });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/render/cancel") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const input = z.object({ jobId: z.string().min(1) }).strict().parse(await readJson(request));
        const canceled = await renderJobs.cancel(input.jobId);
        if (!canceled) throw new DomainError("JOB_NOT_RUNNING", `Render job is not running: ${input.jobId}`);
        sendJson(response, 202, { canceled: true, jobId: input.jobId });
        return;
      }
      if (request.method === "POST" && (url.pathname === "/api/undo" || url.pathname === "/api/redo")) {
        requireJsonWrite(request, new URL(baseUrl).origin);
        await readJson(request);
        const project = url.pathname.endsWith("undo") ? await store.undo() : await store.redo();
        await artifacts.markRenderDirty();
        for (const client of eventClients) client.write(`event: project\ndata: ${JSON.stringify({ revision: project.revision })}\n\n`);
        sendJson(response, 200, project);
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/shutdown") {
        requireJsonWrite(request, new URL(baseUrl).origin);
        const body = await readJson(request) as { instanceId?: string };
        if (body.instanceId !== instanceId) throw new DomainError("INSTANCE_CHANGED", "Server instance changed; refresh status before stopping it.");
        sendJson(response, 200, { ok: true });
        setTimeout(() => server.close(), 25);
        return;
      }
      if (request.method === "GET") {
        await serveStatic(response, uiDir, url.pathname);
        return;
      }
      sendJson(response, 405, { error: "Method not allowed" });
    } catch (error) {
      const status = error instanceof RevisionConflictError ? 409
        : error instanceof DomainError && error.code === "REQUEST_TOO_LARGE" ? 413
          : error instanceof DomainError && error.code === "UNSUPPORTED_MEDIA_TYPE" ? 415
            : error instanceof DomainError && ["INVALID_ORIGIN", "INVALID_FETCH_SITE"].includes(error.code) ? 403
              : 400;
      sendJson(response, status, {
        error: error instanceof Error ? error.message : "Unknown server error",
        code: error instanceof DomainError ? error.code : "BAD_REQUEST",
      });
    }
  });

  // When no port is provided, bind to port 0 and let the OS pick a free port.
  // This lets multiple Kanvis Studio panels run side-by-side (one per project)
  // without EADDRINUSE collisions on the previously hard-coded 3000.
  // The actual port is read back from server.address() below and persisted
  // into runtime.json, so callers (MCP tool, UI, Codex Browser) still resolve
  // the correct URL for each project instance.
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  await artifactWatcher.start();
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Kanvis Studio server did not receive a TCP address.");
  baseUrl = `http://127.0.0.1:${address.port}/`;
  const runtime: PanelRuntime = {
    pid: process.pid,
    instanceId,
    projectDir,
    projectFile: store.projectFile,
    url: baseUrl,
    startedAt: new Date().toISOString(),
  };
  await writeRuntime(runtime);

  const close = async (): Promise<void> => {
    artifactWatcher.stop();
    await previews.stop();
    for (const client of eventClients) client.end();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await clearRuntime(projectDir, instanceId);
    localPanels.delete(projectDir);
  };
  const handle: PanelHandle = { runtime, reused: false, close };
  server.once("close", () => {
    artifactWatcher.stop();
    void previews.stop();
    void clearRuntime(projectDir, instanceId);
    localPanels.delete(projectDir);
  });
  localPanels.set(projectDir, handle);
  return handle;
}

export async function openPanelForProject(options: { projectDir: string; port?: number; uiDir?: string }): Promise<PanelHandle> {
  const projectDir = await canonicalProjectDir(options.projectDir);
  const local = localPanels.get(projectDir);
  if (local) return { ...local, reused: true };
  const runtime = await readRuntime(projectDir);
  if (runtime && await probeRuntime(runtime)) {
    return { runtime, reused: true, close: async () => { await stopPanelForProject(projectDir); } };
  }
  if (runtime) await clearRuntime(projectDir, runtime.instanceId);
  return startPanelServer({ ...options, projectDir });
}

export async function getPanelStatus(projectDirInput: string): Promise<PanelRuntime | null> {
  const projectDir = await canonicalProjectDir(projectDirInput);
  const runtime = await readRuntime(projectDir);
  if (!runtime) return null;
  if (await probeRuntime(runtime)) return runtime;
  await clearRuntime(projectDir, runtime.instanceId);
  return null;
}

export async function stopPanelForProject(projectDirInput: string): Promise<boolean> {
  const projectDir = await canonicalProjectDir(projectDirInput);
  const local = localPanels.get(projectDir);
  if (local) {
    await local.close();
    return true;
  }
  const runtime = await readRuntime(projectDir);
  if (!runtime || !await probeRuntime(runtime)) {
    if (runtime) await clearRuntime(projectDir, runtime.instanceId);
    return false;
  }
  const response = await fetch(new URL("/api/shutdown", runtime.url), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ instanceId: runtime.instanceId }),
  });
  if (!response.ok) throw new Error(`Kanvis Studio shutdown failed with ${response.status}.`);
  await clearRuntime(projectDir, runtime.instanceId);
  return true;
}
