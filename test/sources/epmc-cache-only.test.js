import browserPino from 'pino/browser'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindFunction, loadFragments } from '../support/fragments.js'

afterEach(() => {
  vi.restoreAllMocks()
})

const YEAR = new Date().getFullYear()

// Loads epmc.coffee with the browser logger, and builds a request context whose index, files and fetch are stubs.
// cached is the src_epmc record the index holds (or none); file is the saved full text (or none).
const load = ({ cacheOnly, cached, notinepmc, file } = {}) => {
  const lines = []
  vi.spyOn(console, 'log').mockImplementation((line) => {
    if (typeof line === 'string' && line.startsWith('{')) lines.push(JSON.parse(line))
  })
  const fs = {
    readFile: vi.fn(async () => { if (file === undefined) throw new Error('ENOENT'); return Buffer.from(file) }),
    writeFile: vi.fn(async () => {}),
  }
  const settings = cacheOnly === undefined ? {} : { src_cache_only: cacheOnly }
  const { P } = loadFragments(['worker/src/sources/epmc.coffee', 'worker/src/utilities/logger.coffee'], { settings: { log_level: 'info', ...settings }, globals: { pino: browserPino, fs } })
  const fetch = vi.fn(async (url) => url.includes('/search?')
    ? { hitCount: 1, resultList: { result: [{ id: '1', pmcid: 'PMC1', doi: '10.1234/abc', inEPMC: 'Y' }] } }
    : '<article><permissions>x</permissions></article>')
  // @src.epmc is the index: called with a query it answers from cached, called with a record it saves it.
  const index = vi.fn(async (q) => typeof q === 'string' && cached ? { hits: { total: 1, hits: [{ _source: cached }] } } : undefined)
  const ctx = { params: {}, S: { directory: '/data' }, fetch, waitUntil: () => {}, date: async () => `${YEAR}-11-30`, src: { epmc: index } }
  for (const name of ['search', 'doi', 'pmc', 'licence', 'xml']) index[name] = bindFunction(ctx, P.src.epmc[name])
  index.notinepmc = vi.fn(async (rec) => typeof rec === 'string' ? notinepmc : undefined)
  const events = (name) => lines.filter((line) => line['event.name'] === name)
  return { ctx, fetch, fs, index, events }
}

const recent = { id: '1', doi: '10.1234/abc', pmcid: 'PMC1', pubYear: String(YEAR) }

describe('Europe PMC with src_cache_only', () => {
  it('returns the cached record for a DOI, however recent, without calling Europe PMC', async () => {
    const { ctx, fetch } = load({ cacheOnly: ['epmc'], cached: recent })
    expect(await ctx.src.epmc.doi('10.1234/abc')).toEqual(recent)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('returns the cached record for a PMCID without calling Europe PMC', async () => {
    const { ctx, fetch } = load({ cacheOnly: ['epmc'], cached: recent })
    expect(await ctx.src.epmc.pmc('PMC1')).toEqual(recent)
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([['doi', '10.1234/abc'], ['pmc', 'PMC1']])('for an uncached %s, returns nothing, records nothing as missing, and says at info that it skipped the call', async (fn, ident) => {
    const { ctx, fetch, index, events } = load({ cacheOnly: ['epmc'] })
    expect(await ctx.src.epmc[fn](ident)).toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
    expect(index.notinepmc.mock.calls.filter(([rec]) => typeof rec === 'object')).toEqual([])
    expect(events('oaworks.api.src.skipped')).toEqual([expect.objectContaining({
      level: 'info',
      'oaworks.api.src.source': 'epmc',
      'oaworks.api.src.call': 'search',
      'oaworks.api.src.ident': expect.stringContaining(ident.replace('PMC', '')),
      'oaworks.api.src.skip_reason': 'cache_only',
    })])
  })

  it('takes the setting as a single name too', async () => {
    const { ctx, fetch } = load({ cacheOnly: 'epmc' })
    await ctx.src.epmc.doi('10.1234/abc')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reads the saved full text, even on a refresh', async () => {
    const { ctx, fetch } = load({ cacheOnly: ['epmc'], file: '<article/>' })
    expect(await ctx.src.epmc.xml('PMC1', recent, true)).toBe('<article/>')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('without a saved full text, calls neither Europe PMC nor the NCBI fallback', async () => {
    const { ctx, fetch, events } = load({ cacheOnly: ['epmc'] })
    expect(await ctx.src.epmc.xml('PMC1', recent)).toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
    expect(events('oaworks.api.src.skipped')).toEqual([expect.objectContaining({ 'oaworks.api.src.call': 'xml', 'oaworks.api.src.ident': 'PMC1' })])
  })

  it('does not record the licence as not found when it had no full text to read', async () => {
    const { ctx, fetch, index } = load({ cacheOnly: ['epmc'] })
    const rec = { ...recent }
    expect(await ctx.src.epmc.licence('PMC1', rec)).toBeUndefined()
    expect(rec.calculated_licence).toBeUndefined()
    expect(index.mock.calls.filter(([q]) => typeof q !== 'string')).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('still works out the licence from a saved full text', async () => {
    const { ctx } = load({ cacheOnly: ['epmc'], file: '<article><permissions>x</permissions></article>' })
    expect(await ctx.src.epmc.licence('PMC1', { ...recent })).toEqual({ licence: 'non-standard-licence', source: 'epmc_xml_permissions' })
  })

  it('leaves Europe PMC alone when another source is cache only', async () => {
    const { ctx, fetch, events } = load({ cacheOnly: ['crossref'] })
    await ctx.src.epmc.doi('10.1234/abc')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(events('oaworks.api.src.skipped')).toEqual([])
  })
})

describe('Europe PMC without src_cache_only (unchanged)', () => {
  it('asks Europe PMC again about a recent cached record', async () => {
    const { ctx, fetch } = load({ cached: recent })
    await ctx.src.epmc.doi('10.1234/abc')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][0]).toContain('/search?query=DOI:10.1234/abc')
  })

  it('records a DOI Europe PMC answers with no hits as not in Europe PMC', async () => {
    const { ctx, fetch, index } = load()
    fetch.mockImplementation(async () => ({ hitCount: 0, resultList: { result: [] } }))
    expect(await ctx.src.epmc.doi('10.1234/abc')).toBeUndefined()
    expect(index.notinepmc).toHaveBeenCalledWith(expect.objectContaining({ doi: '10.1234/abc' }))
  })

  it('records the licence as not found when the full text has no licence', async () => {
    const { ctx, fetch } = load()
    fetch.mockImplementation(async () => '<article/>')
    const rec = { ...recent }
    await ctx.src.epmc.licence('PMC1', rec)
    expect(rec.calculated_licence).toEqual({ licence: 'not found' })
  })
})
