// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
export function EmptyProject({ message, onOpen }: { message: string; onOpen: () => void }) {
  return <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#0a0b0e", color: "#f5f5f5", fontFamily: "Inter, sans-serif" }}>
    <section style={{ maxWidth: 560, textAlign: "center", padding: 32 }}>
      <div style={{ fontSize: 13, letterSpacing: ".18em", color: "#62d5b0" }}>CUTPILOT WORKSPACE</div>
      <h1 style={{ fontSize: 34, margin: "18px 0 10px" }}>打开一个已有视频工程</h1>
      <p style={{ color: "#a3a3a3", lineHeight: 1.7 }}>{message}</p>
      <button onClick={onOpen} style={{ marginTop: 20, padding: "12px 22px", border: 0, borderRadius: 8, background: "#62d5b0", color: "#101820", fontWeight: 700, cursor: "pointer" }}>选择工程文件夹</button>
      <p style={{ marginTop: 24, fontSize: 12, color: "#737373" }}>目前只打开包含 visualhyper.project.json 的现有工程；不会自动创建或改写空工程。</p>
    </section>
  </main>;
}
