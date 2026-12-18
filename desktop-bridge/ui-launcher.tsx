// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
import React, { useState } from "react";
import { CreateProject, OpenDemo, OpenProject } from "../frontend/bindings/main/example.com/cutpilot/desktop.js";

export function DesktopLauncher() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "工程操作失败");
    } finally {
      setBusy(false);
    }
  };
  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#101827", color: "#fff", fontFamily: "system-ui, sans-serif" }}>
      <section style={{ width: "min(680px, 86vw)", padding: "54px", border: "1px solid #29384c", borderRadius: 18, background: "#172234" }}>
        <div style={{ fontSize: 14, color: "#20c9ad", letterSpacing: 3 }}>CUTPILOT · VIDEO WORKBENCH</div>
        <h1 style={{ margin: "18px 0 12px", fontSize: 38 }}>视频创作工作台</h1>
        <p style={{ margin: "0 0 32px", fontSize: 17, lineHeight: 1.7, color: "#bac8d9" }}>完整内置 Kanvis Studio 工作台。新建空白工程、打开已有工程，或体验全部特效预览演示。</p>
        <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 12 }}>
          <button disabled={busy} onClick={() => void run(async () => { await CreateProject(); })} style={primaryButton}>新建空白工程</button>
          <button disabled={busy} onClick={() => void run(async () => { await OpenProject(); })} style={secondaryButton}>打开现有工程</button>
          <button disabled={busy} onClick={() => void run(async () => { await OpenDemo(); })} style={secondaryButton}>体验完整预览演示</button>
        </div>
        {busy && <p role="status" style={{ margin: "16px 0 0", color: "#20c9ad" }}>正在准备完整工作台…</p>}
        {error && <p role="alert" style={{ margin: "16px 0 0", color: "#ff9696", lineHeight: 1.6 }}>{error}</p>}
      </section>
    </main>
  );
}

const primaryButton: React.CSSProperties = { padding: "16px 20px", border: 0, borderRadius: 10, background: "#20c9ad", color: "#071521", fontSize: 18, fontWeight: 700, cursor: "pointer" };
const secondaryButton: React.CSSProperties = { padding: "15px 20px", border: "1px solid #40536c", borderRadius: 10, background: "#202e43", color: "#edf4ff", fontSize: 17, cursor: "pointer" };
