import {
  TransportProtocolError,
  createFixtureTransport,
  createTransport,
  decodeInt64,
  decodeTransportResponse,
  decodeUint64,
  encodeInt64,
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

  it('serializes signed microsecond request fields without precision loss', async () => {
    const invoker: TransportInvoker = {
      invoke(_capability, request) {
        expect(request).toEqual({ time_us: '-9223372036854775808' })
        return { ok: true, data: { image: '' } }
      },
    }
    await expect(createTransport({ invoker }).inspectPreviewFrame({ timeUs: -(1n << 63n) })).resolves.toEqual({ ok: true, data: { image: '' } })
  })

  it('provides a working fixture fallback with bigint timeline values', async () => {
    const response = await createFixtureTransport().projectSummary()
    expect(response.ok).toBe(true)
    expect(response.data?.durationUs).toBe(10_000_000n)
    await expect(createTransport().findWords({ query: '课' })).resolves.toMatchObject({ ok: true, data: { words: expect.any(Array) } })
  })
})
