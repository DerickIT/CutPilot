// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { editableLayerPatchSchema, type EditableLayer, type TimelineMarker, type VisualArtifact } from "@visualhyper/core";
import { z } from "zod";

export const aiRelayConfigFileSchema = z.object({
  baseUrl: z.string().trim().max(512).default(""),
  apiKey: z.string().trim().max(512).default(""),
  model: z.string().trim().max(160).default(""),
  preset: z.string().trim().max(64).default("custom"),
  updatedAt: z.string().optional(),
});

export type StoredAIRelayConfig = z.infer<typeof aiRelayConfigFileSchema>;

export type PublicAIRelayConfig = {
  baseUrl: string;
  model: string;
  preset: string;
  hasApiKey: boolean;
  apiKeyPreview: string;
  source: "saved" | "env" | "none";
};

export type ResolvedAIRelayConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
  preset: string;
  source: "saved" | "env" | "none";
};

export type AIChatAction =
  | { type: "update_layer"; layerId: string; patch: Record<string, unknown> }
  | { type: "select_layer"; layerId: string }
  | { type: "seek"; seconds: number }
  | { type: "split_layer"; layerId: string; seconds?: number | undefined }
  | { type: "delete_layer"; layerId: string }
  | { type: "play" }
  | { type: "pause" }
  | { type: "undo" }
  | { type: "redo" };

function configFilePath(): string {
  return path.join(os.homedir(), ".kanvis", "ai-config.json");
}

export function normalizeRelayBaseUrl(raw: string): string {
  let clean = raw.trim().replace(/\/+$/, "");
  if (!clean) return "";
  clean = clean.replace(/\/chat\/completions$/i, "");
  return clean;
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}****`;
  return `${trimmed.slice(0, 5)}••••${trimmed.slice(-4)}`;
}

async function readStoredConfig(): Promise<StoredAIRelayConfig | null> {
  try {
    const raw = await readFile(configFilePath(), "utf8");
    return aiRelayConfigFileSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

export async function resolveAIRelayConfig(): Promise<ResolvedAIRelayConfig> {
  const stored = await readStoredConfig();
  const envBase = normalizeRelayBaseUrl(process.env.KANVIS_AI_BASE_URL ?? "");
  const envKey = (process.env.KANVIS_AI_API_KEY ?? "").trim();
  const envModel = (process.env.KANVIS_AI_MODEL ?? "").trim();

  if (stored && (stored.baseUrl || stored.apiKey || stored.model)) {
    return {
      baseUrl: normalizeRelayBaseUrl(stored.baseUrl) || envBase,
      apiKey: stored.apiKey || envKey,
      model: stored.model || envModel,
      preset: stored.preset || "custom",
      source: "saved",
    };
  }
  if (envBase || envKey || envModel) {
    return {
      baseUrl: envBase,
      apiKey: envKey,
      model: envModel,
      preset: "env",
      source: "env",
    };
  }
  return { baseUrl: "", apiKey: "", model: "", preset: "custom", source: "none" };
}

export async function getPublicAIRelayConfig(): Promise<PublicAIRelayConfig> {
  const resolved = await resolveAIRelayConfig();
  return {
    baseUrl: resolved.baseUrl,
    model: resolved.model,
    preset: resolved.preset,
    hasApiKey: Boolean(resolved.apiKey),
    apiKeyPreview: maskApiKey(resolved.apiKey),
    source: resolved.source,
  };
}

export async function saveAIRelayConfig(input: {
  baseUrl: string;
  apiKey?: string | undefined;
  model: string;
  preset?: string | undefined;
}): Promise<PublicAIRelayConfig> {
  const existing = await resolveAIRelayConfig();
  const nextBaseUrl = normalizeRelayBaseUrl(input.baseUrl);
  const nextModel = input.model.trim();
  const incomingKey = (input.apiKey ?? "").trim();
  const nextKey = incomingKey === "__CLEAR__" ? "" : incomingKey ? incomingKey : existing.apiKey;
  const payload: StoredAIRelayConfig = {
    baseUrl: nextBaseUrl,
    apiKey: nextKey,
    model: nextModel,
    preset: (input.preset ?? existing.preset ?? "custom").trim() || "custom",
    updatedAt: new Date().toISOString(),
  };

  const target = configFilePath();
  await mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(temp, target);
  await chmod(target, 0o600).catch(() => undefined);
  return getPublicAIRelayConfig();
}

function buildHeaders(apiKey: string): Record<string, string> {
  return {
    "content-type": "application/json",
    authorization: `Bearer ${apiKey}`,
  };
}

function validateRelayBaseUrl(rawUrl: string): { ok: true; url: string } | { ok: false; message: string } {
  const clean = normalizeRelayBaseUrl(rawUrl);
  if (!clean) return { ok: false, message: "请先填写中转站 Base URL" };
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    return { ok: false, message: "中转站 Base URL 格式无效" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, message: "中转站 Base URL 仅支持 http/https 协议" };
  }
  const host = parsed.hostname.toLowerCase();
  const isLocalHost = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (parsed.protocol === "http:" && !isLocalHost) {
    return { ok: false, message: "非本地中转站必须使用 HTTPS 协议，避免 API Key 明文传输" };
  }
  if (host === "169.254.169.254" || host === "metadata.google.internal") {
    return { ok: false, message: "禁止访问云元数据地址" };
  }
  return { ok: true, url: clean };
}

function resolveOverrideCredentials(
  saved: ResolvedAIRelayConfig,
  override?: { baseUrl?: string | undefined; apiKey?: string | undefined },
): { baseUrl: string; apiKey: string; error?: string } {
  const overrideBase = normalizeRelayBaseUrl(override?.baseUrl ?? "");
  const effectiveBase = overrideBase || saved.baseUrl;
  const baseChanged = Boolean(overrideBase && saved.baseUrl && overrideBase !== saved.baseUrl);
  const incomingKey = (override?.apiKey ?? "").trim();
  if (baseChanged && !incomingKey) {
    return {
      baseUrl: effectiveBase,
      apiKey: "",
      error: "更改中转站 Base URL 时必须重新输入对应的 API Key（为防凭据泄露，不会复用原站点的已存 Key）",
    };
  }
  const urlCheck = validateRelayBaseUrl(effectiveBase);
  if (!urlCheck.ok) {
    return { baseUrl: "", apiKey: "", error: urlCheck.message };
  }
  return {
    baseUrl: urlCheck.url,
    apiKey: (incomingKey || saved.apiKey).trim(),
  };
}

export async function fetchRelayModels(
  override?: { baseUrl?: string | undefined; apiKey?: string | undefined },
  fetcher: typeof fetch = fetch,
): Promise<{ ok: boolean; models: string[]; message?: string }> {
  const saved = await resolveAIRelayConfig();
  const { baseUrl, apiKey, error } = resolveOverrideCredentials(saved, override);
  if (error) {
    return { ok: false, models: [], message: error };
  }
  if (!baseUrl || !apiKey) {
    return { ok: false, models: [], message: "请先填写中转站 Base URL 和 API Key" };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    const res = await fetcher(`${baseUrl}/models`, {
      method: "GET",
      headers: { authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return { ok: false, models: [], message: `拉取模型失败 (${res.status}) ${errText.slice(0, 120)}` };
    }
    const json = await res.json() as { data?: Array<{ id?: string }> };
    const models = (json.data ?? [])
      .map((item) => item?.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0)
      .sort((a, b) => a.localeCompare(b));
    return { ok: true, models };
  } catch (error) {
    return { ok: false, models: [], message: error instanceof Error ? error.message : "连接中转站失败" };
  }
}

export async function testRelayConnection(
  override?: { baseUrl?: string | undefined; apiKey?: string | undefined; model?: string | undefined },
  fetcher: typeof fetch = fetch,
): Promise<{ ok: boolean; latencyMs: number; model: string; message: string }> {
  const saved = await resolveAIRelayConfig();
  const { baseUrl, apiKey, error } = resolveOverrideCredentials(saved, override);
  const model = (override?.model?.trim() || saved.model).trim();
  if (error) {
    return { ok: false, latencyMs: 0, model, message: error };
  }
  if (!baseUrl || !apiKey || !model) {
    return { ok: false, latencyMs: 0, model, message: "请完整填写 Base URL、API Key 与模型名称" };
  }
  const started = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18_000);
    const res = await fetcher(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: buildHeaders(apiKey),
      signal: controller.signal,
      body: JSON.stringify({
        model,
        max_tokens: 16,
        temperature: 0,
        messages: [{ role: "user", content: "Reply with OK only." }],
      }),
    }).finally(() => clearTimeout(timer));
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return { ok: false, latencyMs, model, message: `中转站返回 ${res.status}: ${errText.slice(0, 160)}` };
    }
    const data = await res.json() as { choices?: Array<{ message?: { content?: string } }>; model?: string };
    const content = data.choices?.[0]?.message?.content?.trim() || "OK";
    return {
      ok: true,
      latencyMs,
      model: data.model || model,
      message: `连接成功 (${latencyMs}ms · ${data.model || model}): ${content.slice(0, 40)}`,
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      model,
      message: `请求异常：${error instanceof Error ? error.message : "未知错误"}`,
    };
  }
}

const aiActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("update_layer"), layerId: z.string().min(1).max(128), patch: z.record(z.string(), z.unknown()) }),
  z.object({ type: z.literal("select_layer"), layerId: z.string().min(1).max(128) }),
  z.object({ type: z.literal("seek"), seconds: z.number().finite().min(0) }),
  z.object({ type: z.literal("split_layer"), layerId: z.string().min(1).max(128), seconds: z.number().finite().min(0).optional() }),
  z.object({ type: z.literal("delete_layer"), layerId: z.string().min(1).max(128) }),
  z.object({ type: z.literal("play") }),
  z.object({ type: z.literal("pause") }),
  z.object({ type: z.literal("undo") }),
  z.object({ type: z.literal("redo") }),
]);

const aiResponseSchema = z.object({
  reply: z.string().min(1).max(600),
  actions: z.array(aiActionSchema).max(12).default([]),
});

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)?.[1];
  const target = (fenced ?? trimmed).trim();
  const start = target.indexOf("{");
  const end = target.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return JSON.parse(target.slice(start, end + 1));
  }
  return JSON.parse(target);
}

const FONT_GUIDE = [
  { name: "思源黑体 (默认)", value: '"KanvisSans", "Noto Sans SC", "Microsoft YaHei UI", sans-serif' },
  { name: "微软雅黑", value: '"KanvisYaHei", "Microsoft YaHei", sans-serif' },
  { name: "力量重黑 (大标题)", value: '"KanvisImpact", "Impact", "Bahnschrift", "SimHei", sans-serif' },
  { name: "人文楷体", value: '"KanvisKai", "KaiTi", "STKaiti", serif' },
  { name: "古典宋体", value: '"KanvisSong", "SimSun", "NSimSun", serif' },
  { name: "仿宋刻本", value: '"KanvisFang", "FangSong", "STFangsong", serif' },
  { name: "等线纤巧", value: '"KanvisDeng", "DengXian", "Microsoft YaHei Light", sans-serif' },
  { name: "极客代码等宽", value: '"KanvisMono", "Consolas", "Bahnschrift", "SimHei", monospace' },
];

export async function runAIChatEdit(input: {
  message: string;
  artifact: VisualArtifact;
  currentFrame: number;
  selectedLayerId?: string;
  markers?: TimelineMarker[];
  historyMessages?: Array<{ role: "user" | "assistant"; text: string }>;
}, fetcher: typeof fetch = fetch): Promise<{
  ok: boolean;
  needsConfig?: boolean;
  reply: string;
  model?: string;
  latencyMs?: number;
  actions: AIChatAction[];
}> {
  const cfg = await resolveAIRelayConfig();
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.model) {
    return {
      ok: false,
      needsConfig: true,
      reply: "尚未配置 API 中转站。请先填入中转站地址（Base URL）、令牌（API Key）和模型名称。",
      actions: [],
    };
  }

  const fps = Math.max(1, input.artifact.canvas?.fps ?? 30);
  const visibleLayers = input.artifact.editableLayers.filter((l) => !l.deleted);
  const layerMap = new Map<string, EditableLayer>(visibleLayers.map((l) => [l.id, l]));
  const selectedLayer = (input.selectedLayerId ? layerMap.get(input.selectedLayerId) : undefined)
    ?? visibleLayers.find((l) => input.currentFrame >= l.startFrame && input.currentFrame < l.startFrame + l.durationFrames);

  const compactTimeline = visibleLayers.map((l) => ({
    id: l.id,
    name: l.name,
    kind: l.kind,
    startSec: Number((l.startFrame / fps).toFixed(2)),
    endSec: Number(((l.startFrame + l.durationFrames) / fps).toFixed(2)),
    ...(l.text ? { text: l.text.slice(0, 60) } : {}),
  }));

  const selectedDetail = selectedLayer ? {
    id: selectedLayer.id,
    name: selectedLayer.name,
    kind: selectedLayer.kind,
    startSec: Number((selectedLayer.startFrame / fps).toFixed(2)),
    durationSec: Number((selectedLayer.durationFrames / fps).toFixed(2)),
    x: selectedLayer.x,
    y: selectedLayer.y,
    width: selectedLayer.width,
    height: selectedLayer.height,
    rotation: selectedLayer.rotation,
    opacity: selectedLayer.opacity,
    visible: selectedLayer.visible,
    text: selectedLayer.text,
    textStyle: selectedLayer.textStyle,
    allowedEdits: selectedLayer.allowedEdits,
    ...(selectedLayer.motionProps ? { motionProps: selectedLayer.motionProps } : {}),
  } : null;

  const systemPrompt = [
    "你是 Kanvis Studio 视频剪辑工作台的 AI 剪辑执行助手。",
    "你的任务：把用户的自然语言剪辑要求，准确转换成严格可执行的 JSON 操作指令。",
    "输出格式必须是一个纯 JSON 对象（不要输出多余解释或 markdown 之外的正文）：",
    '{"reply":"简洁中文执行说明","actions":[...]}',
    "",
    "允许的 actions 类型：",
    '1) {"type":"update_layer","layerId":"图层id","patch":{...}}',
    "   patch 支持的字段：x, y, width, height, rotation, opacity(0-1), visible(bool), startFrame(int), durationFrames(int>0), text(string), borderRadius(string),",
    '   textStyle: {"fontFamily":"...","fontSize":40,"fontWeight":800,"color":"#F5B841","textAlign":"center"}（仅传要改的字段即可，系统会自动与原样式合并；恢复默认传 textStyle:null）,',
    '   motionProps: {"textSlots":{"槽位key":"新文案"}}（用于修改分镜卡片内部某处词条！必须保留或仅改对应槽位key，系统会自动合并）。',
    '2) {"type":"select_layer","layerId":"图层id"}',
    '3) {"type":"seek","seconds":12.5}  // 跳转预览时间',
    '4) {"type":"split_layer","layerId":"图层id","seconds":12.5}',
    '5) {"type":"delete_layer","layerId":"图层id"}',
    '6) {"type":"play"} | {"type":"pause"} | {"type":"undo"} | {"type":"redo"}',
    "",
    "内置中文字体预设（当用户说换楷体/宋体/黑体/微软雅黑/等线/代码体时，fontFamily 必须严格使用下面对应 value）：",
    JSON.stringify(FONT_GUIDE),
    "",
    "位置预设参考（画布 1920x1080）：",
    "- 右下画中画 PIP: x=1482, y=682, width=374, height=211",
    "- 右侧大画幅人像: x=1126, y=290, width=730, height=411",
    "- 底部居中字幕: x=230, y=916, width=1460, height=110",
    "",
    "重要规则：",
    "- 用户输入中的 @playhead(12.5s)、@layer(图层id)、@marker(名称/时间) 为精确指向锚点，请优先对准对应时间点或图层执行操作（如 split_layer 的 seconds 使用锚点时间）。",
    "- 只改动用户要求改的字段，绝对不要随意修改图层 allowedEdits 之外的字段。",
    "- 如果需要跳转到某个分镜/字幕并修改它，可先输出 seek 到该图层 startSec + 0.5s，再 select_layer + update_layer。",
    "- 若用户只是咨询问题、不需要改时间线，actions 返回 []，并在 reply 中简洁回答。",
  ].join("\n");

  const contextPayload = {
    canvas: input.artifact.canvas,
    currentTimeSec: Number((input.currentFrame / fps).toFixed(2)),
    selectedLayer: selectedDetail,
    timelineLayers: compactTimeline,
    ...(input.markers?.length ? {
      markers: input.markers.map((m) => ({
        id: m.id,
        timeSec: Number((m.frame / fps).toFixed(2)),
        frame: m.frame,
        color: m.color,
        ...(m.name ? { name: m.name } : {}),
      })),
    } : {}),
    recentChat: (input.historyMessages ?? []).slice(-4),
    userRequest: input.message,
  };

  const started = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35_000);
    const res = await fetcher(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: buildHeaders(cfg.apiKey),
      signal: controller.signal,
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.15,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: JSON.stringify(contextPayload) },
        ],
      }),
    }).finally(() => clearTimeout(timer));

    const latencyMs = Date.now() - started;
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return {
        ok: false,
        reply: `中转站调用失败 (${res.status})：${errText.slice(0, 180)}`,
        latencyMs,
        actions: [],
      };
    }

    const payload = await res.json() as { choices?: Array<{ message?: { content?: string } }>; model?: string };
    const rawContent = payload.choices?.[0]?.message?.content ?? "";
    const parsed = aiResponseSchema.parse(extractJsonObject(rawContent));

    const safeActions: AIChatAction[] = [];
    for (const action of parsed.actions) {
      if (action.type === "update_layer") {
        const targetLayer = layerMap.get(action.layerId);
        if (!targetLayer) continue;

        const cleanPatch: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(action.patch)) {
          if (!targetLayer.allowedEdits.includes(k as EditableLayer["allowedEdits"][number])) continue;
          if (k === "textStyle" && v && typeof v === "object") {
            cleanPatch.textStyle = { ...(targetLayer.textStyle ?? {}), ...(v as Record<string, unknown>) };
          } else if (k === "motionProps" && v && typeof v === "object") {
            const existingMp = (targetLayer.motionProps ?? {}) as Record<string, unknown>;
            const nextMp = v as Record<string, unknown>;
            const existingSlots = (existingMp.textSlots ?? {}) as Record<string, unknown>;
            const incomingSlots = (nextMp.textSlots ?? {}) as Record<string, unknown>;
            cleanPatch.motionProps = {
              ...existingMp,
              ...nextMp,
              textSlots: { ...existingSlots, ...incomingSlots },
            };
          } else {
            cleanPatch[k] = v;
          }
        }
        const validated = editableLayerPatchSchema.safeParse(cleanPatch);
        if (validated.success) {
          safeActions.push({ type: "update_layer", layerId: targetLayer.id, patch: validated.data as Record<string, unknown> });
        }
      } else if (action.type === "select_layer" || action.type === "split_layer" || action.type === "delete_layer") {
        if (layerMap.has(action.layerId)) safeActions.push(action);
      } else {
        safeActions.push(action);
      }
    }

    return {
      ok: true,
      reply: parsed.reply,
      model: payload.model || cfg.model,
      latencyMs,
      actions: safeActions,
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      reply: `中转站响应解析失败：${error instanceof Error ? error.message : "返回不是有效的 JSON"}`,
      actions: [],
    };
  }
}
