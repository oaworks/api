import browserPino from 'pino/browser'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindFunction, loadFragments } from '../support/fragments.js'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

// Loads the files with the browser build, which logs through console.log, and collects the JSON lines.
const load = (files) => {
  const lines = []
  vi.spyOn(console, 'log').mockImplementation((line) => {
    if (typeof line === 'string' && line.startsWith('{')) lines.push(JSON.parse(line))
  })
  const { P } = loadFragments([...files, 'worker/src/utilities/logger.coffee'], { settings: { log_level: 'debug' }, globals: { pino: browserPino } })
  const events = (name) => lines.filter((line) => line['event.name'] === name)
  return { P, lines, events }
}

// A request context with the sources stubbed: crossref and oadoi find the work, the rest find nothing.
const contextFor = (P, overrides = {}) => {
  const ctx = {
    params: {},
    S: {},
    epoch: async () => Date.now(),
    datetime: async () => '2026-11-27 12:00',
    sleep: async () => {},
    copy: async (rec) => rec,
    encrypt: async (value) => 'encrypted',
    dateparts: async () => undefined,
    index: { _for: async function* () {} },
    permissions: Object.assign(async () => undefined, { journals: { oa: { type: async () => 'gold' } } }),
    src: {
      crossref: { works: { doi: async (doi) => ({ DOI: doi, year: 2026, title: ['A title'] }) } },
      openalex: { works: { find: async () => undefined } },
      oadoi: { doi: async () => ({ oa_locations: [], oa_status: 'gold', is_oa: true }) },
      pubmed: Object.assign(async () => undefined, { doi: async () => undefined }),
      epmc: { doi: async () => undefined, pmc: async () => undefined },
      google: { sheets: async () => [] },
    },
    report: {
      works: Object.assign(vi.fn(async () => undefined), { count: async () => 10, load: vi.fn(async () => {}) }),
      queue: vi.fn(async () => {}),
      queued: vi.fn(async () => {}),
      orgs: { supplements: vi.fn(async () => {}) },
      cleandoi: async (doi) => doi,
    },
    ...overrides,
  }
  ctx.report.works.process = bindFunction(ctx, P.report.works.process)
  ctx.report._handle_queue = P.report._handle_queue.bind(ctx)
  ctx.report._handle_processed = P.report._handle_processed.bind(ctx)
  return ctx
}

describe('the sheet to queue load', () => {
  it('logs each sheet and the whole load, without the emails it read', async () => {
    const { P, lines, events } = load(['worker/src/report.coffee'])
    const ctx = contextFor(P)
    ctx.params = { update: true }
    // The orgs sheet first (its ID is a setting, unset here), then the org's Export sheet.
    ctx.src.google.sheets = async (which) => which?.sheet === 'Export'
      ? [['DOI', 'Email'], ['10.1234/abc', 'author@example.org'], ['not a doi', '']]
      : [{ name: 'Org A', sheets: '[{"name":"orga_export","url":"sheet-id"}]' }]
    await P.report.orgs.supplements.load.call(ctx)
    expect(events('oaworks.api.report.sheet.loaded')).toEqual([expect.objectContaining({
      level: 'info',
      'oaworks.api.report.org': 'Org A',
      'oaworks.api.report.sheet': 'orga_export',
      'oaworks.api.report.sheet.row.count': 2,
      'oaworks.api.report.sheet.supplement.count': 1,
      'oaworks.api.report.sheet.duration': expect.any(Number),
    })])
    expect(events('oaworks.api.report.supplements.loaded')).toEqual([expect.objectContaining({
      level: 'info',
      'oaworks.api.report.sheet.count': 1,
      'oaworks.api.report.sheet.loaded.count': 1,
      'oaworks.api.report.supplement.count': 1,
      'oaworks.api.report.ident.count': 1,
    })])
    expect(ctx.report.works.load).toHaveBeenCalledOnce()
    expect(JSON.stringify(lines)).not.toContain('author@example.org')
  })
})

describe('the queue', () => {
  const queued = (hits) => vi.fn(async () => ({ hits: { total: hits.length, hits: hits.map((_source) => ({ _source })) } }))

  it('logs each fetch from the queue index at info, with its depth and the oldest wait', async () => {
    const { P, events } = load(['worker/src/report.coffee'])
    const ctx = contextFor(P)
    ctx.report.queued = queued([{ identifier: '10.1/a', createdAt: Date.now() - 60000 }, { identifier: '10.1/b', createdAt: Date.now() - 1000 }])
    ctx.report.works.process = vi.fn()
    await P.report._runqueue.call(ctx)
    expect(events('oaworks.api.report.queue.fetched')).toEqual([expect.objectContaining({
      level: 'info',
      'oaworks.api.report.queue.query': 'action:"default"',
      'oaworks.api.report.queue.order': 'desc',
      'oaworks.api.report.queue.depth': 2,
      'oaworks.api.report.queue.batch.count': 2,
      'oaworks.api.report.queue.oldest_wait': expect.closeTo(60, 0),
    })])
    expect(ctx.report.works.process).toHaveBeenCalledWith('10.1/a', undefined, undefined, undefined, undefined, undefined, '10.1/a')
  })

  it('logs an empty fetch at debug, as it repeats every few seconds', async () => {
    const { P, events } = load(['worker/src/report.coffee'])
    const ctx = contextFor(P)
    ctx.report.queued = queued([])
    await P.report._runqueue.call(ctx)
    expect(events('oaworks.api.report.queue.fetched')).toEqual([
      expect.objectContaining({ level: 'debug', 'oaworks.api.report.queue.depth': 0, 'oaworks.api.report.queue.batch.count': 0 }),
    ])
  })

  it('logs each batch of queued identifiers flushed to the index', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-27T12:00:00Z') })
    const { P, events } = load(['worker/src/report.coffee'])
    const ctx = contextFor(P)
    await P.report.queue.call(ctx, ['W1', 'W2', '10.1234/abc'])
    expect(events('oaworks.api.report.queue.flushed')).toEqual([])
    vi.setSystemTime(Date.now() + 31000)
    await ctx.report._handle_queue()
    expect(events('oaworks.api.report.queue.flushed')).toEqual([
      expect.objectContaining({ level: 'info', 'oaworks.api.report.queue.ident.count': 3 }),
    ])
    expect(ctx.report.queued).toHaveBeenCalledOnce()
  })
})

describe('processing a work', () => {
  it('logs the work, which sources found it, and the batch it is saved in', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-27T12:00:00Z'), toFake: ['setTimeout', 'Date'] })
    const { P, events } = load(['worker/src/report.coffee'])
    const ctx = contextFor(P)
    await ctx.report.works.process('10.1234/abc', undefined, undefined, undefined, undefined, undefined, '10.1234/abc')
    expect(events('oaworks.api.report.works.processed')).toEqual([expect.objectContaining({
      level: 'info',
      'oaworks.api.report.ident': '10.1234/abc',
      'oaworks.api.report.doi': '10.1234/abc',
      'oaworks.api.report.works.existed': false,
      'oaworks.api.report.works.sources': ['crossref', 'oadoi'],
      'oaworks.api.report.works.org.count': 0,
      'oaworks.api.report.works.supplement.count': 0,
      'oaworks.api.report.works.duration': expect.any(Number),
    })])

    await ctx.report._handle_processed()
    vi.setSystemTime(Date.now() + 31000)
    await ctx.report._handle_processed()
    expect(events('oaworks.api.report.works.flushed')).toEqual([
      expect.objectContaining({ level: 'info', 'oaworks.api.report.works.count': 1, 'oaworks.api.report.queue.done.count': 1 }),
    ])
    expect(ctx.report.works).toHaveBeenCalledWith([expect.objectContaining({ DOI: '10.1234/abc' })])
  })

  it('logs a failure as a warning while it will be retried, with the error', async () => {
    const { P, events } = load(['worker/src/report.coffee'])
    const ctx = contextFor(P)
    ctx.src.crossref.works.doi = async () => { throw new TypeError('no items') }
    await ctx.report.works.process('10.1234/abc', undefined, undefined, undefined, undefined, undefined, '10.1234/abc')
    expect(events('oaworks.api.report.works.failed')).toEqual([expect.objectContaining({
      level: 'warn',
      'oaworks.api.report.ident': '10.1234/abc',
      'oaworks.api.report.works.attempt': 1,
      'oaworks.api.report.works.requeued': true,
      'exception.type': 'TypeError',
      'exception.message': 'no items',
    })])
    expect(ctx.report.queue).toHaveBeenCalledOnce()
  })

  it('logs the fourth failure as an error, as the work is dropped from the queue', async () => {
    const { P, events } = load(['worker/src/report.coffee'])
    const ctx = contextFor(P)
    ctx.src.crossref.works.doi = async () => { throw new TypeError('no items') }
    for (let i = 0; i < 4; i++) await ctx.report.works.process('10.1234/abc', undefined, undefined, undefined, undefined, undefined, '10.1234/abc')
    expect(events('oaworks.api.report.works.failed').map((line) => [line.level, line['oaworks.api.report.works.attempt'], line['oaworks.api.report.works.requeued']])).toEqual([
      ['warn', 1, true], ['warn', 2, true], ['warn', 3, true], ['error', 4, false],
    ])
    expect(ctx.report.queue).toHaveBeenCalledTimes(3)
  })
})

describe('a source call', () => {
  const call = async (name, fn, ...args) => {
    const { P, events } = load(['worker/src/api.coffee'])
    const result = await P._wrapper(fn, name).call({ params: {}, S: {}, fn: 'report.works.process' }, ...args)
    return { result, lines: events('oaworks.api.src.finished') }
  }

  it('logs the function, the identifier it was given, whether it found anything and how long it took, at debug', async () => {
    const { result, lines } = await call('src.oadoi.doi', async (doi) => ({ doi }), '10.1234/abc', 4838400000)
    expect(result).toEqual({ doi: '10.1234/abc' })
    expect(lines).toEqual([expect.objectContaining({
      level: 'debug',
      'oaworks.api.src.function': 'src.oadoi.doi',
      'oaworks.api.src.ident': '10.1234/abc',
      'oaworks.api.src.found': true,
      'oaworks.api.src.duration': expect.any(Number),
    })])
  })

  it('finds the identifier in a later argument and logs a miss', async () => {
    const { lines } = await call('src.openalex.works.find', async () => undefined, undefined, undefined, 'PMC123', undefined, true)
    expect(lines).toEqual([expect.objectContaining({ 'oaworks.api.src.ident': 'PMC123', 'oaworks.api.src.found': false })])
  })

  it('leaves out arguments that are not identifiers, such as emails', async () => {
    const { lines } = await call('src.test.lookup', async () => true, 'author@example.org')
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toHaveProperty('oaworks.api.src.ident')
  })

  it('does not log functions outside src', async () => {
    const { lines } = await call('report.cleandoi', async (doi) => doi, '10.1234/abc')
    expect(lines).toEqual([])
  })
})
