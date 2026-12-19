import envelope from '../../../docs/contracts/rpc-envelope.schema.json' with { type: 'json' };

// Bun embeds the shared contract in main.mjs; no runtime path back to the repo.
const request = envelope.oneOf.find((branch) => branch.properties.kind.const === 'request')!;
const version = request.properties.v.const;

type ObjectValue = Record<string, unknown>;
function object(value: unknown): value is ObjectValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function handleRequest(value: unknown) {
  if (!object(value) || value.kind !== request.properties.kind.const ||
      typeof value.id !== 'string' || value.id.length < request.properties.id!.minLength) {
    return null;
  }
  const base = { v: version, kind: 'response', id: value.id };
  const reject = (message: string, code = 'E_SCHEMA_INVALID') => ({
    response: { ...base, ok: false, error: { code, message, retryable: false } },
    shutdown: false,
  });
  const { method, params } = value;
  if (value.v !== version || !request.required.every((key) => Object.hasOwn(value, key)) ||
      Object.keys(value).some((key) => !Object.hasOwn(request.properties, key)) ||
      typeof method !== 'string' || !method.length || !object(params)) {
    return reject('Invalid v1 request envelope');
  }

  switch (method) {
    case 'worker.hello': {
      if (Object.keys(params).length !== 1 || params.version !== version) {
        return reject('Expected worker.hello version 1');
      }
      const result = { version, capabilities: [], runtime_paths: { node: process.execPath } };
      return { response: { ...base, ok: true, result }, shutdown: false };
    }
    case 'worker.shutdown': {
      const grace = params.grace_ms;
      if (Object.keys(params).length !== 1 || typeof grace !== 'number' ||
          !Number.isSafeInteger(grace) || grace < 0) {
        return reject('Expected non-negative integer grace_ms');
      }
      return { response: { ...base, ok: true, result: { accepted: true } }, shutdown: true };
    }
    case 'agent.start':
    case 'agent.abort':
      return reject('Pi agent unavailable', 'E_MODEL_TOOLS');
    case 'render.segment':
      return reject('Remotion unavailable', 'E_RENDER_FAILED');
    default:
      return reject('Unknown worker method');
  }
}
