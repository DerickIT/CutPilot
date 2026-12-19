// Windows-only driver for the isolated official Wails sample. Node 24, no npm dependencies.
import {spawn} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';

const clip = readFileSync(process.argv[2]); // only use the small generated fixture
assert(clip.length > 0 && clip.length < 1024 * 1024);
const output = new URL('../../evidence/foundation/wails/', import.meta.url);
mkdirSync(output, {recursive: true});
const profile = mkdtempSync(join(tmpdir(), 'wv2-shellprobe-'));
const app = spawn(fileURLToPath(new URL('bin/shellprobe.exe', import.meta.url)), [], {
  stdio: 'inherit', env: {...process.env, SHELLPROBE_PROFILE: profile},
});
console.log('Started isolated shell', app.pid, profile);
let ws;
async function until(label, fn) {
  for (let i = 0; i < 100; i++) {
    if (app.exitCode !== null) throw Error('shell exited ' + app.exitCode);
    const value = await fn();
    if (value) return value;
    await delay(100);
  }
  throw Error('timeout: ' + label);
}
try {
  const port = await until('profile DevToolsActivePort', () => {
    for (const folder of [profile, join(profile, 'EBWebView')]) {
      try {
        const n = Number(readFileSync(join(folder, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
        if (Number.isInteger(n) && n > 0 && n <= 65535) return n;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  });
  const origin = `127.0.0.1:${port}`;
  const page = await until('sample page', async () => {
    const response = await fetch(`http://${origin}/json/list`, {redirect: 'error', signal: AbortSignal.timeout(3000)});
    const pages = await response.json();
    return pages.find(p => p.type === 'page' && new URL(p.url).hostname === 'wails.localhost');
  });
  console.log('page', page.url);
  assert.equal(new URL(page.webSocketDebuggerUrl).origin, `ws://${origin}`);
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('socket timeout')), 4000);
    ws.onopen = () => { clearTimeout(timer); resolve(); };
    ws.onerror = () => { clearTimeout(timer); reject(Error('socket failed')); };
  });
  let id = 0;
  // One command in flight; ignore unsolicited DevTools events.
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const seq = ++id;
    const timer = setTimeout(() => reject(Error('timeout ' + method)), 8000);
    ws.onmessage = event => {
      const r = JSON.parse(event.data);
      if (r.id !== seq) return;
      clearTimeout(timer);
      if (r.error) reject(Error(r.error.message)); else resolve(r.result);
    };
    ws.send(JSON.stringify({id: seq, method, params}));
  });
  const evaluate = async expression => {
    const r = await call('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const clock = () => evaluate(String.raw`document.querySelector('time')?.innerText.match(/\d{2}:\d{2}:\d{2}/)?.[0]`);
  const before = await until('first Go event', clock);
  await evaluate(`document.querySelector('input.input').focus()`);
  await call('Input.insertText', {text: 'ShellProbe'});
  await evaluate(`document.querySelector('button.btn').click()`);
  const greeting = await until('Go reply', () => evaluate(`document.querySelector('output')?.innerText`));
  assert.equal(greeting, 'Hello ShellProbe!');
  // A transparent default WebView background previously left the dark text unreadable.
  assert.equal(await evaluate(`getComputedStyle(document.body).backgroundColor`), 'rgb(255, 255, 255)');
  const screenshot = await call('Page.captureScreenshot');
  writeFileSync(new URL('minimal.png', output), Buffer.from(screenshot.data, 'base64'));
  const after = await until('second Go event', async () => { const t = await clock(); return t !== before && t; });
  console.log('PASS', {greeting, before, after});
  const result = await evaluate(`(async () => {
    const v = document.createElement('video');
    v.muted = true;
    v.src = 'data:video/mp4;base64,${clip.toString('base64')}';
    document.body.append(v);
    try { await v.play(); } catch (err) { return {error: err.message, code: v.error?.code}; }
    await new Promise(resolve => setTimeout(resolve, 750));
    return {width: v.videoWidth, height: v.videoHeight, time: v.currentTime,
            frames: v.getVideoPlaybackQuality().totalVideoFrames, audioBytes: v.webkitAudioDecodedByteCount};
  })()`);
  console.log('muted H.264/AAC data URL', result);
  assert(result.width === 320 && result.height === 180 && result.time > 0 && result.frames >= 2);
  assert(result.audioBytes > 0, 'no AAC decoding evidence');
} finally {
  ws?.close();
  if (app.exitCode === null) app.kill();
}
