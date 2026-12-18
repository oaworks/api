import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../..', import.meta.url))
const preload = `${root}deploy/ansible/roles/api/files/json-logs.cjs`

// Runs a script as pm2 runs the API, and parses every line it writes, which fails on any that isn't JSON.
const run = (script, env = { name: 'paradigm_b_async', OTEL_RESOURCE_ATTRIBUTES: 'deployment.environment.name=dev' }) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--require', preload, '--no-warnings', '-e', script], {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ...env },
  })
  const parse = (text) => text.split('\n').filter(Boolean).map((line) => JSON.parse(line))
  return { status, out: parse(stdout), err: parse(stderr), rawOut: stdout }
}

it('logs that the process started, with the fixed fields', () => {
  const { status, out, err } = run('')
  expect(status).toBe(0)
  expect(err).toEqual([])
  expect(out).toEqual([{
    level: 'info',
    timestamp: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
    'service.name': 'oaworks.api',
    'deployment.environment.name': 'dev',
    'service.instance.id': 'paradigm_b_async',
    'event.name': 'oaworks.api.process.started',
    'process.pid': expect.any(Number),
    'process.runtime.version': process.versions.node,
    message: 'process started',
  }])
})

it('writes each console call or write to stdout and stderr as one line, at a level for its source', () => {
  const { out, err } = run(`
    console.log('found %d', 2, { doi: '10.1/x' })
    process.stdout.write(Buffer.from('two\\nlines'))
    console.warn('slow')
    console.error(new Error('printed'))
  `)
  const printed = (line) => [line.level, line['log.iostream'], line.message]
  expect(out.slice(1).map(printed)).toEqual([['info', 'stdout', "found 2 { doi: '10.1/x' }"], ['info', 'stdout', 'two\nlines']])
  expect(err.map(printed)).toEqual([['warn', 'stderr', 'slow'], ['error', 'stderr', expect.stringMatching(/^Error: printed\n\s+at /)]])
  expect(new Set([...out.slice(1), ...err].map((line) => line['event.name']))).toEqual(new Set(['oaworks.api.process.printed']))
  expect(err[0]).toMatchObject({ 'service.instance.id': 'paradigm_b_async', 'deployment.environment.name': 'dev' })
})

it('works as pm2\'s cluster mode starts it: its environment in pm2_env, and stdout\'s write replaced after', () => {
  const pm2Env = JSON.stringify({ name: 'paradigm_b', OTEL_RESOURCE_ATTRIBUTES: 'deployment.environment.name=live' })
  const { out } = run(`
    process.stdout.write = (text) => require('fs').writeSync(1, 'raw ' + text)
    console.log('hello')
  `, { pm2_env: pm2Env })
  expect(out.map((line) => [line['service.instance.id'], line['deployment.environment.name'], line.message]))
    .toEqual([['paradigm_b', 'live', 'process started'], ['paradigm_b', 'live', 'hello']])
})

it('passes lines that are already JSON through unchanged, including pino\'s', () => {
  const { rawOut } = run(`
    process.stdout.write('{"level":"info","message":"already"}\\n')
    require('pino')({ base: null, timestamp: false }).info('from pino')
  `)
  expect(rawOut.split('\n').slice(1)).toEqual(['{"level":"info","message":"already"}', '{"level":30,"msg":"from pino"}', ''])
})

it('adds the active OpenTelemetry span\'s trace_id and span_id to each line, when tracing runs', () => {
  // What @opentelemetry/api 1.x registers globally once tracing.cjs has started the SDK.
  const { out } = run(`
    const spanKey = Symbol.for('OpenTelemetry Context Key SPAN')
    let span
    globalThis[Symbol.for('opentelemetry.js.api.1')] = { context: { active: () => ({ getValue: (key) => key === spanKey ? span : undefined }) } }
    span = { spanContext: () => ({ traceId: '0af7651916cd43dd8448eb211c80319c', spanId: 'b7ad6b7169203331' }) }
    process.stdout.write('{"level":"info","message":"already"}\\n{}\\n')
    console.log('printed')
    span = { spanContext: () => ({ traceId: '00000000000000000000000000000000', spanId: '0000000000000000' }) }
    console.log('invalid span')
    span = undefined
    console.log('no span')
  `)
  const ids = { trace_id: '0af7651916cd43dd8448eb211c80319c', span_id: 'b7ad6b7169203331' }
  expect(out.slice(1).map((line) => [line.message, line.trace_id, line.span_id])).toEqual([
    ['already', ids.trace_id, ids.span_id],
    [undefined, ids.trace_id, ids.span_id],
    ['printed', ids.trace_id, ids.span_id],
    ['invalid span', undefined, undefined],
    ['no span', undefined, undefined],
  ])
})

it('leaves the numbers in JSON lines as they were written when it adds a trace', () => {
  const { rawOut } = run(`
    globalThis[Symbol.for('opentelemetry.js.api.1')] = { context: { active: () => ({ getValue: () => ({ spanContext: () => ({ traceId: '0af7651916cd43dd8448eb211c80319c', spanId: 'b7ad6b7169203331' }) }) }) } }
    process.stdout.write('{"big":12345678901234567890}\\n')
  `)
  expect(rawOut.split('\n')[1]).toBe('{"big":12345678901234567890,"trace_id":"0af7651916cd43dd8448eb211c80319c","span_id":"b7ad6b7169203331"}')
})

it('logs each process warning once, as a warn line', () => {
  const { err } = run(`
    Buffer(1)
    process.emitWarning('odd', { type: 'OddWarning', code: 'ODD1' })
  `)
  expect(err).toEqual([
    expect.objectContaining({ level: 'warn', 'event.name': 'oaworks.api.process.warned', 'exception.type': 'DeprecationWarning', 'oaworks.api.process.warning_code': 'DEP0005' }),
    expect.objectContaining({ level: 'warn', 'exception.type': 'OddWarning', 'exception.message': 'odd', 'oaworks.api.process.warning_code': 'ODD1', message: 'process warned' }),
  ])
})

describe('a crash', () => {
  it.each([
    ['a syntax error while loading', 'var b = {;', 'uncaughtException', 'SyntaxError', "Unexpected token ';'"],
    ['an uncaught exception', 'setTimeout(() => { throw new RangeError("boom") })', 'uncaughtException', 'RangeError', 'boom'],
    ['an unhandled rejection', 'Promise.reject(new TypeError("nope"))', 'unhandledRejection', 'TypeError', 'nope'],
  ])('from %s is one error line, and the process exits with 1', (_, script, origin, type, message) => {
    const { status, out, err } = run(script)
    expect(status).toBe(1)
    expect(out[0]['event.name']).toBe('oaworks.api.process.started')
    expect(err).toEqual([expect.objectContaining({
      level: 'error',
      'event.name': 'oaworks.api.process.crashed',
      'oaworks.api.process.crash_origin': origin,
      'exception.type': type,
      'exception.message': message,
      'exception.stacktrace': expect.stringContaining(`${type}: ${message}`),
      message: 'process crashed',
    })])
  })

  it('shortens the source line that a syntax error quotes', () => {
    const { err } = run(`${'var a = 1;'.repeat(1000)} var b = {;`)
    const lines = err[0]['exception.stacktrace'].split('\n')
    expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(1001)
    expect(lines[1]).toMatch(/^var a = 1;.*…$/)
  })
})

it('logs an unhandled rejection that something else listens for, as pm2\'s cluster mode does, and keeps running', () => {
  const { status, out, err } = run(`
    process.on('unhandledRejection', () => {})
    Promise.reject(new TypeError('nope'))
    setTimeout(() => console.log('still running'), 50)
  `)
  expect(status).toBe(0)
  expect(out.at(-1).message).toBe('still running')
  expect(err).toEqual([expect.objectContaining({
    level: 'error',
    'event.name': 'oaworks.api.process.rejection_unhandled',
    'exception.type': 'TypeError',
    'exception.message': 'nope',
    message: 'promise rejection unhandled',
  })])
})
