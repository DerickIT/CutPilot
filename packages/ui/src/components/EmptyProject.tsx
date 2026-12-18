// Copyright (c) 2026 Kanvis Chen. MIT License - https://opensource.org/licenses/MIT
export function EmptyProject({ message, onOpen, onCreate, onDemo }: { message: string; onOpen: () => void; onCreate: () => void; onDemo?: () => void }) {
  return <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#0a0b0e", color: "#f5f5f5", fontFamily: "Inter, sans-serif" }}>
    <section style={{ maxWidth: 860, textAlign: "center", padding: 40 }}>
      <div style={{ fontSize: 18, letterSpacing: ".18em", color: "#62d5b0" }}>CUTPILOT 工作台</div>
      <h1 style={{ fontSize: 48, margin: "22px 0 14px" }}>打开视频工作台</h1>
      <p style={{ color: "#c2c8ce", lineHeight: 1.7, fontSize: 22 }}>{message}</p>
      <div style={{ display: "flex", justifyContent: "center", gap: 16, marginTop: 28, flexWrap: "wrap" }}>
        <button onClick={onCreate} style={{ padding: "16px 26px", border: 0, borderRadius: 9, background: "#62d5b0", color: "#101820", fontSize: 18, fontWeight: 700, cursor: "pointer" }}>新建工程…</button>
        {onDemo ? <button onClick={onDemo} style={{ padding: "16px 26px", border: "1px solid #62d5b0", borderRadius: 9, background: "rgba(98,213,176,.12)", color: "#f5f5f5", fontSize: 18, fontWeight: 700, cursor: "pointer" }}>体验完整预览演示</button> : null}
        <button onClick={onOpen} style={{ padding: "16px 26px", border: "1px solid #62d5b0", borderRadius: 9, background: "transparent", color: "#62d5b0", fontSize: 18, fontWeight: 700, cursor: "pointer" }}>打开工程…</button>
      </div>
      <p style={{ marginTop: 30, fontSize: 16, color: "#969da6" }}>演示只读原版示例素材；新工程和你的项目均保存在自行选择的本地目录中。</p>
    </section>
  </main>;
}
