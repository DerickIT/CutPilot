// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
import { cp, mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const runtime = path.join(root, "bin", "cutpilot-runtime");

await rm(runtime, { recursive: true, force: true });
await cp(path.join(root, "packages", "ui", "dist"), path.join(runtime, "ui"), { recursive: true });
await cp(path.join(root, "bin", "cutpilot-shell", "ui.html"), path.join(runtime, "desktop-shell", "ui.html"), { recursive: true });
await cp(path.join(root, "bin", "cutpilot-shell", "assets"), path.join(runtime, "desktop-shell", "assets"), { recursive: true });
await cp(path.join(root, "assets"), path.join(runtime, "assets"), { recursive: true });
await cp(path.join(root, "demo"), path.join(runtime, "demo"), { recursive: true });
await cp(path.join(root, "sample-video-project"), path.join(runtime, "sample-video-project"), { recursive: true });
await cp(path.join(root, "packages", "server", "package.json"), path.join(runtime, "server", "package.json"));
await mkdir(path.join(runtime, "server", "node_modules", "typescript"), { recursive: true });
const typescriptPackage = createRequire(path.join(root, "package.json")).resolve("typescript/package.json");
await cp(path.dirname(typescriptPackage), path.join(runtime, "server", "node_modules", "typescript"), { recursive: true });
await mkdir(path.join(runtime, "runtime"), { recursive: true });
await cp(process.execPath, path.join(runtime, "runtime", "node.exe"));
const version = `${Date.now()}\n`;
await writeFile(path.join(runtime, "bundle-version"), version);
await build({
  absWorkingDir: root,
  entryPoints: ["desktop-bridge/server-entry.ts"],
  outfile: path.join(runtime, "server", "desktop-entry.mjs"),
  bundle: true,
  packages: "bundle",
  external: ["typescript"],
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: false,
  banner: { js: "// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT" },
});

