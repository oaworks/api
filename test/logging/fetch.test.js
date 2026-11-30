import browserPino from 'pino/browser'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadFragments } from '../support/fragments.js'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// A fake fetch that answers every call with the given status and body.
const answer = (status, body = '{"ok":true}', headers = {}) => vi.fn(async () => ({
  status,
  text: async () => body,
  headers: new Headers(headers),
}))

// Loads fetch.coffee with the browser logger, which writes through console.log, and collects the JSON lines.
const load = ({ settings = {}, log_level = 'debug' } = {}) => {
  const lines = []
  vi.spyOn(console, 'log').mockImplementation((line) => {
    if (typeof line === 'string' && line.startsWith('{')) lines.push(JSON.parse(line))
  })
  const { P } = loadFragments(['worker/src/utilities/fetch.coffee', 'worker/src/utilities/logger.coffee'], { settings: { log_level, ...settings }, globals: { pino: browserPino } })
  const ctx = { params: {}, sleep: vi.fn(async () => {}), log: async () => {}, rate: vi.fn(async () => undefined) }
  const call = (url, params) => P.fetch.call(ctx, url, params)
  const events = (name) => lines.filter((line) => line['event.name'] === name)
  return { ctx, call, lines, events }
}

describe('the third-party call line', () => {
  it('logs the host, path, method, status and time of a call, without the query string', async () => {
    vi.stubGlobal('fetch', answer(200, '{"ok":true}', { 'content-length': '11' }))
    const { call, events } = load()
    const res = await call('https://api.openalex.org/works/doi:10.1234/abc?mailto=someone@example.org&api_key=secret')
    expect(res).toEqual({ ok: true })
    expect(events('oaworks.api.fetch.finished')).toEqual([expect.objectContaining({
      level: 'debug',
      'server.address': 'api.openalex.org',
      'url.path': '/works/doi:10.1234/abc',
      'http.request.method': 'GET',
      'http.response.status_code': 200,
      'http.response.body.size': 11,
      'oaworks.api.fetch.rate.wait': 0,
      'oaworks.api.fetch.duration': expect.any(Number),
    })])
    const written = JSON.stringify(events('oaworks.api.fetch.finished'))
    expect(written).not.toContain('someone@example.org')
    expect(written).not.toContain('secret')
  })

  it('logs the rate group and how long the limiter held the call', async () => {
    vi.stubGlobal('fetch', answer(200))
    const { ctx, call, events } = load()
    ctx.rate = vi.fn(async () => Date.now() + 2000)
    await call('https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=DOI:10.1234/abc', { rate: ['ebi', 8] })
    const [line] = events('oaworks.api.fetch.finished')
    expect(line['oaworks.api.fetch.rate.group']).toBe('ebi')
    expect(line['oaworks.api.fetch.rate.wait']).toBeGreaterThan(1.9)
    expect(line['oaworks.api.fetch.rate.wait']).toBeLessThanOrEqual(2)
    expect(ctx.sleep).toHaveBeenCalled()
  })

  it('takes the host as the rate group when only a rate is given', async () => {
    vi.stubGlobal('fetch', answer(200))
    const { ctx, call, events } = load()
    await call('https://api.crossref.org/works/10.1234/abc', { rate: 10 })
    expect(events('oaworks.api.fetch.finished')[0]['oaworks.api.fetch.rate.group']).toBe('api.crossref.org')
    expect(ctx.rate).toHaveBeenCalled()
  })

  it.each([404, 429, 503])('logs status %i, which the caller never sees', async (status) => {
    vi.stubGlobal('fetch', answer(status, 'nope'))
    const { call, events } = load()
    await call('https://api.unpaywall.org/v2/10.1234/abc')
    expect(events('oaworks.api.fetch.finished')).toEqual([expect.objectContaining({ 'http.response.status_code': status })])
  })

  it('logs a call that throws, with the error type', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw Object.assign(new TypeError('fetch failed'), { code: 'ECONNRESET' }) }))
    const { call, events } = load()
    expect(await call('https://www.ebi.ac.uk/europepmc/webservices/rest/PMC1/fullTextXML')).toBeUndefined()
    expect(events('oaworks.api.fetch.failed')).toEqual([expect.objectContaining({
      level: 'debug',
      'server.address': 'www.ebi.ac.uk',
      'error.type': 'ECONNRESET',
    })])
    expect(events('oaworks.api.fetch.finished')).toEqual([])
  })

  it.each([
    'http://127.0.0.1:9200/paradigm_report_works/_search',
    'http://localhost:3003/rate?rated',
    'https://idx.example.net/paradigm_report_queued/_count',
    'https://bg.api.example.net/report/works',
  ])('writes no line for our own services: %s', async (url) => {
    vi.stubGlobal('fetch', answer(200))
    const { call, lines } = load({ settings: { index: { url: 'https://user:pass@idx.example.net' }, bg: 'https://bg.api.example.net' } })
    await call(url)
    expect(lines.filter((line) => (line['event.name'] || '').startsWith('oaworks.api.fetch.'))).toEqual([])
  })

  it('writes nothing at the default info level', async () => {
    vi.stubGlobal('fetch', answer(200))
    const { call, lines } = load({ log_level: 'info' })
    await call('https://api.openalex.org/works/W1')
    expect(lines).toEqual([])
  })
})
