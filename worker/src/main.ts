import { Console } from 'node:console';
import { createWorker, FrameError } from './rpc/request.js';

// Reserve stdout for JSONL, including diagnostics from dynamically loaded SDKs.
globalThis.console = new Console(process.stderr, process.stderr);
const maxBytes = 1 << 20;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
let output = Promise.resolve();
let queued = 0;
let writeError: unknown;
let failed = false;

function parse(bytes: Uint8Array): unknown {
  let text: string;
  try { text = decoder.decode(bytes); }
  catch { throw new FrameError('invalid UTF-8'); }
  try {
    const value: unknown = JSON.parse(text);
    // JSON.parse alone accepts duplicate/escaped duplicate keys. Go and Node
    // must not disagree about which id, run, profile or approval field applies.
    let cursor = 0;
    const ws = () => { while (/\s/.test(text[cursor] ?? '') && cursor < text.length) cursor++; };
    const stringToken = () => {
      const start = cursor++;
      while (cursor < text.length) {
        if (text[cursor++] === '"') return text.slice(start, cursor);
        if (text[cursor - 1] === '\\') cursor++;
      }
      throw new Error();
    };
    const scan = (depth = 0): void => {
      if (depth > 64) throw new Error();
      ws();
      const token = text[cursor++];
      if (token === '{') {
        const keys = new Set<string>(); ws();
        if (text[cursor] === '}') { cursor++; return; }
        do {
          ws(); const key: string = JSON.parse(stringToken());
          if (keys.has(key)) throw new Error();
          keys.add(key); ws(); cursor++; scan(depth + 1); ws();
        } while (text[cursor++] === ',');
      } else if (token === '[') {
        ws(); if (text[cursor] === ']') { cursor++; return; }
        do { scan(depth + 1); ws(); } while (text[cursor++] === ',');
      } else if (token === '"') { cursor--; stringToken(); }
      else { while (cursor < text.length && !/[\s,}\]]/.test(text[cursor])) cursor++; }
    };
    scan();
    return value;
  } catch { throw new FrameError('invalid JSON'); }
}

const worker = createWorker({
  send(frame) {
    if (failed || writeError) throw new FrameError('stdio failure');
    const json = JSON.stringify(frame);
    if (Buffer.byteLength(json) > maxBytes) throw new FrameError('response exceeds 1 MiB');
    if (++queued > 64) throw new FrameError('output queue exceeds limit');
    output = output.then(() => new Promise<void>((resolve, reject) => {
      process.stdout.write(json + '\n', error => error ? reject(error) : resolve());
    })).catch(() => {
      writeError = new FrameError('stdio failure');
      worker.cancelAll();
      process.stdin.destroy();
    }).finally(() => { queued--; });
  },
  // Keep the installed SDK trees outside the Bun bundle; imports are application
  // constants, never paths from a profile, source video, transcript or plan.
  loadPi: () => import(new URL('../src/agent/pi.mjs', import.meta.url).href),
  loadRender: () => import(new URL('../src/render/index.mjs', import.meta.url).href),
});

async function serve(): Promise<void> {
  await worker.ready();
  const line = Buffer.alloc(maxBytes + 1);
  let used = 0;
  for await (const chunk of process.stdin) {
    let start = 0;
    while (start < chunk.length) {
      const lf = chunk.indexOf(0x0a, start);
      const end = lf < 0 ? chunk.length : lf;
      const size = used + end - start;
      if (size > line.length) throw new FrameError('request exceeds 1 MiB');
      chunk.copy(line, used, start, end);
      used = size;
      const length = line[used - 1] === 0x0d ? used - 1 : used;
      if (length > maxBytes) throw new FrameError('request exceeds 1 MiB');
      if (lf < 0) break;
      // Dispatch must never await Pi, rendering, or a reverse Go tool reply here.
      const result = worker.receive(parse(line.subarray(0, length)));
      used = 0;
      if (result.shutdown !== undefined) {
        process.stdin.destroy();
        await worker.finish(result.shutdown);
        await output;
        return;
      }
      start = lf + 1;
    }
  }
  if (used) throw new FrameError('truncated frame at EOF');
  if (writeError) throw writeError;
}

try {
  await serve();
} catch (error) {
  failed = true;
  console.error('[worker]', error instanceof FrameError ? error.message : 'stdio failure');
  process.exitCode = 1;
} finally {
  await worker.finish();
  await output;
  // A bounded shutdown must not keep an idle pipe or stalled SDK alive. Only this
  // worker process is ended; normal cancellation first reaches SDK child cleanup.
  process.exit(process.exitCode ?? 0);
}
