import nodeCrypto, { createHash } from 'node:crypto'
import browserPino from 'pino/browser'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindFunction, loadFragments } from '../support/fragments.js'

// IE-97: Europe PMC damping. Written before the code, from work/427/epmc-damping-onepager.md (nOAh records).
// Contract under test:
//   setting  epmc_damp: { light: 7, heavy: 28 }   (absent = today's behaviour, the kill switch)
//   due      = no checkedAt  or  now - checkedAt > N days  or  (epochDay % N == hash(ident) % N  and  checkedAt not today)
//   hash     = parseInt(sha1(lowercased DOI or PMCID).slice(0, 8), 16)
//   states   never_seen | not_in_epmc | no_fulltext | fulltext;  age under3 | 3plus | unknown (unknown damps light)
//   light    not_in_epmc or no_fulltext, under 3 years or unknown;  heavy  everything else
//   log      one info line per decision, event oaworks.api.src.epmc.damp (fields below)
//   undated  a held record with no checkedAt: asked on its slot day, otherwise saved with checkedAt = its last slot day

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const DAY = 86400000
const YEAR = new Date().getFullYear()
const OLD = YEAR - 10
const hash = (ident) => parseInt(createHash('sha1').update(ident.toLowerCase()).digest('hex').slice(0, 8), 16)

// A time (noon UTC) on a day that is, or is not, the ident's slot day for period n.
const slotDay = (ident, n, wanted = true) => {
  let day = Math.floor(Date.UTC(YEAR, 5, 1) / DAY)
  while ((day % n === hash(ident) % n) !== wanted) day++
  return day * DAY + DAY / 2
}

// Loads epmc.coffee with stubbed index, notinepmc store, saved files and fetch, at a fixed time.
// cached: the src_epmc record held; notin: the notinepmc record held; file: the saved full text.
// found: what a Europe PMC search returns (a record, or nothing).
const load = ({ now, damp = { light: 7, heavy: 28 }, cached, notin, file, found } = {}) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now ?? Date.UTC(YEAR, 5, 1, 12))
  const lines = []
  vi.spyOn(console, 'log').mockImplementation((line) => {
    if (typeof line === 'string' && line.startsWith('{')) lines.push(JSON.parse(line))
  })
  const fs = {
    readFile: vi.fn(async () => { if (file === undefined) throw new Error('ENOENT'); return Buffer.from(file) }),
    writeFile: vi.fn(async () => {}),
  }
  const settings = { log_level: 'info', ...(damp ? { epmc_damp: damp } : {}) }
  const { P } = loadFragments(['worker/src/sources/epmc.coffee', 'worker/src/utilities/logger.coffee'], { settings, globals: { pino: browserPino, fs, crypto: nodeCrypto } })
  const fetch = vi.fn(async (url) => {
    if (url.includes('/search?')) return found ? { hitCount: 1, resultList: { result: [found] } } : { hitCount: 0, resultList: { result: [] } }
    return '<article><permissions>x</permissions></article>'
  })
  const saved = []
  const index = vi.fn(async (q, rec) => {
    if (typeof q === 'string' && rec === undefined) return cached ? { hits: { total: 1, hits: [{ _source: cached }] } } : undefined
    saved.push(...[].concat(rec ?? q))
  })
  const ctx = { params: {}, S: { directory: '/data' }, fetch, waitUntil: () => {}, date: async () => `${YEAR}-06-01`, src: { epmc: index } }
  for (const name of ['search', 'doi', 'pmc', 'licence', 'xml']) index[name] = bindFunction(ctx, P.src.epmc[name])
  const notinWrites = []
  index.notinepmc = vi.fn(async (rec) => {
    if (typeof rec === 'string') return notin
    notinWrites.push(rec)
  })
  const searches = () => fetch.mock.calls.filter(([url]) => url.includes('/search?')).length
  const decisions = () => lines.filter((line) => line['event.name'] === 'oaworks.api.src.epmc.damp')
  return { ctx, fetch, fs, saved, notinWrites, searches, decisions }
}

const daysAgo = (now, n) => now - n * DAY

describe('Europe PMC damping: what a lookup does in each state', () => {
  it('A. never seen: asks, stamps checkedAt on the saved record, logs retrieved/never_checked', async () => {
    const now = slotDay('10.1234/a', 7, false)
    const { ctx, searches, saved, decisions } = load({ now, found: { id: '1', doi: '10.1234/a', inEPMC: 'N', pubYear: String(YEAR) } })
    await ctx.src.epmc.doi('10.1234/a', undefined, YEAR)
    expect(searches()).toBe(1)
    expect(saved).toEqual([expect.objectContaining({ doi: '10.1234/a', checkedAt: now })])
    expect(decisions()).toEqual([expect.objectContaining({
      level: 'info',
      'oaworks.api.src.source': 'epmc',
      'oaworks.api.src.call': 'doi',
      'oaworks.api.src.ident': '10.1234/a',
      'oaworks.api.src.epmc.state': 'never_seen',
      'oaworks.api.src.epmc.outcome': 'retrieved',
      'oaworks.api.src.epmc.reason': 'never_checked',
    })])
  })

  it('A. never seen and not found: writes a notinepmc record with year and checkedAt', async () => {
    const now = slotDay('10.1234/a', 7, false)
    const { ctx, notinWrites } = load({ now })
    await ctx.src.epmc.doi('10.1234/a', undefined, YEAR)
    expect(notinWrites).toEqual([expect.objectContaining({ doi: '10.1234/a', year: YEAR, checkedAt: now })])
  })

  it('B. not in Europe PMC, under 3 years, off its slot day, checked 2 days ago: damped light', async () => {
    const now = slotDay('10.1234/b', 7, false)
    const { ctx, searches, decisions } = load({ now, notin: { id: '10.1234_b', doi: '10.1234/b', year: YEAR, checkedAt: daysAgo(now, 2) } })
    expect(await ctx.src.epmc.doi('10.1234/b', undefined, YEAR)).toBeUndefined()
    expect(searches()).toBe(0)
    expect(decisions()).toEqual([expect.objectContaining({
      'oaworks.api.src.epmc.state': 'not_in_epmc',
      'oaworks.api.src.epmc.age': 'under3',
      'oaworks.api.src.epmc.damp': 'light',
      'oaworks.api.src.epmc.damp_days': 7,
      'oaworks.api.src.epmc.outcome': 'dampened',
      'oaworks.api.src.epmc.reason': 'not_slot_day',
      'oaworks.api.src.epmc.checked_days_ago': 2,
    })])
  })

  it('B. on its slot day: retrieved, reason slot_day', async () => {
    const now = slotDay('10.1234/b', 7)
    const { ctx, searches, decisions } = load({ now, notin: { id: '10.1234_b', doi: '10.1234/b', year: YEAR, checkedAt: daysAgo(now, 2) } })
    await ctx.src.epmc.doi('10.1234/b', undefined, YEAR)
    expect(searches()).toBe(1)
    expect(decisions()).toEqual([expect.objectContaining({ 'oaworks.api.src.epmc.outcome': 'retrieved', 'oaworks.api.src.epmc.reason': 'slot_day' })])
  })

  it('B. last checked 8 days ago, off its slot day: retrieved by the backstop', async () => {
    const now = slotDay('10.1234/b', 7, false)
    const { ctx, searches, decisions } = load({ now, notin: { id: '10.1234_b', doi: '10.1234/b', year: YEAR, checkedAt: daysAgo(now, 8) } })
    await ctx.src.epmc.doi('10.1234/b', undefined, YEAR)
    expect(searches()).toBe(1)
    expect(decisions()).toEqual([expect.objectContaining({ 'oaworks.api.src.epmc.outcome': 'retrieved', 'oaworks.api.src.epmc.reason': 'backstop' })])
  })

  it('B. on its slot day but already checked today: damped, reason checked_today', async () => {
    const now = slotDay('10.1234/b', 7)
    const { ctx, searches, decisions } = load({ now, notin: { id: '10.1234_b', doi: '10.1234/b', year: YEAR, checkedAt: now - 3600000 } })
    await ctx.src.epmc.doi('10.1234/b', undefined, YEAR)
    expect(searches()).toBe(0)
    expect(decisions()).toEqual([expect.objectContaining({ 'oaworks.api.src.epmc.outcome': 'dampened', 'oaworks.api.src.epmc.reason': 'checked_today' })])
  })

  it.each([[10, 'dampened', 'not_slot_day'], [29, 'retrieved', 'backstop']])('C. not in Europe PMC, 3+ years, checked %i days ago: %s (%s), heavy', async (ago, outcome, reason) => {
    const now = slotDay('10.1234/c', 28, false)
    const { ctx, decisions } = load({ now, notin: { id: '10.1234_c', doi: '10.1234/c', year: OLD, checkedAt: daysAgo(now, ago) } })
    await ctx.src.epmc.doi('10.1234/c', undefined, OLD)
    expect(decisions()).toEqual([expect.objectContaining({
      'oaworks.api.src.epmc.state': 'not_in_epmc', 'oaworks.api.src.epmc.age': '3plus', 'oaworks.api.src.epmc.damp': 'heavy',
      'oaworks.api.src.epmc.damp_days': 28, 'oaworks.api.src.epmc.outcome': outcome, 'oaworks.api.src.epmc.reason': reason,
    })])
  })

  it('B. no year known: damped light, age unknown', async () => {
    const now = slotDay('10.1234/u', 7, false)
    const { ctx, decisions } = load({ now, notin: { id: '10.1234_u', doi: '10.1234/u', checkedAt: daysAgo(now, 2) } })
    await ctx.src.epmc.doi('10.1234/u')
    expect(decisions()).toEqual([expect.objectContaining({ 'oaworks.api.src.epmc.age': 'unknown', 'oaworks.api.src.epmc.damp': 'light' })])
  })

  it('D. in Europe PMC without full text, under 3 years, off its slot day: returns the held record, no call, light', async () => {
    const now = slotDay('10.1234/d', 7, false)
    const held = { id: '4', doi: '10.1234/d', pmcid: 'PMC4', inEPMC: 'N', pubYear: String(YEAR), checkedAt: daysAgo(now, 3) }
    const { ctx, searches, decisions } = load({ now, cached: held })
    expect(await ctx.src.epmc.doi('10.1234/d', undefined, YEAR)).toEqual(held)
    expect(searches()).toBe(0)
    expect(decisions()).toEqual([expect.objectContaining({ 'oaworks.api.src.epmc.state': 'no_fulltext', 'oaworks.api.src.epmc.damp': 'light', 'oaworks.api.src.epmc.outcome': 'dampened' })])
  })

  it('E. in Europe PMC without full text, 3+ years: heavy', async () => {
    const now = slotDay('10.1234/e', 28, false)
    const held = { id: '5', doi: '10.1234/e', inEPMC: 'N', pubYear: String(OLD), checkedAt: daysAgo(now, 10) }
    const { ctx, decisions } = load({ now, cached: held })
    await ctx.src.epmc.doi('10.1234/e', undefined, OLD)
    expect(decisions()).toEqual([expect.objectContaining({ 'oaworks.api.src.epmc.state': 'no_fulltext', 'oaworks.api.src.epmc.damp': 'heavy', 'oaworks.api.src.epmc.outcome': 'dampened' })])
  })

  it('F. full text held, under 3 years: heavy at any age', async () => {
    const now = slotDay('pmc6', 28, false)
    const held = { id: '6', pmcid: 'PMC6', inEPMC: 'Y', pubYear: String(YEAR), checkedAt: daysAgo(now, 10) }
    const { ctx, searches, decisions } = load({ now, cached: held })
    expect(await ctx.src.epmc.pmc('PMC6')).toEqual(held)
    expect(searches()).toBe(0)
    expect(decisions()).toEqual([expect.objectContaining({
      'oaworks.api.src.call': 'pmc', 'oaworks.api.src.ident': 'PMC6',
      'oaworks.api.src.epmc.state': 'fulltext', 'oaworks.api.src.epmc.damp': 'heavy', 'oaworks.api.src.epmc.outcome': 'dampened',
    })])
  })

  describe('an undated record (held from before damping, no checkedAt): asked on its slot day, otherwise given its last slot day and saved', () => {
    const ident = '10.1234/g'
    const held = () => ({ id: '9', doi: ident, inEPMC: 'Y', pubYear: String(OLD) }) // a fresh copy each time: a search stamps checkedAt on what it returns
    const lastSlot = (now, n) => { let d = Math.floor(now / DAY); while (d % n !== hash(ident) % n) d--; return d * DAY }
    it('off its slot day: dampened, and saved with checkedAt = its last slot day', async () => {
      const now = slotDay(ident, 28, false)
      const { ctx, searches, saved, decisions } = load({ now, cached: held(), found: held() })
      await ctx.src.epmc.doi(ident, undefined, OLD)
      expect(searches()).toBe(0)
      expect(saved).toEqual([expect.objectContaining({ id: '9', checkedAt: lastSlot(now, 28), checkedStamped: true })])
      expect(decisions()).toEqual([expect.objectContaining({ 'oaworks.api.src.epmc.outcome': 'dampened', 'oaworks.api.src.epmc.checked_from': 'stamped_now' })])
    })
    it('on its slot day: retrieved', async () => {
      const now = slotDay(ident, 28)
      const { ctx, searches, decisions } = load({ now, cached: held(), found: held() })
      await ctx.src.epmc.doi(ident, undefined, OLD)
      expect(searches()).toBe(1)
      expect(decisions()).toEqual([expect.objectContaining({ 'oaworks.api.src.epmc.outcome': 'retrieved', 'oaworks.api.src.epmc.reason': 'slot_day', 'oaworks.api.src.epmc.checked_from': 'none' })])
    })
    it('seen again later: logged checked_from stamped, not record', async () => {
      const now = slotDay(ident, 28, false)
      const { ctx, searches, decisions } = load({ now, cached: { ...held(), checkedAt: daysAgo(now, 5), checkedStamped: true } })
      await ctx.src.epmc.doi(ident, undefined, OLD)
      expect(searches()).toBe(0)
      expect(decisions()).toEqual([expect.objectContaining({ 'oaworks.api.src.epmc.checked_from': 'stamped', 'oaworks.api.src.epmc.checked_days_ago': 5 })])
    })
    it('a real date reads as record', async () => {
      const now = slotDay(ident, 28, false)
      const { ctx, decisions } = load({ now, cached: { ...held(), checkedAt: daysAgo(now, 5), checkedStamped: false } })
      await ctx.src.epmc.doi(ident, undefined, OLD)
      expect(decisions()).toEqual([expect.objectContaining({ 'oaworks.api.src.epmc.checked_from': 'record' })])
    })
    it('the first real check clears the marker', async () => {
      const now = slotDay(ident, 28)
      const { ctx, searches, saved } = load({ now, cached: { ...held(), checkedAt: daysAgo(now, 5), checkedStamped: true }, found: held() })
      await ctx.src.epmc.doi(ident, undefined, OLD)
      expect(searches()).toBe(1)
      expect(saved).toEqual([expect.objectContaining({ id: '9', checkedAt: now, checkedStamped: false })])
    })
    it('the stamped date is spread: no day after first meeting when every record falls due together', async () => {
      // 280 idents met on the same day; their backstops fall due over the next 28 days, not all on one
      const now = Date.UTC(YEAR, 5, 1, 12)
      const due = new Set()
      for (let i = 0; i < 280; i++) { const id = `10.9/${i}`; let d = Math.floor(now / DAY); while (d % 28 !== hash(id) % 28) d--; due.add(d + 28) }
      expect(due.size).toBeGreaterThan(20)
    })
    it('an undated notinepmc record off its slot day: dampened, and saved with its last slot day', async () => {
      const now = slotDay('10.1234/h', 7, false)
      const { ctx, searches, notinWrites } = load({ now, notin: { id: '10.1234_h', doi: '10.1234/h', year: YEAR } })
      await ctx.src.epmc.doi('10.1234/h', undefined, YEAR)
      expect(searches()).toBe(0)
      expect(notinWrites).toEqual([expect.objectContaining({ id: '10.1234_h', checkedAt: expect.any(Number), checkedStamped: true })])
    })
    it('a work never seen is still asked straight away', async () => {
      const now = slotDay('10.1234/new', 7, false)
      const { ctx, searches, decisions } = load({ now })
      await ctx.src.epmc.doi('10.1234/new', undefined, YEAR)
      expect(searches()).toBe(1)
      expect(decisions()).toEqual([expect.objectContaining({ 'oaworks.api.src.epmc.reason': 'never_checked', 'oaworks.api.src.epmc.checked_from': 'none' })])
    })
  })

  it('an explicit "fetch everything" (refresh true) asks whatever the state, reason everything', async () => {
    const now = slotDay('10.1234/c', 28, false)
    const { ctx, searches, decisions } = load({ now, notin: { id: '10.1234_c', doi: '10.1234/c', year: OLD, checkedAt: daysAgo(now, 1) } })
    await ctx.src.epmc.doi('10.1234/c', true, OLD)
    expect(searches()).toBe(1)
    expect(decisions()).toEqual([expect.objectContaining({ 'oaworks.api.src.epmc.outcome': 'retrieved', 'oaworks.api.src.epmc.reason': 'everything' })])
  })
})

describe('Europe PMC damping: full text', () => {
  const held = (now, checked) => ({ id: '8', pmcid: 'PMC8', inEPMC: 'Y', pubYear: String(YEAR), checkedAt: checked ?? now })

  it('reads the saved file first, even on a refresh, and logs outcome file', async () => {
    const now = slotDay('pmc8', 28)
    const { ctx, fetch, decisions } = load({ now, file: '<article/>' })
    expect(await ctx.src.epmc.xml('PMC8', held(now), true)).toBe('<article/>')
    expect(fetch).not.toHaveBeenCalled()
    expect(decisions()).toEqual([expect.objectContaining({ 'oaworks.api.src.call': 'xml', 'oaworks.api.src.epmc.outcome': 'file' })])
  })

  it('no saved file and the record was not checked today: no fetch from Europe PMC or NCBI, outcome dampened', async () => {
    const now = slotDay('pmc8', 28, false)
    const { ctx, fetch, decisions } = load({ now })
    expect(await ctx.src.epmc.xml('PMC8', held(now, daysAgo(now, 3)))).toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
    expect(decisions()).toEqual([expect.objectContaining({ 'oaworks.api.src.call': 'xml', 'oaworks.api.src.epmc.outcome': 'dampened' })])
  })

  it('no saved file and the record was checked today: fetches once and saves it, outcome retrieved', async () => {
    const now = slotDay('pmc8', 28)
    const { ctx, fetch, fs, decisions } = load({ now })
    expect(await ctx.src.epmc.xml('PMC8', held(now))).toContain('<article>')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fs.writeFile).toHaveBeenCalledTimes(1)
    expect(decisions()).toEqual([expect.objectContaining({ 'oaworks.api.src.call': 'xml', 'oaworks.api.src.epmc.outcome': 'retrieved' })])
  })
})

describe('Europe PMC damping: kill switch (no epmc_damp setting keeps today\'s behaviour)', () => {
  it('an old "not in Europe PMC" record checked within 28 days is skipped, as today', async () => {
    const { ctx, searches, decisions } = load({ damp: null, notin: { id: '10.1234_c', doi: '10.1234/c', year: OLD, checkedAt: Date.now() - DAY } })
    await ctx.src.epmc.doi('10.1234/c', undefined, OLD)
    expect(searches()).toBe(0)
    expect(decisions()).toEqual([])
  })

  it('a recent "not in Europe PMC" record is asked again on every lookup, as today', async () => {
    const { ctx, searches, decisions } = load({ damp: null, notin: { id: '10.1234_b', doi: '10.1234/b', year: YEAR, checkedAt: Date.now() - DAY } })
    await ctx.src.epmc.doi('10.1234/b', undefined, YEAR)
    await ctx.src.epmc.doi('10.1234/b', undefined, YEAR)
    expect(searches()).toBe(2)
    expect(decisions()).toEqual([])
  })
})

describe('report works processing calls Europe PMC without the rebuild\'s refresh', () => {
  // The call sits deep in P.report.works.process, which needs most of the app, so this checks the source line itself.
  it('passes the year, and a refresh only when everything was asked for', async () => {
    const fs = await import('node:fs')
    const src = fs.readFileSync(new URL('../../worker/src/report.coffee', import.meta.url), 'utf8')
    const line = src.split('\n').find((l) => l.includes('@src.epmc.doi rec.DOI'))
    expect(line).toContain('rec.published_year')
    expect(line).not.toMatch(/rec\.DOI, refresh\b/)
    expect(line).toMatch(/everything/)
  })
})
