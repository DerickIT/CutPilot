// 在固定端口 43171 启动 Kanvis Studio panel server（与 vite dev 的 /api 代理端口一致）。
// 用法: node scripts/run-panel.mjs <projectDir>
import { startPanelServer } from "../packages/server/dist/index.js";

const projectDir = process.argv[2];
if (!projectDir) {
  console.error("usage: node scripts/run-panel.mjs <projectDir>");
  process.exit(1);
}

const handle = await startPanelServer({ projectDir, port: 43171 });
console.log(`PANEL_URL=${handle.runtime.url}`);
console.log(`Serving project: ${handle.runtime.projectDir}`);

const shutdown = async () => {
  console.log("shutting down panel server...");
  await handle.close().catch(() => undefined);
  process.exit(0);
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
