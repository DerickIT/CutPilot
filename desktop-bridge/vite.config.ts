// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const requireFromUI = createRequire(path.join(root, "packages/ui/package.json"));
const react = requireFromUI("@vitejs/plugin-react").default;
const tailwindcss = requireFromUI("@tailwindcss/vite").default;

export default defineConfig({
  root: path.join(root, "desktop-bridge"),
  base: "/desktop-shell/",
  resolve: { alias: { react: path.join(root, "packages/ui/node_modules/react"), "react-dom": path.join(root, "packages/ui/node_modules/react-dom") } },
  plugins: [react(), tailwindcss()],
  build: {
    outDir: path.join(root, "bin/cutpilot-shell"),
    emptyOutDir: true,
    sourcemap: false,
    target: "es2023",
    rollupOptions: { input: path.join(root, "desktop-bridge/ui.html"), output: { inlineDynamicImports: true } },
  },
});
