import { CheckCircle2, Eye, EyeOff, KeyRound, LoaderCircle, RefreshCw, Sparkles, X, Zap } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { fetchAIModels, saveAIConfig, testAIConfig, type PublicAIRelayConfig } from "../api";

const RELAY_PRESETS = [
  { id: "custom", label: "自定义中转站 (OneAPI / NewAPI)", baseUrl: "", model: "gpt-4o-mini", hint: "填入你的中转站域名 + /v1（如 https://api.xxx.com/v1）" },
  { id: "deepseek", label: "DeepSeek 官方直连", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", hint: "国内直连极快，性价比极高，支持 JSON 剪辑指令" },
  { id: "qwen", label: "通义千问 (阿里云百炼)", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus", hint: "使用阿里云百炼 API Key，中文理解与改写稳定" },
  { id: "doubao", label: "豆包 (火山方舟)", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", model: "doubao-1-5-pro-32k-250115", hint: "在火山方舟接入点填入 Model 或 Endpoint ID" },
  { id: "siliconflow", label: "硅基流动 (SiliconFlow)", baseUrl: "https://api.siliconflow.cn/v1", model: "Qwen/Qwen2.5-72B-Instruct", hint: "支持多种开源大模型聚合" },
] as const;

export function AIConfigModal({
  open,
  initialConfig,
  onClose,
  onSaved,
}: {
  open: boolean;
  initialConfig: PublicAIRelayConfig | null;
  onClose: () => void;
  onSaved: (config: PublicAIRelayConfig) => void;
}) {
  const [preset, setPreset] = useState("custom");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [model, setModel] = useState("gpt-4o-mini");
  const [models, setModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setPreset(initialConfig?.preset || "custom");
    setBaseUrl(initialConfig?.baseUrl || "");
    setModel(initialConfig?.model || "gpt-4o-mini");
    setApiKey("");
    setFeedback(null);
  }, [open, initialConfig]);

  if (!open) return null;

  const activePreset = RELAY_PRESETS.find((p) => p.id === preset) ?? RELAY_PRESETS[0];

  const handleSelectPreset = (id: string) => {
    const found = RELAY_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setPreset(found.id);
    if (found.baseUrl) setBaseUrl(found.baseUrl);
    if (found.model) setModel(found.model);
    setFeedback(null);
  };

  const handleFetchModels = async () => {
    setLoadingModels(true);
    setFeedback(null);
    try {
      const res = await fetchAIModels({
        baseUrl: baseUrl.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      if (res.ok && res.models.length > 0) {
        setModels(res.models);
        if (!res.models.includes(model) && res.models[0]) {
          setModel(res.models[0]);
        }
        setFeedback({ kind: "ok", text: `已从你的中转站拉取 ${res.models.length} 个可用模型` });
      } else {
        setFeedback({ kind: "err", text: res.message || "未获取到模型列表，可直接手动填写模型名" });
      }
    } catch (error) {
      setFeedback({ kind: "err", text: error instanceof Error ? error.message : "拉取模型失败" });
    } finally {
      setLoadingModels(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const res = await testAIConfig({
        baseUrl: baseUrl.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        model: model.trim(),
      });
      setFeedback({ kind: res.ok ? "ok" : "err", text: res.message });
    } catch (error) {
      setFeedback({ kind: "err", text: error instanceof Error ? error.message : "连接测试失败" });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!baseUrl.trim() || !model.trim()) {
      setFeedback({ kind: "err", text: "请先填写 Base URL 和模型名称" });
      return;
    }
    if (!apiKey.trim() && !initialConfig?.hasApiKey) {
      setFeedback({ kind: "err", text: "请输入中转站 API Key / 令牌" });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const saved = await saveAIConfig({
        baseUrl: baseUrl.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        model: model.trim(),
        preset,
      });
      onSaved(saved);
      setFeedback({ kind: "ok", text: "中转站配置已安全保存在本机（~/.kanvis/ai-config.json），不上传云端、不进入工程源码。" });
      window.setTimeout(() => onClose(), 650);
    } catch (error) {
      setFeedback({ kind: "err", text: error instanceof Error ? error.message : "保存配置失败" });
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    setSaving(true);
    try {
      const saved = await saveAIConfig({ baseUrl: "", apiKey: "__CLEAR__", model: "", preset: "custom" });
      onSaved(saved);
      setBaseUrl("");
      setApiKey("");
      setModel("gpt-4o-mini");
      setFeedback({ kind: "info", text: "已清除本机保存的中转站令牌" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ai-config-backdrop" role="dialog" aria-modal="true" aria-label="API 中转站与模型设置" onClick={onClose}>
      <form className="ai-config-dialog" onSubmit={handleSave} onClick={(e) => e.stopPropagation()}>
        <header>
          <div className="ai-config-title">
            <span className="ai-config-icon"><KeyRound size={16} /></span>
            <div>
              <strong>API 中转站 / 模型接入</strong>
              <small>兼容所有 OpenAI 格式中转站（OneAPI / NewAPI / DeepSeek / 千问 / 豆包）</small>
            </div>
          </div>
          <button type="button" className="ai-config-close" onClick={onClose} aria-label="关闭"><X size={16} /></button>
        </header>

        <div className="ai-config-body">
          <div className="ai-config-presets">
            {RELAY_PRESETS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={preset === item.id ? "active" : ""}
                onClick={() => handleSelectPreset(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <p className="ai-config-hint">{activePreset.hint}</p>

          <label className="ai-config-field">
            <span>中转站地址（Base URL）</span>
            <input
              type="url"
              required
              placeholder="https://你的中转站域名/v1"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
          </label>

          <label className="ai-config-field">
            <div className="ai-config-label-row">
              <span>API Key / 卡密令牌</span>
              {initialConfig?.hasApiKey ? (
                <em className="ai-key-saved">已存：{initialConfig.apiKeyPreview}（留空保持不变）</em>
              ) : null}
            </div>
            <div className="ai-config-input-wrap">
              <input
                type={showKey ? "text" : "password"}
                placeholder={initialConfig?.hasApiKey ? "留空则继续使用已保存令牌，或粘贴新 Key 覆盖" : "sk-..."}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
              <button type="button" className="ai-key-eye" onClick={() => setShowKey((v) => !v)} title={showKey ? "隐藏" : "显示"}>
                {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </label>

          <div className="ai-config-field">
            <div className="ai-config-label-row">
              <span>模型名称（Model ID）</span>
              <button type="button" className="ai-fetch-models-btn" disabled={loadingModels} onClick={() => void handleFetchModels()}>
                <RefreshCw size={12} className={loadingModels ? "spin" : ""} /> {loadingModels ? "拉取中…" : "拉取模型"}
              </button>
            </div>
            <input
              type="text"
              required
              placeholder="例如 gpt-4o-mini / deepseek-chat / gemini-2.5-flash"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
            {models.length > 0 ? (
              <select
                aria-label="从拉取的模型中选择"
                value={models.includes(model) ? model : ""}
                onChange={(e) => { if (e.target.value) setModel(e.target.value); }}
              >
                <option value="">-- 点击快速选用已拉取的模型（共 {models.length} 个） --</option>
                {models.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            ) : null}
          </div>

          {feedback ? (
            <div className={`ai-config-feedback ${feedback.kind}`}>
              {feedback.kind === "ok" ? <CheckCircle2 size={14} /> : <Sparkles size={14} />}
              <span>{feedback.text}</span>
            </div>
          ) : null}
        </div>

        <footer>
          {initialConfig?.hasApiKey ? (
            <button type="button" className="ai-config-clear" disabled={saving} onClick={() => void handleClearKey()}>
              清空令牌
            </button>
          ) : <span className="ai-config-sec-note">密钥仅存本机 ~/.kanvis，绝不暴露给浏览器前端</span>}
          <div className="ai-config-footer-actions">
            <button type="button" className="ai-config-test" disabled={testing || saving} onClick={() => void handleTest()}>
              {testing ? <><LoaderCircle size={13} className="spin" /> 测试中…</> : <><Zap size={13} /> 测试连接</>}
            </button>
            <button type="submit" className="ai-config-save" disabled={saving}>
              {saving ? "保存中…" : "保存并启用"}
            </button>
          </div>
        </footer>
      </form>
    </div>
  );
}
