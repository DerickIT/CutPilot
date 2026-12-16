import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import { useEffect, useState } from "react";

import * as api from "./api";
import { EditorShell } from "./components/EditorShell";
import { EmptyProject } from "./components/EmptyProject";
import { StepRail } from "./components/StepRail";
import { TopBar } from "./components/TopBar";
import { WizardView } from "./components/WizardView";
import { useEditorStore } from "./store";

declare global {
  interface Window {
    __VISUALHYPER_MCP_WIDGET__?: boolean;
    go?: { main?: { Desktop?: { OpenProject?: () => Promise<void> } } };
  }
}

function Workspace() {
  const mode = useEditorStore((state) => state.mode);

  return (
    <div className="app-shell">
      <TopBar />
      {mode === "wizard" ? <StepRail /> : null}
      {mode === "wizard" ? <WizardView /> : <EditorShell />}
    </div>
  );
}

function WebPanelApp() {
  const load = useEditorStore((state) => state.load);
  const [opening, setOpening] = useState(false);
  const connection = useEditorStore((state) => state.connection);
  const connectionMessage = useEditorStore((state) => state.connectionMessage);

  useEffect(() => {
    void load();
    const source = new EventSource("/api/events");
    source.addEventListener("project", () => void load(true));
    source.onerror = () => source.close();
    const timer = window.setInterval(() => void load(true), 1_500);
    return () => {
      source.close();
      window.clearInterval(timer);
    };
  }, [load]);

  if (connection !== "connected") {
    return <EmptyProject message={opening ? "请选择一个包含 VisualHyper 项目文件的现有目录。" : (connectionMessage || "请打开已有工程。")} onOpen={() => {
      setOpening(true);
      const open = window.go?.main?.Desktop?.OpenProject;
      if (open) void open().catch((error) => { useEditorStore.setState({ connectionMessage: error instanceof Error ? error.message : "工程打开失败" }); setOpening(false); });
      else { useEditorStore.setState({ connectionMessage: "当前入口没有可用的原生目录选择器" }); setOpening(false); }
    }} />;
  }
  return <Workspace />;
}

function McpWidgetApp() {
  const [projectDir, setProjectDir] = useState("");
  const [preferredDisplayMode, setPreferredDisplayMode] = useState<"fullscreen" | "inline">("fullscreen");
  const { app, isConnected, error } = useApp({
    appInfo: { name: "visualhyper", version: "0.1.0" },
    capabilities: {},
    autoResize: true,
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const payload = api.payloadFromToolResult(result);
        if (!payload?.projectDir) return;
        api.configureMcpSession(createdApp, payload.projectDir);
        setProjectDir(payload.projectDir);
        if (payload.preferredDisplayMode) setPreferredDisplayMode(payload.preferredDisplayMode);
        if (payload.project) {
          useEditorStore.getState().acceptProject(
            payload.project,
            `Codex 内嵌同步 · revision ${payload.project.revision}`,
          );
        }
      };
    },
  });

  useHostStyles(app, app?.getHostContext());

  useEffect(() => {
    if (!app || !isConnected || !projectDir) return;
    api.configureMcpSession(app, projectDir);
    void app.requestDisplayMode({ mode: preferredDisplayMode }).catch(() => undefined);
    void useEditorStore.getState().load(true);
    const timer = window.setInterval(() => void useEditorStore.getState().load(true), 1500);
    return () => window.clearInterval(timer);
  }, [app, isConnected, preferredDisplayMode, projectDir]);

  if (error) {
    return <div className="widget-status widget-status--error">Kanvis Studio 无法连接 Codex 宿主：{error.message}</div>;
  }
  if (!isConnected || !projectDir) {
    return <div className="widget-status">正在把 Kanvis Studio 接入当前 Codex 任务…</div>;
  }
  return <Workspace />;
}

export function App() {
  return window.__VISUALHYPER_MCP_WIDGET__ ? <McpWidgetApp /> : <WebPanelApp />;
}
