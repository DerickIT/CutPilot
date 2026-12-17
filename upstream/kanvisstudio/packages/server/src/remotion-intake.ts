// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT

import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";

import { DomainError } from "@visualhyper/core";

export type RemotionImportLevel = "native" | "hosted" | "media";
export type RemotionInspection = {
  sourceName: string;
  sourceHash: string;
  packageVersion?: string;
  components: Array<{ id: string; durationInFrames?: number; fps?: number; width?: number; height?: number }>;
  entryPoints: string[];
  level: RemotionImportLevel;
  blockers: string[];
  warnings: string[];
  canRegister: boolean;
  nextStep: string;
  protocolComponents: RemotionProtocolComponent[];
  protocolTimeline: RemotionProtocolTimelineItem[];
};

export type RemotionProtocolComponent = { id: string; name: string; description?: string; category?: string; durationInFrames?: number; sourceFile?: string; componentName?: string; bounds?: { x: number; y: number; width: number; height: number }; defaultPosition?: { x: number; y: number; scale: number }; defaultProps: Record<string, unknown>; propsSchema: Record<string, Record<string, unknown>> };
export type RemotionProtocolTimelineItem = { componentId: string; startFrame: number; durationInFrames: number; position?: { x: number; y: number; scale: number }; backgroundOpacity?: number; props?: Record<string, unknown> };

const MAX_FILES = 240;
const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".css", ".json"]);
const BLOCKERS: Array<[RegExp, string]> = [
  [/\buse(State|Reducer)\s*\(/, "检测到 React 状态钩子，不能无损转为原生 HyperFrames 组件。"],
  [/\buseEffect\s*\(/, "检测到副作用钩子，需要隔离运行或先改造成纯帧函数。"],
  [/\b(delayRender|continueRender)\b/, "检测到异步 Remotion 渲染门控，需要隔离运行。"],
  [/from\s+["'](?:@mui|@chakra-ui|antd|@radix-ui|@nextui)[^"']*["']/, "检测到通用 UI 组件库，不能直接转译为画布动效。"],
];
const MEDIA_ONLY: Array<[RegExp, string]> = [
  [/\b(fetch|XMLHttpRequest|WebSocket)\s*\(/, "检测到网络访问，导入后必须离线打包或渲染为媒体。"],
  [/\b(setInterval|setTimeout|requestAnimationFrame)\s*\(/, "检测到墙钟时间循环，不能保证逐帧可复现。"],
];

async function sourceFiles(root: string): Promise<string[]> {
  const result: string[] = [];
  async function visit(directory: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "dist") continue;
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(target);
      else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        result.push(target);
        if (result.length > MAX_FILES) throw new DomainError("REMOTION_SOURCE_TOO_LARGE", `Remotion source contains more than ${MAX_FILES} source files.`);
      }
    }
  }
  await visit(root);
  return result;
}

function compositionValue(tag: string, name: string): number | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*\\{\\s*(\\d+(?:\\.\\d+)?)\\s*\\}`).exec(tag);
  return match ? Number(match[1]) : undefined;
}

function inspectCompositions(source: string): RemotionInspection["components"] {
  const components: RemotionInspection["components"] = [];
  const tags = source.match(/<Composition\b[^>]*>/g) ?? [];
  for (const tag of tags) {
    const id = /\bid\s*=\s*["']([^"']+)["']/.exec(tag)?.[1];
    if (!id || !/^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(id)) continue;
    const durationInFrames = compositionValue(tag, "durationInFrames");
    const fps = compositionValue(tag, "fps");
    const width = compositionValue(tag, "width");
    const height = compositionValue(tag, "height");
    components.push({ id, ...(durationInFrames === undefined ? {} : { durationInFrames }), ...(fps === undefined ? {} : { fps }), ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }) });
  }
  return components;
}

function staticValue(node: ts.Expression): unknown {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) return -Number(node.operand.text);
  if (ts.isArrayLiteralExpression(node)) return node.elements.map((entry) => ts.isExpression(entry) ? staticValue(entry) : undefined);
  if (ts.isObjectLiteralExpression(node)) {
    const result: Record<string, unknown> = {};
    for (const property of node.properties) {
      if (!ts.isPropertyAssignment(property)) continue;
      const name = ts.isIdentifier(property.name) || ts.isStringLiteral(property.name) || ts.isNumericLiteral(property.name) ? property.name.text : undefined;
      if (name) result[name] = staticValue(property.initializer);
    }
    return result;
  }
  return undefined;
}

function protocolArray(source: string, variableName: string, sourceFile = "motion-package.tsx"): unknown[] {
  const file = ts.createSourceFile("motion-package.tsx", source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const result: unknown[] = [];
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === variableName && declaration.initializer && ts.isArrayLiteralExpression(declaration.initializer)) {
        const value = staticValue(declaration.initializer);
        if (Array.isArray(value)) {
          for (const [index, item] of value.entries()) {
            if (variableName === "MOTION_COMPONENTS" && item && typeof item === "object" && !Array.isArray(item)) {
              const element = declaration.initializer.elements[index];
              const component = element && ts.isObjectLiteralExpression(element) ? element.properties.find((property) => ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) && property.name.text === "component") : undefined;
              const componentName = component && ts.isPropertyAssignment(component) && ts.isIdentifier(component.initializer) ? component.initializer.text : undefined;
              result.push({ ...(item as Record<string, unknown>), __sourceFile: sourceFile, ...(componentName ? { __componentName: componentName } : {}) });
            } else result.push(item);
          }
        }
      }
    }
  }
  return result;
}

function asRecord(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }

function inspectMotionProtocol(source: string, sourceFile = "motion-package.tsx"): { protocolComponents: RemotionProtocolComponent[]; protocolTimeline: RemotionProtocolTimelineItem[] } {
  const ids = new Set<string>();
  const protocolComponents = protocolArray(source, "MOTION_COMPONENTS", sourceFile).flatMap((raw): RemotionProtocolComponent[] => {
    const item = asRecord(raw);
    const id = typeof item.id === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(item.id) ? item.id : "";
    if (!id || ids.has(id)) return [];
    ids.add(id);
    const bounds = asRecord(item.bounds); const position = asRecord(item.defaultPosition);
    return [{ id, name: typeof item.name === "string" ? item.name : id, ...(typeof item.description === "string" ? { description: item.description } : {}), ...(typeof item.category === "string" ? { category: item.category } : {}), ...(typeof item.durationInFrames === "number" ? { durationInFrames: Math.max(1, Math.round(item.durationInFrames)) } : {}), ...(typeof item.__sourceFile === "string" ? { sourceFile: item.__sourceFile } : {}), ...(typeof item.__componentName === "string" ? { componentName: item.__componentName } : {}), bounds: { x: Number(bounds.x ?? 0), y: Number(bounds.y ?? 0), width: Math.max(1, Number(bounds.width ?? 640)), height: Math.max(1, Number(bounds.height ?? 360)) }, defaultPosition: { x: Number(position.x ?? 0), y: Number(position.y ?? 0), scale: Math.max(.01, Number(position.scale ?? 1)) }, defaultProps: asRecord(item.defaultProps), propsSchema: asRecord(item.propsSchema) as Record<string, Record<string, unknown>> }];
  });
  const protocolTimeline = protocolArray(source, "MOTION_TIMELINE").flatMap((raw): RemotionProtocolTimelineItem[] => {
    const item = asRecord(raw); if (typeof item.componentId !== "string" || !ids.has(item.componentId)) return [];
    const position = asRecord(item.position); const props = asRecord(item.props);
    return [{ componentId: item.componentId, startFrame: Math.max(0, Math.round(Number(item.startFrame ?? 0))), durationInFrames: Math.max(1, Math.round(Number(item.durationInFrames ?? protocolComponents.find((entry) => entry.id === item.componentId)?.durationInFrames ?? 90))), ...(Object.keys(position).length ? { position: { x: Number(position.x ?? 0), y: Number(position.y ?? 0), scale: Math.max(.01, Number(position.scale ?? 1)) } } : {}), ...(typeof item.backgroundOpacity === "number" ? { backgroundOpacity: Math.max(0, Math.min(1, item.backgroundOpacity)) } : {}), ...(Object.keys(props).length ? { props } : {}) }];
  });
  return { protocolComponents, protocolTimeline };
}

/** Read-only Remotion source inspection. Never imports, executes, bundles, or evaluates user code. */
export async function inspectRemotionProject(sourceDir: string): Promise<RemotionInspection> {
  const info = await stat(sourceDir).catch(() => null);
  if (!info?.isDirectory()) throw new DomainError("REMOTION_SOURCE_NOT_FOUND", "Remotion 工程目录不存在或不可访问。");
  const files = await sourceFiles(sourceDir);
  const chunks: string[] = [];
  let bytes = 0;
  for (const file of files) {
    const data = await readFile(file, "utf8");
    bytes += Buffer.byteLength(data);
    if (bytes > MAX_SOURCE_BYTES) throw new DomainError("REMOTION_SOURCE_TOO_LARGE", "Remotion 源码超过 5MB 安全检查上限。");
    chunks.push(`\n/* ${path.relative(sourceDir, file)} */\n${data}`);
  }
  const source = chunks.join("\n");
  const entryPoints = files.filter((file, index) => chunks[index]?.includes("registerRoot(")).map((file) => path.relative(sourceDir, file).split(path.sep).join("/"));
  const blockers = BLOCKERS.filter(([pattern]) => pattern.test(source)).map(([, message]) => message);
  const mediaOnly = MEDIA_ONLY.filter(([pattern]) => pattern.test(source)).map(([, message]) => message);
  const packageJson: { dependencies?: Record<string, string> } = await readFile(path.join(sourceDir, "package.json"), "utf8").then((value) => JSON.parse(value) as { dependencies?: Record<string, string> }).catch(() => ({}));
  const packageVersion = packageJson.dependencies?.remotion;
  const components = inspectCompositions(source);
  const protocolParts = chunks.map((chunk, index) => inspectMotionProtocol(chunk, path.relative(sourceDir, files[index]!).split(path.sep).join("/")));
  const protocolComponents = [...new Map(protocolParts.flatMap((part) => part.protocolComponents).map((item) => [item.id, item])).values()];
  const protocolTimeline = protocolParts.flatMap((part) => part.protocolTimeline).filter((item) => protocolComponents.some((component) => component.id === item.componentId));
  const protocol = { protocolComponents, protocolTimeline };
  const level: RemotionImportLevel = mediaOnly.length ? "media" : blockers.length ? "hosted" : "native";
  const warnings = [
    ...(packageVersion ? [] : ["未在 package.json 中发现 remotion 依赖。"]),
    ...(components.length ? [] : ["未发现 <Composition>；可作为单组件包进入隔离构建流程。"]),
  ];
  return {
    sourceName: path.basename(sourceDir),
    sourceHash: createHash("sha256").update(source).digest("hex").slice(0, 16),
    ...(packageVersion === undefined ? {} : { packageVersion }),
    components,
    entryPoints,
    level,
    blockers: [...blockers, ...mediaOnly],
    warnings,
    canRegister: protocol.protocolComponents.length > 0 || level !== "media",
    ...protocol,
    nextStep: level === "native"
      ? "可进入原生转译：将纯组件、参数和时间线映射为 HyperFrames 子合成。"
      : level === "hosted"
      ? "可进入隔离运行适配器：Kanvis 控制时间、位置和公开参数，组件像素保持 Remotion 运行时渲染。"
      : "请先离线渲染为视频或帧序列，再作为媒体轨道导入。",
  };
}
