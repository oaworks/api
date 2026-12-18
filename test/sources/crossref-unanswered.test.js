import browserPino from 'pino/browser'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindFunction, loadFragments } from '../support/fragments.js'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

// A work rebuild when Crossref does not answer (IE-109): the record we hold must stay as it was, and the queue carry on.
// Loads crossref.coffee and report.coffee together, so process calls the real src.crossref.works.doi, whose @fetch is stubbed.
// answers maps a DOI to what @fetch returns for it: a Crossref body, { status, body } for an error, or undefined for a 404.
const load = (answers) => {
  const lines = []
  vi.spyOn(console, 'log').mockImplementation((line) => {
    if (typeof line === 'string' && line.startsWith('{')) lines.push(JSON.parse(line))
  })
  const { P } = loadFragments(['worker/src/sources/crossref.coffee', 'worker/src/report.coffee', 'worker/src/utilities/logger.coffee'], { settings: { log_level: 'debug' }, globals: { pino: browserPino } })
  const held = { DOI: '10.1234/a', _id: '10.1234_a', title: 'Held title', funder: [{ name: 'Held funder' }], updated: 1 }
  // src_crossref_works: the local copy holds nothing, so every lookup goes to Crossref, as on a refresh.
  const crossrefIndex = vi.fn(async () => undefined)
  const ctx = {
    params: {},
    S: {},
    fetch: vi.fn(async (url) => answers[url.replace('https://api.crossref.org/works/', '')]),
    epoch: async () => Date.now(),
    datetime: async () => '2026-12-06 12:00',
    sleep: async () => {},
    copy: async (rec) => rec,
    encrypt: async () => 'encrypted',
    dateparts: async () => undefined,
    index: { _for: async function* () {} },
    permissions: Object.assign(async () => undefined, { journals: { oa: { type: async () => 'gold' } } }),
    src: {
      crossref: { works: crossrefIndex },
      openalex: { works: { find: async () => undefined } },
      oadoi: { doi: async () => ({ oa_locations: [], oa_status: 'gold', is_oa: true }) },
      pubmed: Object.assign(async () => undefined, { doi: async () => undefined }),
      epmc: { doi: async () => undefined, pmc: async () => undefined },
    },
    report: {
      // report_works: holds a record for 10.1234/a; any call with a record or batch would write it.
      works: Object.assign(vi.fn(async (q) => (typeof q === 'string' && q.toLowerCase() === held.DOI ? held : undefined)), { count: async () => 10 }),
      queue: vi.fn(async () => {}),
      queued: vi.fn(async () => {}),
      orgs: { supplements: vi.fn(async () => {}) },
    },
  }
  for (const name of ['doi', '_fetch', '_format', 'published']) crossrefIndex[name] = P.src.crossref.works[name].bind(ctx)
  ctx.report.works.process = bindFunction(ctx, P.report.works.process)
  ctx.report._handle_queue = P.report._handle_queue.bind(ctx)
  ctx.report._handle_processed = P.report._handle_processed.bind(ctx)
  const events = (name) => lines.filter((line) => line['event.name'] === name)
  // Calls that write to report_works: a record or a batch, or '' to delete one. A string alone is a read.
  const writes = () => ctx.report.works.mock.calls.filter(([q, v]) => typeof q === 'object' || v !== undefined)
  // Flushes the processed batch to report_works, as _handle_processed does 30s on.
  const flush = async () => {
    await ctx.report._handle_processed()
    vi.setSystemTime(Date.now() + 31000)
    await ctx.report._handle_processed()
  }
  return { P, ctx, held, events, writes, flush }
}

const crossref = (doi) => ({ status: 'ok', message: { DOI: doi, title: ['From Crossref'], funder: [{ name: 'Crossref funder' }], volume: '7', published: { 'date-parts': [[2026, 1, 2]] } } })

// The arguments _runqueue gives process for a queued work with refresh: true.
const rebuild = (ctx, doi) => ctx.report.works.process(doi, undefined, 0, undefined, 'default', undefined, doi)

describe('rebuilding a work when Crossref does not answer', () => {
  it.each([429, 500, 503])('on a %i, writes nothing, so the record we hold is unchanged, and fails the work to be retried', async (status) => {
    vi.useFakeTimers({ now: new Date('2026-12-06T12:00:00Z'), toFake: ['setTimeout', 'Date'] })
    const { ctx, events, writes, flush } = load({ '10.1234/a': { status, body: '' } })
    expect(await rebuild(ctx, '10.1234/a')).toBeUndefined()
    await flush()
    expect(writes()).toEqual([])
    expect(events('oaworks.api.report.works.processed')).toEqual([])
    expect(events('oaworks.api.src.unanswered')).toEqual([expect.objectContaining({
      level: 'warn',
      'oaworks.api.src.source': 'crossref',
      'oaworks.api.src.ident': '10.1234/a',
      'http.response.status_code': status,
    })])
    expect(events('oaworks.api.report.works.failed')).toEqual([expect.objectContaining({
      level: 'warn',
      'oaworks.api.report.ident': '10.1234/a',
      'oaworks.api.report.works.attempt': 1,
      'oaworks.api.report.works.requeued': true,
      'oaworks.api.report.works.dropped': false,
      'exception.message': `crossref did not answer for 10.1234/a: HTTP ${status}`,
    })])
    // Put back on the queue for another try; its entry in the queue index is kept.
    expect(ctx.report.queue).toHaveBeenCalledOnce()
    expect(ctx.report.queued).not.toHaveBeenCalled()
  })

  it('after the 4th try Crossref does not answer, drops the work: deletes its queue entry and does not requeue it', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-06T12:00:00Z'), toFake: ['setTimeout', 'Date'] })
    const { ctx, events, writes, flush } = load({ '10.1234/a': { status: 429, body: '' } })
    for (let i = 0; i < 4; i++) await rebuild(ctx, '10.1234/a')
    expect(events('oaworks.api.report.works.failed').map((line) => [line.level, line['oaworks.api.report.works.attempt'], line['oaworks.api.report.works.requeued'], line['oaworks.api.report.works.dropped']]))
      .toEqual([['warn', 1, true, false], ['warn', 2, true, false], ['warn', 3, true, false], ['error', 4, false, true]])
    expect(ctx.report.queue).toHaveBeenCalledTimes(3)
    expect(ctx.report.queued.mock.calls).toEqual([['10.1234/a', '']])
    await flush()
    expect(writes()).toEqual([])
  })

  it('on a 404, carries on as before: writes the work without Crossref', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-06T12:00:00Z'), toFake: ['setTimeout', 'Date'] })
    const { ctx, events, writes, flush } = load({})
    const rec = await rebuild(ctx, '10.1234/a')
    expect(rec).toEqual(expect.objectContaining({ DOI: '10.1234/a' }))
    expect(rec).not.toHaveProperty('funder')
    expect(events('oaworks.api.src.unanswered')).toEqual([])
    expect(events('oaworks.api.report.works.failed')).toEqual([])
    expect(events('oaworks.api.report.works.processed')).toEqual([expect.objectContaining({ 'oaworks.api.report.works.sources': ['oadoi'] })])
    await flush()
    expect(writes()).toEqual([[[expect.objectContaining({ DOI: '10.1234/a' })]]])
  })

  it('on a 200, writes the work with Crossref data, as before', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-06T12:00:00Z'), toFake: ['setTimeout', 'Date'] })
    const { ctx, events, writes, flush } = load({ '10.1234/a': crossref('10.1234/a') })
    const rec = await rebuild(ctx, '10.1234/a')
    expect(rec).toEqual(expect.objectContaining({ DOI: '10.1234/a', funder: [{ name: 'Crossref funder' }], volume: '7', published_year: '2026' }))
    expect(events('oaworks.api.report.works.processed')).toEqual([expect.objectContaining({ 'oaworks.api.report.works.sources': ['crossref', 'oadoi'] })])
    await flush()
    expect(writes()).toEqual([[[expect.objectContaining({ DOI: '10.1234/a', volume: '7' })]]])
  })

  it('carries on with the queue past a work Crossref did not answer for', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-06T12:00:00Z'), toFake: ['setTimeout', 'Date'] })
    const { P, ctx, events, writes, flush } = load({ '10.1234/a': { status: 429, body: '' }, '10.1234/b': crossref('10.1234/b') })
    ctx.report.queued = vi.fn(async (q) => typeof q === 'string' && q.startsWith('action')
      ? { hits: { total: 2, hits: [{ _source: { identifier: '10.1234/a', refresh: 0, createdAt: Date.now() } }, { _source: { identifier: '10.1234/b', refresh: 0, createdAt: Date.now() } }] } }
      : undefined)
    // _runqueue starts each work without waiting for it; keep hold of them to wait for both.
    const runs = []
    const processWork = ctx.report.works.process
    ctx.report.works.process = Object.assign((...args) => { const run = processWork(...args); runs.push(run); return run }, processWork)
    await P.report._runqueue.call(ctx)
    await P.report._runqueue.call(ctx)
    await Promise.all(runs)
    expect(runs).toHaveLength(2)
    expect(events('oaworks.api.report.works.failed').map((line) => line['oaworks.api.report.ident'])).toEqual(['10.1234/a'])
    expect(events('oaworks.api.report.works.processed').map((line) => line['oaworks.api.report.ident'])).toEqual(['10.1234/b'])
    await flush()
    expect(writes()).toEqual([[[expect.objectContaining({ DOI: '10.1234/b' })]]])
    // b is done, so its queue entry goes; a is put back on the queue for another try.
    expect(ctx.report.queued).toHaveBeenCalledWith('10.1234/b', '')
    expect(ctx.report.queued).not.toHaveBeenCalledWith('10.1234/a', '')
    expect(ctx.report.queue.mock.calls.map(([ident]) => ident)).toEqual(['10.1234/a'])
  })

  it('drains a queue holding only works Crossref will not answer for: 4 tries each, then dropped', async () => {
    // The risk: with only failing works left, the queue never empties and they are retried for good. And nothing
    // succeeds, so _done_batch is never flushed: had the dropped works gone through it, their entries would stay.
    vi.useFakeTimers({ now: new Date('2026-12-06T12:00:00Z'), toFake: ['setTimeout', 'Date'] })
    const dois = ['10.1234/a', '10.1234/c', '10.1234/d']
    const { P, ctx, events, writes, flush } = load(Object.fromEntries(dois.map((doi) => [doi, { status: 429, body: '' }])))
    // report_queued as a store: a query lists what it holds, (_id, '') deletes one; report.queue puts one back, as its flush does.
    const entry = (doi) => ({ identifier: doi, refresh: 0, action: 'default', createdAt: Date.now() })
    const store = new Map(dois.map((doi) => [doi, entry(doi)]))
    ctx.report.queued = vi.fn(async (q, v) => {
      if (v === '') return store.delete(q)
      if (typeof q === 'string' && /^(NOT )?action/.test(q)) return { hits: { total: store.size, hits: [...store.values()].map((_source) => ({ _source })) } }
    })
    ctx.report.queue = vi.fn(async (doi) => { store.set(doi, entry(doi)) })
    const runs = []
    const processWork = ctx.report.works.process
    ctx.report.works.process = Object.assign((...args) => { const run = processWork(...args); runs.push(run); return run }, processWork)
    // The queue process keeps looping; run it well past the 12 tries needed.
    for (let i = 0; i < 30; i++) {
      await P.report._runqueue.call(ctx)
      await Promise.all(runs)
    }
    expect(store.size).toBe(0)
    // 4 tries each, one Crossref call per try, 3 requeues each, nothing written.
    expect(runs).toHaveLength(12)
    expect(ctx.fetch).toHaveBeenCalledTimes(12)
    expect(ctx.report.queue).toHaveBeenCalledTimes(9)
    expect(events('oaworks.api.report.works.failed').filter((line) => line['oaworks.api.report.works.dropped']).map((line) => line['oaworks.api.report.ident']).sort()).toEqual(dois)
    expect(events('oaworks.api.report.queue.fetched').at(-1)['oaworks.api.report.queue.depth']).toBe(0)
    await flush()
    expect(writes()).toEqual([])
  })
})

describe('src.crossref.works.doi when Crossref does not answer', () => {
  it('for other callers, still returns nothing, but logs it', async () => {
    const { ctx, events } = load({ '10.1234/a': { status: 429, body: '' } })
    expect(await ctx.src.crossref.works.doi('10.1234/a', true)).toBeUndefined()
    expect(events('oaworks.api.src.unanswered')).toHaveLength(1)
  })

  it('when strict, throws', async () => {
    const { ctx } = load({ '10.1234/a': { status: 429, body: '' } })
    await expect(ctx.src.crossref.works.doi('10.1234/a', true, undefined, true)).rejects.toThrow('crossref did not answer for 10.1234/a: HTTP 429')
  })

  it('when strict, still returns nothing for a 404 or another client error, and logs neither', async () => {
    const { ctx, events } = load({ '10.1234/c': { status: 400, body: {} } })
    expect(await ctx.src.crossref.works.doi('10.1234/a', true, undefined, true)).toBeUndefined()
    expect(await ctx.src.crossref.works.doi('10.1234/c', true, undefined, true)).toBeUndefined()
    expect(events('oaworks.api.src.unanswered')).toEqual([])
  })
})
