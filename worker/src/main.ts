import { Console } from 'node:console';
import { once } from 'node:events';
import { handleRequest } from './rpc/request.js';

// Reserve stdout for JSONL, including when libraries use console.log/info.
globalThis.console = new Console(process.stderr, process.stderr);
const maxBytes = 1 << 20;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

class FrameError extends Error {}

function parse(bytes: Uint8Array): unknown {
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    throw new FrameError('invalid UTF-8');
  }
  try {
    return JSON.parse(text);
  } catch {
    // JSON.parse diagnostics can include request data. Never log them.
    throw new FrameError('invalid JSON');
  }
}

async function serve(): Promise<void> {
  // Hold at most one frame plus a possible CR. Reject oversize before LF/EOF.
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

      const reply = handleRequest(parse(line.subarray(0, length)));
      if (!reply) throw new FrameError('not an identifiable request');
      const json = JSON.stringify(reply.response);
      if (Buffer.byteLength(json) > maxBytes) throw new FrameError('response exceeds 1 MiB');
      if (!process.stdout.write(json + '\n')) await once(process.stdout, 'drain');
      if (reply.shutdown) return;
      used = 0;
      start = lf + 1;
    }
  }
  if (used) throw new FrameError('truncated frame at EOF');
}

try {
  await serve();
} catch (error) {
  // No valid correlation id: fail the channel rather than inventing a response.
  console.error('[worker]', error instanceof FrameError ? error.message : 'stdio failure');
  process.exitCode = 1;
}
