import pino from 'pino'
import browserPino from 'pino/browser'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadFragments } from '../support/fragments.js'

const builds = {
  Node: (settings) => {
    const [raw, lines] = [[], []]
    const toLines = (options) => pino(options, { write: (line) => { raw.push(line.trimEnd()); lines.push(JSON.parse(line)) } })
    const { logger } = loadFragments(['worker/src/utilities/logger.coffee'], { settings, globals: { pino: toLines } })
    return { logger, raw, lines }
  },
  browser: (settings) => {
    const [raw, lines] = [[], []]
    vi.spyOn(console, 'log').mockImplementation((line) => { raw.push(line); lines.push(JSON.parse(line)) })
    const { logger } = loadFragments(['worker/src/utilities/logger.coffee'], { settings, globals: { pino: browserPino } })
    return { logger, raw, lines }
  },
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

it('writes the same lines from both builds', () => {
  vi.useFakeTimers({ now: new Date('2026-11-26T04:00:00.123Z') })
  vi.stubEnv('name', 'paradigm_b_schedule')
  const err = new TypeError('no items')
  const [node, browser] = [builds.Node, builds.browser].map((build) => {
    const { logger, raw } = build({ dev: true })
    const child = logger.child({ 'oaworks.api.test.task': 'a', token: 'secret' })
    child.info({ 'event.name': 'oaworks.api.test.started' }, 'test started')
    child.error({ err, 'event.name': 'oaworks.api.test.failed', apikey: 'secret' }, 'test failed')
    return raw
  })
  expect(node).toHaveLength(2)
  expect(browser).toEqual(node)
})

describe.each(Object.entries(builds))('pino\'s %s build', (_, loggerFor) => {
  it('writes the message and attributes with the fixed fields', () => {
    vi.stubEnv('name', 'paradigm_b_schedule')
    const { logger, lines } = loggerFor({ dev: true })
    logger.info({ 'event.name': 'oaworks.api.test.happened', 'oaworks.api.test.count': 3 }, 'test happened')
    expect(lines).toEqual([{
      timestamp: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
      level: 'info',
      message: 'test happened',
      'service.name': 'oaworks.api',
      'deployment.environment.name': 'dev',
      'service.instance.id': 'paradigm_b_schedule',
      'event.name': 'oaworks.api.test.happened',
      'oaworks.api.test.count': 3,
    }])
  })

  it('names the live environment, and leaves out the instance outside pm2', () => {
    vi.stubEnv('name', undefined)
    const { logger, lines } = loggerFor({ dev: false })
    logger.warn({}, 'something')
    expect(lines[0]['deployment.environment.name']).toBe('live')
    expect(lines[0]).not.toHaveProperty('service.instance.id')
  })

  it('names the environment its settings give, though staging runs with live\'s', () => {
    const { logger, lines } = loggerFor({ dev: false, environment: 'staging' })
    logger.info({}, 'something')
    expect(lines[0]['deployment.environment.name']).toBe('staging')
  })

  it('flattens an err into exception fields', () => {
    const { logger, lines } = loggerFor({})
    logger.error({ err: new TypeError('no items') }, 'it failed')
    expect(lines[0]).not.toHaveProperty('err')
    expect(lines[0]).toMatchObject({
      level: 'error',
      'exception.type': 'TypeError',
      'exception.message': 'no items',
      'exception.stacktrace': expect.stringMatching(/^TypeError: no items\n\s+at /),
    })
  })

  it('adds a child logger\'s attributes to its lines', () => {
    const { logger, lines } = loggerFor({})
    logger.child({ 'oaworks.api.test.task': 'a' }).info({ 'event.name': 'oaworks.api.test.ran' }, 'ran')
    expect(lines[0]).toMatchObject({ 'oaworks.api.test.task': 'a', 'event.name': 'oaworks.api.test.ran' })
  })

  it('redacts the listed attributes, including a child\'s', () => {
    const { logger, lines } = loggerFor({})
    logger.child({ token: 'child-secret' }).info({ 'http.request.header.x-apikey': 'attr-secret' }, 'request received')
    expect(lines[0]).toMatchObject({ token: '[Redacted]', 'http.request.header.x-apikey': '[Redacted]' })
  })

  it.each([
    [undefined, ['info', 'warn', 'error']],
    ['debug', ['debug', 'info', 'warn', 'error']],
    ['error', ['error']],
  ])('with log_level %s, writes %j', (log_level, written) => {
    const { logger, lines } = loggerFor({ log_level })
    for (const level of ['debug', 'info', 'warn', 'error']) logger[level]({}, level)
    expect(lines.map((line) => line.level)).toEqual(written)
  })
})
