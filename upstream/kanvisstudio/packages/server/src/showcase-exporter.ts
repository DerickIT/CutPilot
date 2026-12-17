import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";

export type ShowcaseExportInput = {
  baseUrl: string;
  projectDir: string;
  visualMode: "beams" | "fusion" | "swarm";
  speed: number;
  videoUrl: string;
  durationSec?: number | undefined;
  fps?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
};

export type ShowcaseExportJob = {
  jobId: string;
  status: "queued" | "running" | "completed" | "failed";
  progress: number;
  frame: number;
  totalFrames: number;
  fileName?: string;
  relativePath?: string;
  downloadUrl?: string;
  error?: string;
  startedAt: string;
  completedAt?: string;
};

const MAX_RETAINED_JOBS = 30;
const jobs = new Map<string, ShowcaseExportJob>();
let activeExportJobId: string | null = null;

function pruneOldJobs(): void {
  while (jobs.size > MAX_RETAINED_JOBS) {
    const oldestKey = jobs.keys().next().value;
    if (!oldestKey || oldestKey === activeExportJobId) break;
    jobs.delete(oldestKey);
  }
}

function findBrowserExecutable(): string {
  const candidates = [
    process.env.KANVIS_CHROME_BIN,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter((c): c is string => Boolean(c));
  const hit = candidates.find((c) => existsSync(c));
  if (!hit) {
    throw new Error("未找到本机 Chrome 或 Edge 浏览器，请设置 KANVIS_CHROME_BIN 环境变量。");
  }
  return hit;
}

function findFfmpegExecutable(): string {
  const configured = process.env.KANVIS_FFMPEG_BIN?.trim();
  const candidates = [
    configured ? (existsSync(configured) && !configured.endsWith(path.sep) && /ffmpeg(?:\.exe)?$/i.test(configured)
      ? configured
      : path.join(configured, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg")) : undefined,
    "ffmpeg",
  ].filter((c): c is string => Boolean(c));
  return candidates.find((c) => c === "ffmpeg" || existsSync(c)) ?? "ffmpeg";
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => {
        if (addr && typeof addr !== "string") resolve(addr.port);
        else reject(new Error("无法分配空闲调试端口。"));
      });
    });
    srv.on("error", reject);
  });
}

function pickTempRoot(projectDir: string): string {
  const configured = process.env.KANVIS_TEMP_DIR?.trim();
  if (configured && existsSync(configured)) return configured;
  return path.join(projectDir, ".visualhyper", "tmp");
}

class SimpleCDP {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as { id?: number; result?: unknown; error?: { message?: string } };
        if (msg.id && this.pending.has(msg.id)) {
          const h = this.pending.get(msg.id)!;
          this.pending.delete(msg.id);
          if (msg.error) h.reject(new Error(msg.error.message ?? "CDP error"));
          else h.resolve(msg.result);
        }
      } catch {
        // ignore event messages
      }
    });
  }

  static async connect(wsUrl: string): Promise<SimpleCDP> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => reject(new Error("连接浏览器 CDP 超时")), 15_000);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve(new SimpleCDP(ws));
      });
      ws.addEventListener("error", (err) => {
        clearTimeout(timer);
        reject(new Error(`CDP WebSocket 连接失败: ${String(err)}`));
      });
    });
  }

  send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP 调用超时: ${method}`));
      }, 30_000);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function waitForPageTarget(port: number, timeoutMs = 20_000): Promise<string> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = (await res.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
        const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("无头浏览器启动超时，未能建立 CDP 调试会话。");
}

async function runExport(job: ShowcaseExportJob, input: ShowcaseExportInput): Promise<void> {
  const width = input.width ?? 1920;
  const height = input.height ?? 1080;
  const fps = Math.max(15, Math.min(60, input.fps ?? 30));
  const speed = Math.max(0.5, Math.min(4, input.speed || 1));
  const showcaseDuration = Math.max(4, Math.min(60, input.durationSec ?? 22.0));
  const outDuration = showcaseDuration / speed;
  const totalFrames = Math.max(30, Math.round(outDuration * fps));

  job.status = "running";
  job.totalFrames = totalFrames;
  job.progress = 2;

  const browserBin = findBrowserExecutable();
  const ffmpegBin = findFfmpegExecutable();
  const debugPort = await getFreePort();
  const profileDir = path.join(pickTempRoot(input.projectDir), `kanvis-showcase-cdp-${job.jobId.slice(0, 8)}`);
  await mkdir(profileDir, { recursive: true });

  const rendersDir = path.join(input.projectDir, "renders");
  await mkdir(rendersDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const fileName = `kanvis_showcase_${input.visualMode}_${stamp}.mp4`;
  const outPath = path.join(rendersDir, fileName);

  let browserProc: ChildProcess | null = null;
  let ffmpegProc: ChildProcess | null = null;
  let cdp: SimpleCDP | null = null;

  try {
    browserProc = spawn(
      browserBin,
      [
        "--headless=new",
        "--disable-gpu-compositing",
        "--disable-accelerated-video-decode",
        `--remote-debugging-port=${debugPort}`,
        `--user-data-dir=${profileDir}`,
        `--window-size=${width},${height}`,
        "--force-device-scale-factor=1",
        "--hide-scrollbars",
        "--autoplay-policy=no-user-gesture-required",
        "--no-first-run",
        "--no-default-browser-check",
        "about:blank",
      ],
      { windowsHide: true, stdio: "ignore" },
    );

    const wsUrl = await waitForPageTarget(debugPort);
    cdp = await SimpleCDP.connect(wsUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const targetUrl = new URL(input.baseUrl);
    targetUrl.searchParams.set("showcase", "1");
    targetUrl.searchParams.set("export", "1");
    targetUrl.searchParams.set("mode", input.visualMode);
    targetUrl.searchParams.set("speed", String(speed));
    if (input.videoUrl) targetUrl.searchParams.set("video", input.videoUrl);

    await cdp.send("Page.navigate", { url: targetUrl.toString() });

    // Wait until AIShowcaseOverlay registers window.__kanvisShowcaseSeek & ready=true
    const waitStart = Date.now();
    let ready = false;
    while (Date.now() - waitStart < 25_000) {
      const ev = await cdp.send<{ result?: { value?: boolean } }>("Runtime.evaluate", {
        expression: `Boolean(window.__kanvisShowcaseSeek && window.__kanvisShowcaseMeta && window.__kanvisShowcaseMeta.ready)`,
        returnByValue: true,
      });
      if (ev.result?.value) {
        ready = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!ready) {
      throw new Error("演示画布初始化超时，请确认项目已加载完成。");
    }

    // Spawn FFmpeg pipe encoder
    ffmpegProc = spawn(
      ffmpegBin,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-framerate",
        String(fps),
        "-i",
        "pipe:0",
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "19",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        outPath,
      ],
      { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] },
    );

    let ffStderr = "";
    ffmpegProc.stderr?.on("data", (chunk) => {
      ffStderr += String(chunk);
    });
    const ffmpegDone = new Promise<void>((resolve, reject) => {
      ffmpegProc!.on("error", reject);
      ffmpegProc!.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`FFmpeg 编码失败 (code=${code}): ${ffStderr.trim().slice(-400)}`));
      });
    });

    for (let frame = 0; frame < totalFrames; frame += 1) {
      const tSec = Math.min(showcaseDuration, (frame / fps) * speed);
      await cdp.send("Runtime.evaluate", {
        expression: `window.__kanvisShowcaseSeek(${tSec.toFixed(4)})`,
        awaitPromise: true,
      });
      const shot = await cdp.send<{ data: string }>("Page.captureScreenshot", {
        format: "jpeg",
        quality: 92,
      });
      const buf = Buffer.from(shot.data, "base64");
      const canContinue = ffmpegProc.stdin!.write(buf);
      if (!canContinue) {
        await new Promise<void>((resolve) => ffmpegProc!.stdin!.once("drain", () => resolve()));
      }
      job.frame = frame + 1;
      job.progress = Math.min(98, Math.round(5 + ((frame + 1) / totalFrames) * 93));
    }

    ffmpegProc.stdin!.end();
    await ffmpegDone;

    job.status = "completed";
    job.progress = 100;
    job.fileName = fileName;
    job.relativePath = `renders/${fileName}`;
    job.downloadUrl = `/api/showcase/export/file?name=${encodeURIComponent(fileName)}`;
    job.completedAt = new Date().toISOString();
  } catch (error) {
    job.status = "failed";
    job.error = error instanceof Error ? error.message : String(error);
    job.completedAt = new Date().toISOString();
    if (ffmpegProc && !ffmpegProc.killed) {
      try {
        ffmpegProc.kill();
      } catch {
        // ignore
      }
    }
  } finally {
    if (activeExportJobId === job.jobId) activeExportJobId = null;
    cdp?.close();
    if (browserProc && !browserProc.killed) {
      try {
        browserProc.kill();
      } catch {
        // ignore
      }
    }
    await rm(profileDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function startShowcaseExport(input: ShowcaseExportInput): ShowcaseExportJob {
  if (activeExportJobId) {
    const running = jobs.get(activeExportJobId);
    if (running && (running.status === "queued" || running.status === "running")) {
      throw new Error(`已有演示导出任务正在运行 (${running.jobId})，请等待完成后再发起新导出。`);
    }
    activeExportJobId = null;
  }
  const job: ShowcaseExportJob = {
    jobId: randomUUID(),
    status: "queued",
    progress: 0,
    frame: 0,
    totalFrames: 0,
    startedAt: new Date().toISOString(),
  };
  activeExportJobId = job.jobId;
  jobs.set(job.jobId, job);
  pruneOldJobs();
  void runExport(job, input);
  return job;
}

export function getShowcaseExportJob(jobId: string): ShowcaseExportJob | undefined {
  return jobs.get(jobId);
}
