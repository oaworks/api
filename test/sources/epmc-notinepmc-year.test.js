import browserPino from 'pino/browser'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindFunction, loadFragments } from '../support/fragments.js'

afterEach(() => {
  vi.restoreAllMocks()
})

const YEAR = new Date().getFullYear()

// Loads epmc.coffee with stubbed index, notinepmc store and fetch. Europe PMC answers every search with no hits.
// The notinepmc store keeps what is written to it, keyed as the app keys it, so a second lookup sees the first one's record.
const load = () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const { P } = loadFragments(['worker/src/sources/epmc.coffee', 'worker/src/utilities/logger.coffee'], { settings: { log_level: 'info' }, globals: { pino: browserPino, fs: {} } })
  const fetch = vi.fn(async () => ({ hitCount: 0, resultList: { result: [] } }))
  const index = vi.fn(async () => undefined) // nothing held in src_epmc
  const store = {}
  const ctx = { params: {}, S: {}, fetch, waitUntil: () => {}, date: async () => `${YEAR}-11-30`, src: { epmc: index } }
  for (const name of ['search', 'doi', 'pmc']) index[name] = bindFunction(ctx, P.src.epmc[name])
  index.notinepmc = vi.fn(async (rec) => {
    if (typeof rec === 'string') return store[rec.replace(/\//g, '_').toLowerCase()]
    store[rec.id.replace(/\//g, '_').toLowerCase()] = rec
  })
  return { ctx, fetch, store }
}

describe('Europe PMC "not in Europe PMC" records and the year', () => {
  it.each([['doi', '10.1234/old'], ['pmc', 'PMC123']])('%s: with an old year, the record keeps it and the next lookup within 28 days is skipped', async (fn, ident) => {
    const { ctx, fetch, store } = load()
    await ctx.src.epmc[fn](ident, undefined, YEAR - 10)
    expect(Object.values(store)).toEqual([expect.objectContaining({ year: YEAR - 10 })])
    await ctx.src.epmc[fn](ident, undefined, YEAR - 10)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([['doi', '10.1234/old'], ['pmc', 'PMC123']])('%s: without a year, every lookup asks Europe PMC again (why the caller must pass one)', async (fn, ident) => {
    const { ctx, fetch, store } = load()
    await ctx.src.epmc[fn](ident)
    expect(Object.values(store)).toEqual([expect.objectContaining({ year: undefined })])
    await ctx.src.epmc[fn](ident)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('a recent year still asks again, as designed: recent work may yet appear in Europe PMC', async () => {
    const { ctx, fetch } = load()
    await ctx.src.epmc.doi('10.1234/new', undefined, YEAR)
    await ctx.src.epmc.doi('10.1234/new', undefined, YEAR)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('report works processing passes the year to Europe PMC', () => {
  // The call is deep inside P.report.works.process, which needs most of the app to run, so this checks the source line itself.
  it('calls epmc.doi and epmc.pmc with rec.published_year', async () => {
    const fs = await import('node:fs')
    const src = fs.readFileSync(new URL('../../worker/src/report.coffee', import.meta.url), 'utf8')
    expect(src).toMatch(/await @src\.epmc\.pmc\(rec\.PMCID, [^,]+, rec\.published_year\)/)
    expect(src).toMatch(/await @src\.epmc\.doi rec\.DOI, [^,]+, rec\.published_year/)
  })
})
