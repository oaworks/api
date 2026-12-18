/**
 * Makes everything a Node process prints a JSON log line in the format of the API's logger
 * (docs/logging.md). Load it before the app with node --require and --no-warnings, as pm2 does:
 *
 * - each write to stdout or stderr that isn't already JSON, such as console.log, becomes one line;
 * - each process warning, such as a deprecation, becomes one warn line;
 * - an uncaught exception becomes one error line, and the process exits with 1;
 * - an unhandled rejection becomes one error line too, and the process exits with 1 unless something
 *   else listens for them, as pm2's cluster mode does;
 * - the process logs a line when it starts;
 * - a line written while an OpenTelemetry span is active gets its trace_id and span_id.
 *
 * It uses no packages, as the server may have no node_modules.
 */
'use strict'

const pm2Env = (() => {
  // pm2's cluster mode passes the app's environment as JSON in pm2_env, and copies it into
  // process.env only after this has run.
  try { return JSON.parse(process.env.pm2_env || '{}') } catch { return {} }
})()
const env = (name) => process.env[name] ?? pm2Env[name]

const resourceAttribute = (key) => {
  for (const pair of (env('OTEL_RESOURCE_ATTRIBUTES') || '').split(',')) {
    const at = pair.indexOf('=')
    if (pair.slice(0, at).trim() === key) return decodeURIComponent(pair.slice(at + 1).trim())
  }
}

const fixed = { 'service.name': 'oaworks.api' }
const environment = resourceAttribute('deployment.environment.name')
if (environment) fixed['deployment.environment.name'] = environment
if (env('name')) fixed['service.instance.id'] = env('name')

// tracing.cjs registers the OpenTelemetry API here, if it ran. Reading it, rather than requiring
// @opentelemetry/api, keeps this script free of packages. Both keys are fixed for the API's major version 1.
const OTEL_API = Symbol.for('opentelemetry.js.api.1')
const OTEL_SPAN = Symbol.for('OpenTelemetry Context Key SPAN')

const traceContext = () => {
  const { traceId, spanId } = globalThis[OTEL_API]?.context?.active().getValue(OTEL_SPAN)?.spanContext() ?? {}
  return traceId && !/^0+$/.test(traceId) ? { trace_id: traceId, span_id: spanId } : {}
}

const line = (level, attributes, message) =>
  JSON.stringify({ level, timestamp: new Date().toISOString(), ...fixed, ...attributes, ...traceContext(), message }) + '\n'

// Inserted as text, as parsing and writing a line again could change its numbers.
const withTraceContext = (text) => {
  const context = traceContext()
  if (!context.trace_id) return text
  const fields = JSON.stringify(context).slice(1, -1)
  // Line by line, as ^ and $ under the m flag also stop at \r, U+2028 and U+2029, which a JSON string can hold.
  return text.split('\n').map((row) => row.replace(/^([ \t]*\{)(.*)(\}[ \t\r]*)$/s, (whole, start, inside, end) =>
    inside.includes('"trace_id":') ? whole : start + inside + (inside.trim() ? ',' : '') + fields + end)).join('\n')
}

const STACK_LINE_LIMIT = 1000

// A SyntaxError's stack quotes the whole source line, and the bundle's lines can be megabytes long.
const shortenStack = (stack) => String(stack).split('\n').map((text) => {
  text = text.trimEnd()
  return text.length > STACK_LINE_LIMIT ? text.slice(0, STACK_LINE_LIMIT) + '…' : text
}).join('\n')

const exception = (err) => {
  if (err instanceof Error) {
    return {
      'exception.type': err.constructor?.name || err.name,
      'exception.message': err.message,
      'exception.stacktrace': shortenStack(err.stack),
    }
  }
  if (typeof err === 'string') return { 'exception.message': err }
  try { return { 'exception.message': JSON.stringify(err) ?? String(err) } } catch { return { 'exception.message': String(err) } }
}

const isJsonObject = (text) => {
  if (!text.startsWith('{')) return false
  try { return JSON.parse(text)?.constructor === Object } catch { return false }
}

const jsonAlready = (text) => {
  const lines = text.split('\n').filter((text) => text.trim())
  return lines.length > 0 && lines.every(isJsonObject)
}

let consoleWarning = false

// Writing through the stream's own write keeps Node's handling of pipes and files, which are synchronous on Linux.
const capture = (stream, iostream, level) => {
  const write = stream.write.bind(stream)
  const wrapped = (chunk, encoding, callback) => {
    if (typeof encoding === 'function') [encoding, callback] = [undefined, encoding]
    const text = typeof chunk === 'string' && !encoding ? chunk : Buffer.from(chunk, typeof chunk === 'string' ? encoding : undefined).toString()
    if (jsonAlready(text)) return write(withTraceContext(text.endsWith('\n') ? text : text + '\n'), callback)
    if (!text.trim()) {
      if (callback) process.nextTick(callback)
      return true
    }
    const attributes = { 'event.name': 'oaworks.api.process.printed', 'log.iostream': iostream }
    return write(line(consoleWarning ? 'warn' : level, attributes, text.replace(/\n$/, '')), callback)
  }
  // pm2's cluster mode replaces stdout and stderr's write after this has run, to write to its log
  // files itself. Ignore that: these lines reach the same files through the daemon, as pino's do.
  Object.defineProperty(stream, 'write', { configurable: true, enumerable: true, get: () => wrapped, set: () => {} })
  return write
}

const writeOut = capture(process.stdout, 'stdout', 'info')
const writeErr = capture(process.stderr, 'stderr', 'error')

const warn = console.warn
console.warn = function () {
  consoleWarning = true
  try { return warn.apply(this, arguments) } finally { consoleWarning = false }
}

process.on('warning', (warning) => {
  const attributes = { 'event.name': 'oaworks.api.process.warned', ...exception(warning) }
  attributes['exception.type'] = warning.name
  if (warning.code) attributes['oaworks.api.process.warning_code'] = warning.code
  writeErr(line('warn', attributes, 'process warned'))
})

// Registered before pm2's own handlers, and exits before they run, so its raw stack trace isn't logged too.
const crash = (err, origin) => {
  writeErr(line('error', { 'event.name': 'oaworks.api.process.crashed', 'oaworks.api.process.crash_origin': origin, ...exception(err) }, 'process crashed'))
  process.exit(1)
}
process.on('uncaughtException', crash)

// Node crashes on an unhandled rejection only when nothing listens for one. pm2 listens in both
// cluster and fork mode, and keeps the process running, so this does too.
const onRejection = (reason) => {
  if (process.listeners('unhandledRejection').every((listener) => listener === onRejection)) return crash(reason, 'unhandledRejection')
  writeErr(line('error', { 'event.name': 'oaworks.api.process.rejection_unhandled', ...exception(reason) }, 'promise rejection unhandled'))
}
process.on('unhandledRejection', onRejection)

writeOut(line('info', {
  'event.name': 'oaworks.api.process.started',
  'process.pid': process.pid,
  'process.runtime.version': process.versions.node,
}, 'process started'))
