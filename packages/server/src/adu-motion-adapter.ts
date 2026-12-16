// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";

import { DomainError } from "@visualhyper/core";

export type AduProbe = {
  available: boolean;
  skillDir?: string;
  version?: string;
  doctor?: string;
  portraitGroups?: number;
  landscapeGroups?: number;
  error?: string;
};

const pipelineRelative = path.join("scripts", "pipeline.py");

function ancestors(start: string): string[] {
  const result: string[] = [];
  let current = path.resolve(start);
  while (true) {
    result.push(current);
    const parent = path.dirname(current);
    if (parent === current) return result;
    current = parent;
  }
}

export function findAduSkillDir(startDir: string, explicitDir?: string): string | undefined {
  const candidates = [
    explicitDir,
    process.env.KANVIS_ADU_SKILL_DIR,
    ...ancestors(startDir).flatMap((root) => [
      path.join(root, "05_技能工具层_skills", "00_外部技能", "adu-motion-video"),
      path.join(root, "05_技能工具层_skills", "00_外部技能", "AI动效工作台-分享版-20260917"),
    ]),
  ].filter((value): value is string => Boolean(value));
  return candidates.map((value) => path.resolve(value)).find((value) => existsSync(path.join(value, pipelineRelative)));
}

function findFfmpegRuntimeBin(startDir: string): string | undefined {
  const configured = process.env.KANVIS_FFMPEG_BIN;
  const candidates = [
    configured,
    ...ancestors(startDir).map((root) => path.join(root, "03_项目执行库_projects", "00_系统资产与技术池", "Kanvis运行时", "ffmpeg-9.0.2", "bin")),
  ].filter((value): value is string => Boolean(value));
  return candidates.find((value) => existsSync(path.join(value, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg")));
}

export async function runAduPipeline(skillDir: string, args: string[], timeoutMs = 120_000, acceptNonZero = false): Promise<{ stdout: string; stderr: string }> {
  if (!existsSync(path.join(skillDir, pipelineRelative))) throw new DomainError("ADU_SKILL_NOT_FOUND", "未找到阿杜动效 Skill 的 scripts/pipeline.py。");
  if (args.some((value) => value.includes("\0"))) throw new DomainError("ADU_INVALID_ARGUMENT", "阿杜 Skill 参数不合法。");
  return new Promise((resolve, reject) => {
    const ffmpegBin = findFfmpegRuntimeBin(skillDir);
    const child = spawn(process.platform === "win32" ? "py" : "python3", [pipelineRelative, ...args], {
      cwd: skillDir,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...(ffmpegBin ? { PATH: `${ffmpegBin}${path.delimiter}${process.env.PATH ?? ""}` } : {}) },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += String(chunk); });
    child.stderr.on("data", (chunk) => { stderr += String(chunk); });
    const timer = setTimeout(() => {
      child.kill();
      reject(new DomainError("ADU_TIMEOUT", `阿杜 Skill 执行超时（${timeoutMs}ms）。`));
    }, timeoutMs);
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 || acceptNonZero) resolve({ stdout, stderr });
      else reject(new DomainError("ADU_PIPELINE_FAILED", `阿杜 Skill 执行失败：${(stderr || stdout).trim().slice(-2_000)}`));
    });
  });
}

function countGroups(output: string): number | undefined {
  const jsonStart = output.indexOf("{");
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(output.slice(jsonStart)) as Record<string, unknown>;
      for (const key of ["groups", "capabilities", "scenes"]) {
        if (Array.isArray(parsed[key])) return parsed[key].length;
      }
    } catch { /* CLI versions may emit text instead of JSON. */ }
  }
  const match = output.match(/(?:groups?|capabilities|scenes?)\D+(\d+)/i);
  return match ? Number(match[1]) : undefined;
}

export async function probeAduSkill(startDir: string, explicitDir?: string): Promise<AduProbe> {
  const skillDir = findAduSkillDir(startDir, explicitDir);
  if (!skillDir) return { available: false, error: "未找到阿杜动效 Skill。" };
  try {
    const packageJson: { version?: string } = await readFile(path.join(skillDir, "package.json"), "utf8").then((text) => JSON.parse(text) as { version?: string }).catch(() => ({}));
    // doctor may use a non-zero exit code for optional capabilities (for example HDR color conversion)
    // while the standard SDR generation/render pipeline is fully available.
    const doctor = await runAduPipeline(skillDir, ["doctor"], 60_000, true);
    const [portrait, landscape] = await Promise.all([
      runAduPipeline(skillDir, ["auto-capabilities", "--layout", "portrait"], 60_000).catch(() => ({ stdout: "", stderr: "" })),
      runAduPipeline(skillDir, ["auto-capabilities", "--layout", "landscape"], 60_000).catch(() => ({ stdout: "", stderr: "" })),
    ]);
    const portraitGroups = countGroups(portrait.stdout);
    const landscapeGroups = countGroups(landscape.stdout);
    return { available: true, skillDir, ...(packageJson.version ? { version: packageJson.version } : {}), doctor: doctor.stdout.trim().slice(-4_000), ...(portraitGroups === undefined ? {} : { portraitGroups }), ...(landscapeGroups === undefined ? {} : { landscapeGroups }) };
  } catch (error) {
    return { available: false, skillDir, error: error instanceof Error ? error.message : String(error) };
  }
}

async function hashDirectory(root: string): Promise<string> {
  const hash = createHash("sha256");
  async function visit(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (["node_modules", ".git", "dist", "renders"].includes(entry.name)) continue;
      const absolute = path.join(dir, entry.name);
      const relative = path.relative(root, absolute).replaceAll("\\", "/");
      hash.update(relative);
      if (entry.isDirectory()) await visit(absolute);
      else if (entry.isFile()) hash.update(await readFile(absolute));
    }
  }
  await visit(root);
  return hash.digest("hex");
}

export async function importAduProject(sourceDir: string, projectDir: string): Promise<{ sourceHash: string; packageDir: string; manifest: Record<string, unknown> }> {
  const source = path.resolve(sourceDir);
  const info = await stat(source).catch(() => undefined);
  if (!info?.isDirectory()) throw new DomainError("ADU_PROJECT_NOT_FOUND", `阿杜动效工程不存在：${source}`);
  const sourceHash = await hashDirectory(source);
  const packageDir = path.join(projectDir, ".visualhyper", "adu-projects", sourceHash);
  await mkdir(path.dirname(packageDir), { recursive: true });
  if (!existsSync(packageDir)) await cp(source, packageDir, { recursive: true, filter: (entry) => !entry.split(path.sep).some((part) => part === "node_modules" || part === ".git") });
  const files = await readdir(packageDir, { recursive: true }).then((items) => items.map(String));
  const manifest = {
    schemaVersion: "1.0",
    runtime: "adu-motion-video",
    importedAt: new Date().toISOString(),
    sourceHash,
    sourceName: path.basename(source),
    entryFiles: files.filter((file) => /(?:index\.html|main\.(?:js|ts)|project\.json)$/i.test(file)).slice(0, 50),
    renderedVideos: files.filter((file) => /\.(?:mp4|webm)$/i.test(file)).slice(0, 50),
    editable: ["source", "copy", "timing", "position", "size", "opacity", "rendered-media"],
  };
  await writeFile(path.join(packageDir, "kanvis.adu-manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  return { sourceHash, packageDir, manifest };
}
