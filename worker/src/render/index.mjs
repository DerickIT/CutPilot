import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '@remotion/bundler';
import { makeCancelSignal, renderMedia, selectComposition } from '@remotion/renderer';
import { checkGlyphs } from './font.mjs';

const entryPoint = fileURLToPath(new URL('./entry.jsx', import.meta.url));
let cached;
let active = false;
const failure = (code, message) => Object.assign(new Error(message), { code });
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

export function validateSegment(p) {
  const invalid = () => failure('E_SCHEMA_INVALID', 'Invalid chapter segment');
  if (!exactKeys(p, ['scene_id', 'template_id', 'props', 'width', 'height', 'fps', 'duration_frames', 'output_path']) ||
      typeof p.scene_id !== 'string' || !/^scene_[a-zA-Z0-9_-]+$/.test(p.scene_id) ||
      p.template_id !== 'chapter-title@1' || !exactKeys(p.props, ['title']) ||
      !((p.width === 1080 && p.height === 1920) || (p.width === 1920 && p.height === 1080)) ||
      p.fps !== 30 || !Number.isInteger(p.duration_frames) || p.duration_frames < 9 || p.duration_frames > 450) {
    throw invalid();
  }
  const { title } = p.props;
  if (typeof title !== 'string' || !title.trim() || [...title].length > 40 ||
      /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}<>/\\{}`]|[a-z][a-z0-9+.-]*:|www\.|\b(eval|alert|fetch|import|require|function)\s*\(/iu.test(title)) {
    throw invalid();
  }
}

async function checkedOutput(root, path) {
  const forbidden = () => failure('E_PATH_FORBIDDEN', 'Expected a new MOV directly inside the render directory');
  if (typeof root !== 'string' || !isAbsolute(root) || typeof path !== 'string' || !isAbsolute(path) ||
      /(?:^|[\\/])\.\.?(?:[\\/]|$)/.test(path) || relative(root, dirname(path)) !== '' ||
      !/^[\p{L}\p{N}_. -]+\.mov$/iu.test(basename(path)) || /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(basename(path))) {
    throw forbidden();
  }
  const target = join(await realpath(root), basename(path));
  if (await lstat(target).catch((e) => { if (e.code !== 'ENOENT') throw e; })) throw forbidden();
  return target;
}

// Include every generated chunk and the copied font; never serve a changed or
// incomplete executable bundle just because its entry point still exists.
async function bundleFingerprint(url) {
  const hash = createHash('sha256');
  for (const path of (await readdir(url, { recursive: true })).sort()) {
    const file = join(url, path);
    const info = await lstat(file);
    if (info.isDirectory()) continue;
    if (!info.isFile() || info.size === 0) throw new Error('Invalid chapter bundle');
    hash.update(JSON.stringify([path, info.size, digest(await readFile(file))]));
  }
  return hash.digest('hex');
}

// The worker's immutable dependencies and entry point live for one process.
// Reuse only our private bundle, never a URL or a path from a scene.
async function chapterBundle(font) {
  const key = digest(font);
  if (cached?.key === key && cached.fingerprint === await bundleFingerprint(cached.url).catch(() => null)) {
    return cached.url;
  }
  if (cached) await rm(cached.root, { recursive: true, force: true });
  cached = undefined;
  const root = await mkdtemp(join(tmpdir(), 'cutpilot-chapter-'));
  try {
    const publicDir = join(root, 'assets');
    await mkdir(publicDir);
    await writeFile(join(publicDir, 'chapter.ttf'), font, { flag: 'wx' });
    const url = await bundle({ entryPoint, publicDir, outDir: join(root, 'bundle'),
      enableCaching: false, gitSource: null, onProgress: () => {} });
    cached = { key, root, url, fingerprint: await bundleFingerprint(url) };
    return url;
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}
process.once('exit', () => {
  if (cached) rmSync(cached.root, { recursive: true, force: true, maxRetries: 2 });
});

// Remotion can call onProgress before onStart. Never invent a denominator,
// infer a frame count from weighted SDK progress, or treat encoding as done.
export function segmentProgress(scene, onProgress) {
  let total;
  let last;
  let pending;
  function update({ renderedFrames, encodedFrames, stitchStage }) {
    if (!total) {
      pending = { renderedFrames, encodedFrames, stitchStage };
      return;
    }
    if (!Number.isInteger(renderedFrames) || renderedFrames < (last?.rendered_frames ?? 0) ||
        renderedFrames > total || !Number.isInteger(encodedFrames) || encodedFrames < 0 || encodedFrames > total) return;
    if (last?.rendered_frames === renderedFrames && last.encoded_frames === encodedFrames && last.stitch_stage === stitchStage) return;
    last = { scene_id: scene.scene_id, rendered_frames: renderedFrames, encoded_frames: encodedFrames,
      total_frames: total, stitch_stage: stitchStage };
    onProgress?.({ ...last });
  }
  return {
    onStart({ frameCount }) {
      if (frameCount !== scene.duration_frames) throw failure('E_RENDER_FAILED', 'Unexpected render length');
      total = frameCount;
      if (pending) update(pending);
    },
    onProgress: update,
    result() {
      if (!total || last?.rendered_frames !== total) throw failure('E_RENDER_FAILED', 'Incomplete rendered frames');
      return { scene_id: scene.scene_id, output_path: scene.output_path, rendered_frames: last.rendered_frames, total_frames: total };
    },
  };
}

// Runtime paths are trusted Go configuration, separate from approved scene data.
// Only the generated temporary MOV is returned for Go to probe, hash and publish.
export async function renderSegment(scene, { browserExecutable, fontPath, outputRoot, signal, onProgress } = {}) {
  validateSegment(scene);
  if (active) throw failure('E_CONFLICT', 'Renderer is busy');
  active = true;
  const { cancelSignal, cancel } = makeCancelSignal();
  let work;
  try {
    signal?.throwIfAborted();
    signal?.addEventListener('abort', cancel, { once: true });
    const target = await checkedOutput(outputRoot, scene.output_path);
    for (const resource of [browserExecutable, fontPath]) {
      if (!resource || !isAbsolute(resource) || !(await stat(resource)).isFile()) {
        throw failure('E_RENDER_FAILED', 'Explicit local browser and font required');
      }
    }
    const font = await readFile(fontPath);
    checkGlyphs(font, scene.props.title);
    const serveUrl = await chapterBundle(font);
    signal?.throwIfAborted();
    const options = {
      serveUrl, browserExecutable: resolve(browserExecutable), cancelSignal, logLevel: 'error',
      chromeMode: /headless[-_]shell/i.test(basename(browserExecutable)) ? 'headless-shell' : 'chrome-for-testing',
      chromiumOptions: { flags: { 'host-resolver-rules': 'MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1' } },
      onBrowserDownload: () => { throw failure('E_RENDER_FAILED', 'Browser download disabled'); },
      inputProps: { title: scene.props.title, width: scene.width, height: scene.height, durationInFrames: scene.duration_frames },
    };
    const composition = await selectComposition({ ...options, id: 'ChapterTitle' });
    const progress = segmentProgress(scene, (event) => { if (!signal?.aborted) onProgress?.(event); });
    work = await mkdtemp(join(dirname(target), '.chapter-'));
    const temporary = join(work, 'overlay.mov');
    await renderMedia({ ...options, composition, outputLocation: temporary, overwrite: false,
      codec: 'prores', proResProfile: '4444', imageFormat: 'png', pixelFormat: 'yuva444p10le',
      concurrency: 1, muted: true, disableSharedMemoryCapture: true,
      onProgress: progress.onProgress, onStart: progress.onStart });
    signal?.throwIfAborted();
    const result = progress.result();
    await link(temporary, target); // Atomic no-replace, including a racing creator.
    return result;
  } catch (error) {
    if (signal?.aborted) throw failure('E_CANCELLED', 'Render cancelled');
    if (error?.code === 'E_PATH_FORBIDDEN' || error?.code === 'E_RENDER_FAILED') throw error;
    throw failure('E_RENDER_FAILED', 'Could not render chapter overlay');
  } finally {
    signal?.removeEventListener('abort', cancel);
    try {
      if (work) await rm(work, { recursive: true, force: true, maxRetries: 3 });
    } finally {
      active = false;
    }
  }
}
