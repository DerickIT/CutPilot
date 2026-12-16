// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { startPanelServer } from "./panel-server.js";

/** Guard entry retained for development diagnostics. Production desktop serves the UI from Go. */
export async function validateCutPilotProject(projectDir: string): Promise<string> {
  const root = path.resolve(projectDir);
  if (!existsSync(path.join(root, "visualhyper.project.json"))) {
    throw new Error("所选文件夹不是当前可编辑工程：未找到 visualhyper.project.json");
  }
  return root;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const projectDir = process.argv.slice(2).filter((argument) => argument !== "--")[0];
  if (!projectDir) throw new Error("Usage: cutpilot:start <existing-project-directory>");
  const root = await validateCutPilotProject(projectDir);
  await startPanelServer({ projectDir: root });
}
