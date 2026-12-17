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

  new NodeSDK({
    instrumentations: [new HttpInstrumentation(), new UndiciInstrumentation(), new RuntimeNodeInstrumentation()],
  }).start()
} catch (error) {
  process.stderr.write(`OpenTelemetry didn't start, so this process isn't traced: ${String(error && error.message).split('\n')[0]}\n`)
}
