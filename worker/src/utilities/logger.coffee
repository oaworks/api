
# logger writes JSON lines; see docs/logging.md. The Worker bundle gets pino's browser build, which writes the same lines through console.log.
import pino from 'pino'

_logRedact = [
  'apikey'
  'orgkey'
  'password'
  'token'
  '["http.request.header.authorization"]'
  '["http.request.header.apikey"]'
  '["http.request.header.x-apikey"]'
  '["http.request.header.cookie"]'
]

_logFields = () ->
  fields = 'service.name': 'oaworks.api', 'deployment.environment.name': S.environment ? (if S.dev then 'dev' else 'live')
  try fields['service.instance.id'] = process.env.name if process.env.name
  return fields

_logAttributes = (attrs) ->
  return attrs if not attrs?.err?
  {err, ...flat} = attrs
  if err instanceof Error
    flat['exception.type'] = err.constructor.name
    flat['exception.message'] = err.message
    flat['exception.stacktrace'] = err.stack
  else
    flat['exception.message'] = if typeof err is 'string' then err else JSON.stringify err
  return flat

_logLevel = (label) -> level: label

# The fixed fields are a child's bindings because the browser build ignores base.
logger = pino(
  level: S.log_level ? 'info'
  base: null
  messageKey: 'message'
  redact: _logRedact
  # Node splices this into the line as written; the browser build would use it as the value of time, so its formatter stamps its own.
  timestamp: () -> ',"timestamp":"' + new Date().toISOString() + '"'
  formatters: level: _logLevel, log: _logAttributes
  browser:
    formatters:
      level: _logLevel
      log: ({time, level, message, ...attrs}) -> {level, timestamp: new Date().toISOString(), ..._logAttributes(attrs), message}
    write: (line) -> console.log JSON.stringify line
).child _logFields()
