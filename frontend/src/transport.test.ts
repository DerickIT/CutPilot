import {
  TransportProtocolError,
  createFixtureTransport,
  createTransport,
  decodeInt64,
  decodeTransportResponse,
  decodeUint64,
  encodeInt64,
  hasWailsBridge,
  type TransportInvoker,
} from './transport'

describe('transport envelope', () => {
  it('decodes a successful response and preserves warnings', () => {
    expect(decodeTransportResponse({ ok: true, data: { value: 3 }, warnings: ['stale preview'] }, (data) => data)).toEqual({
      ok: true,
      data: { value: 3 },
      warnings: ['stale preview'],
    })
  })

  it('decodes a typed failure without attempting a data payload', () => {
    expect(decodeTransportResponse({ ok: false, error: { code: 'invalid_range', path: 'range', message: 'range is invalid', hint: 'Use a half-open range' } }, () => {
      throw new Error('data decoder should not run')
    })).toEqual({
      ok: false,
      error: { code: 'invalid_range', path: 'range', message: 'range is invalid', hint: 'Use a half-open range' },
    })
  })

  it.each([
    { ok: true, data: {}, error: { code: 'bad', message: 'not allowed' } },
    { ok: false, data: {}, error: { code: 'bad', message: 'not allowed' } },
    { ok: false },
  ])('rejects malformed mutually exclusive envelope %#', (response) => {
    expect(() => decodeTransportResponse(response, (data) => data)).toThrow(TransportProtocolError)
  })

  it('rejects malformed error details', () => {
    expect(() => decodeTransportResponse({ ok: false, error: { code: 'bad', message: 42 } }, (data) => data)).toThrow('error.message must be a string')
  })
})

describe('signed and unsigned integer wire values', () => {
  it('accepts decimal strings and safe JSON numbers', () => {
    expect(decodeInt64('-9223372036854775808')).toBe(-(1n << 63n))
    expect(decodeInt64('9223372036854775807')).toBe((1n << 63n) - 1n)
    expect(decodeInt64(42)).toBe(42n)
    expect(decodeUint64('18446744073709551615')).toBe((1n << 64n) - 1n)
  })

  it('rejects unsafe numeric JSON values and out of range integers', () => {
    expect(() => decodeInt64(Number.MAX_SAFE_INTEGER + 1)).toThrow('safe integer')
    expect(() => decodeInt64('9223372036854775808')).toThrow('outside its integer range')
    expect(() => decodeUint64('-1')).toThrow('outside its integer range')
    expect(() => decodeUint64('18446744073709551616')).toThrow('outside its integer range')
  })

  it('encodes int64 values as decimal strings', () => {
    expect(encodeInt64(-123n, 'time_us')).toBe('-123')
    expect(() => encodeInt64(1n << 63n)).toThrow('outside its integer range')
  })
})

describe('Wails bridge detection', () => {
  it.each([
    { chrome: { webview: { postMessage: () => undefined } } },
    { webkit: { messageHandlers: { external: { postMessage: () => undefined } } } },
    { wails: { invoke: () => undefined } },
  ])('recognizes a supported desktop bridge', (environment) => {
    expect(hasWailsBridge(environment)).toBe(true)
  })

  it.each([
    undefined,
    {},
    { chrome: { webview: {} } },
    { webkit: { messageHandlers: { external: { postMessage: 'unavailable' } } } },
    { wails: { invoke: null } },
  ])('keeps browser-like environments fixture-only', (environment) => {
    expect(hasWailsBridge(environment)).toBe(false)
  })
})

describe('injected transport and fixture fallback', () => {
  it('routes capability calls through the injected invoker and converts microseconds', async () => {
    const calls: Array<{ capability: string; request: unknown }> = []
    const invoker: TransportInvoker = {
      invoke(capability, request) {
        calls.push({ capability, request })
        return {
          ok: true,
          data: {
            project_id: 'p1',
            revision: '9007199254740993',
            duration_us: '9223372036854775807',
            asset_count: 1,
            clip_count: 2,
            word_count: 3,
          },
        }
      },
    }

    const transport = createTransport({ invoker })
    await expect(transport.projectSummary()).resolves.toEqual({
      ok: true,
      data: {
        projectId: 'p1',
        revision: 9007199254740993n,
        durationUs: 9223372036854775807n,
        assetCount: 1,
        clipCount: 2,
        wordCount: 3,
      },
    })
    expect(calls).toEqual([{ capability: 'project_summary', request: {} }])
  })

  it('sends project and revision identity with decimal-string preview time', async () => {
    const invoker: TransportInvoker = {
      invoke(capability, request) {
        expect(capability).toBe('inspect_preview_frame')
        expect(request).toEqual({ project_id: 'p1', revision: '9007199254740993', time_us: '-1' })
        return {
          ok: true,
          data: {
            image: 'iVBORw0KGgo=', mime_type: 'image/png', encoding: 'base64',
            time_us: '-1', source_revision: '9007199254740993', width: 320, height: 180,
          },
        }
      },
    }
    await expect(createTransport({ invoker }).inspectPreviewFrame({ projectId: 'p1', revision: 9007199254740993n, timeUs: -1n })).resolves.toEqual({
      ok: true,
      data: {
        image: 'iVBORw0KGgo=', mimeType: 'image/png', encoding: 'base64',
        timeUs: -1n, sourceRevision: 9007199254740993n, width: 320, height: 180,
      },
    })
  })

  it('rejects malformed preview image metadata and dimensions', async () => {
    const invoker: TransportInvoker = {
      invoke() {
        return { ok: true, data: { image: 'iVBORw0KGgo=', mime_type: 'image/jpeg', encoding: 'base64', time_us: '0', source_revision: '0', width: 1, height: 1 } }
      },
    }
    await expect(createTransport({ invoker }).inspectPreviewFrame({ projectId: 'p1', revision: 0n, timeUs: 0n })).rejects.toThrow('mime_type must be image/png')
  })

  it('provides a working fixture fallback with bigint timeline values', async () => {
    const response = await createFixtureTransport().projectSummary()
    expect(response.ok).toBe(true)
    expect(response.data?.durationUs).toBe(10_000_000n)
    await expect(createTransport().findWords({ query: '课' })).resolves.toMatchObject({ ok: true, data: { words: expect.any(Array) } })
  })

  it('encodes playback revision and decodes its job and same-origin media URL', async () => {
    const invoker: TransportInvoker = {
      invoke(capability, request) {
        expect(capability).toBe('prepare_playback')
        expect(request).toEqual({ project_id: 'p1', source_revision: '9007199254740993' })
        return {
          ok: true,
          data: {
            job: {
              project_id: 'p1', id: 'playback-r1', identity: 'render:1', kind: 'playback',
              source_revision: '9007199254740993', status: 'running', progress: 0, retry_count: 0,
            },
            url: '/media/playback?id=playback-r1&revision=9007199254740993',
          },
        }
      },
    }

    await expect(createTransport({ invoker }).preparePlayback?.({ projectId: 'p1', sourceRevision: 9007199254740993n })).resolves.toEqual({
      ok: true,
      data: {
        job: {
          projectId: 'p1', id: 'playback-r1', identity: 'render:1', kind: 'playback',
          sourceRevision: 9007199254740993n, status: 'running', progress: 0, retryCount: 0,
        },
        url: '/media/playback?id=playback-r1&revision=9007199254740993',
      },
    })
  })
})
