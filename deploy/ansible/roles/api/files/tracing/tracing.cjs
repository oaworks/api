/**
 * Starts OpenTelemetry in a Node process: traces of the HTTP requests it serves and makes, and runtime metrics,
 * sent to the local Collector. Load it with node --require before json-logs.cjs, as pm2 does when the Collector is
 * installed. The OTEL_* variables that pm2 sets configure it: see the pm2_ecosystem filter.
 *
 * The API is a webpack bundle, so only Node's own modules can be instrumented: http and https, which node-fetch
 * uses, and undici, which fetch uses.
 */
'use strict'

// pm2's cluster mode passes the app's environment as JSON in pm2_env, and copies it into process.env only after
// this has run.
try {
  for (const [name, value] of Object.entries(JSON.parse(process.env.pm2_env || '{}'))) {
    if (name.startsWith('OTEL_') && process.env[name] === undefined) process.env[name] = value
  }
} catch {}

// A missing package, as while npm ci reinstalls them, or a failure to start mustn't stop the API: it runs untraced.
try {
  const { NodeSDK } = require('@opentelemetry/sdk-node')
  const { HttpInstrumentation } = require('@opentelemetry/instrumentation-http')
  const { UndiciInstrumentation } = require('@opentelemetry/instrumentation-undici')
  const { RuntimeNodeInstrumentation } = require('@opentelemetry/instrumentation-runtime-node')

  const { IncomingMessage } = require('http')

  // Without a router to give a route, spans would be named only for their method. These name them for the request,
  // as nginx does: "GET /report/works" for one the API serves, "GET api.openalex.org/works" for one it makes. Only
  // the path's first two segments, as after those they're often IDs, and never its query, which can hold credentials.
  const route = (path) => (/^\/[^/?#]*(?:\/[^/?#]*)?/.exec(path || '') || ['/'])[0]
  const http = new HttpInstrumentation({
    requestHook: (span, request) => span.updateName(request instanceof IncomingMessage
      ? `${request.method} ${route(request.url)}`
      : `${request.method} ${request.getHeader('host') || request.host}${route(request.path)}`),
  })
  const undici = new UndiciInstrumentation({
    requestHook: (span, request) => span.updateName(`${request.method} ${new URL(request.origin).host}${route(request.path)}`),
  })

  new NodeSDK({ instrumentations: [http, undici, new RuntimeNodeInstrumentation()] }).start()
} catch (error) {
  process.stderr.write(`OpenTelemetry didn't start, so this process isn't traced: ${String(error && error.message).split('\n')[0]}\n`)
}
