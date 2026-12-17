# Logging

The API logs with [pino](https://getpino.io). Each log line is a single JSON object. The backend writes to stdout, and pm2 writes stdout to `~/.pm2/logs/<process>-out.log`. The Cloudflare Worker uses pino's browser build, which writes the same lines with `console.log`. The field names follow the same conventions as nginx's access log ([api.conf.j2](../deploy/ansible/roles/nginx/templates/api.conf.j2)): flat, dotted [OpenTelemetry](https://opentelemetry.io/docs/specs/semconv/registry/attributes/) names.

```json
{"level":"info","timestamp":"2026-11-26T04:00:00.123Z","service.name":"oaworks.api","deployment.environment.name":"dev","service.instance.id":"paradigm_b_schedule","oaworks.api.schedule.task":"src.crossref.changes","event.name":"oaworks.api.schedule.finished","oaworks.api.schedule.duration":812.4,"message":"scheduled task finished"}
```

## Writing a log line

```coffee
logger.info {'event.name': 'oaworks.api.schedule.started', 'oaworks.api.schedule.task': name}, 'scheduled task started'
```

Attributes go first and the message goes second. When several lines share the same attributes, make a child logger once with `logger.child {…}` and log through it.

An error line should hold everything needed to debug the failure without reading other lines. That means the error, plus whatever the code was working on: its inputs, IDs, the URL it called, and how long it had run. Pass the error as `err`:

```coffee
logger.error {
  err
  'event.name': 'oaworks.api.schedule.failed'
  'oaworks.api.schedule.task': name
  'oaworks.api.schedule.cron': fn._schedule
  'oaworks.api.schedule.args': JSON.stringify(fn._args).slice 0, 200
  'oaworks.api.schedule.duration': (Date.now() - started) / 1000
}, 'scheduled task failed'
```

The logger turns `err` into flat `exception.*` fields:

```json
{"level":"error","timestamp":"2026-11-26T04:00:03.481Z","service.name":"oaworks.api","deployment.environment.name":"dev","service.instance.id":"paradigm_b_schedule","event.name":"oaworks.api.schedule.failed","oaworks.api.schedule.task":"src.crossref.changes","oaworks.api.schedule.cron":"0 4 * * *","oaworks.api.schedule.args":"{\"since\":\"2026-11-25\"}","oaworks.api.schedule.duration":3.36,"exception.type":"TypeError","exception.message":"Cannot read properties of undefined (reading 'items')","exception.stacktrace":"TypeError: Cannot read properties of undefined (reading 'items')\n    at P.src.crossref.changes (server.js:48213:31)\n    ...","message":"scheduled task failed"}
```

`logger` is not `@log`, which records API requests in the index.

## The logger adds these fields

| Field | Value |
|---|---|
| `timestamp` | ISO 8601, in UTC, with milliseconds |
| `level` | `debug`, `info`, `warn` or `error` |
| `message` | the second argument |
| `service.name` | `oaworks.api` |
| `deployment.environment.name` | The settings' `environment`, which Ansible sets to `api_env`, such as `live` or `staging`; `dev` or `live` without it |
| `service.instance.id` | the pm2 process name; left out in the Worker |
| `trace_id`, `span_id` | the OpenTelemetry span the line was written in, when the backend is traced; left out in the Worker |

## Choosing the fields

1. **`event.name`**: every line has one. It's `oaworks.api.<area>.<what happened>`, with a past-tense verb last: `oaworks.api.schedule.started`, `oaworks.api.deposit.failed`. `<area>` is the `P.` namespace the code lives in. Filtering on this field is the main way to find lines, so reuse an existing name when one fits.
2. **An OpenTelemetry attribute**, if the [registry](https://opentelemetry.io/docs/specs/semconv/registry/attributes/) has one for the value. Examples are `url.full`, `http.response.status_code`, `db.operation.name` and `error.type`.
3. **Otherwise, `oaworks.api.<area>.<name>`**, with the name in `snake_case`: `oaworks.api.schedule.skip_reason`.

- Keys are flat, with dots. Values are strings, numbers, booleans or arrays of these, never objects.
- Units: durations are in seconds (`….duration`), sizes in bytes (`….size`), and numbers of things are `….count`.
- `message` never changes for a given event. It's for people to read, so anything that varies goes in an attribute.
- Never log whole request or response bodies. Shorten any long value.

## Secrets and personal data

Don't log them. Log what identifies the thing instead, such as a user's ID rather than their API key or email address.

As a safety net, the logger uses pino's [`redact`](https://getpino.io/#/docs/redaction) option: the value of any attribute on its list of paths is replaced with `[Redacted]`. The list is in [logger.coffee](../worker/src/utilities/logger.coffee). If you add an attribute that could hold a secret, such as `http.request.header.authorization`, add it to the list too. Dotted names go in brackets: `'["http.request.header.authorization"]'`.

Redaction replaces whole values only. It doesn't look inside text, so remove secrets from URLs and error messages before logging them.

## Choosing the level

| Level | Use it for |
|---|---|
| `error` | something that failed and needs a person to look |
| `warn` | something that went wrong but recovered, or will recover by itself |
| `info` | something that happened that an operator would want in the record, such as a task starting or finishing |
| `debug` | detail for diagnosing problems, including decisions not to act; hidden by default |

The `log_level` setting sets the lowest level that gets written. It defaults to `info`, but Ansible's deployments set it to `debug`, through `api_log_level`.

## Reading logs

pm2 writes each process's stdout to `~/.pm2/logs/<process>-out.log` and its stderr to `<process>-error.log`. It starts the API with [json-logs.cjs](../deploy/ansible/roles/api/files/json-logs.cjs) preloaded, which passes the logger's lines through and turns everything else Node prints into lines with the same fixed fields. It takes `deployment.environment.name` from `OTEL_RESOURCE_ATTRIBUTES`, which pm2 sets from `api_env`. On a host that sends to SigNoz (see [the deploy README](../deploy/README.md#logs-traces-and-metrics-in-signoz)), pm2 also preloads OpenTelemetry, and json-logs.cjs adds `trace_id` and `span_id` to every line written while a request is traced, the logger's included.

| `event.name` | Level | Written for |
|---|---|---|
| `oaworks.api.process.started` | `info` | each start of the process, with `process.pid` and `process.runtime.version` |
| `oaworks.api.process.printed` | `info` from stdout, `warn` from `console.warn`, `error` from stderr | each `console.log` or other write; `message` is the text, and `log.iostream` the stream |
| `oaworks.api.process.warned` | `warn` | a Node warning, such as a deprecation, with `exception.*` and `oaworks.api.process.warning_code` |
| `oaworks.api.process.rejection_unhandled` | `error` | a promise rejection nothing handled, with `exception.*`; under pm2 the process keeps running, as it always has |
| `oaworks.api.process.crashed` | `error` | an uncaught exception, including while the bundle loads, or an unhandled rejection outside pm2, with `exception.*` and `oaworks.api.process.crash_origin`; the process then exits and pm2 restarts it |

logrotate rotates the files daily, to `<file>.1` and then `<file>.2.gz` and so on.

Some plain text remains: Node's report when it runs out of heap, pm2's own "You have triggered an unhandledRejection" text beside the main process's `rejection_unhandled` lines, and lines in files from before. So read each line raw and skip any that isn't JSON:

```sh
jq -cR 'fromjson? | select((."event.name" // "") | startswith("oaworks.api.schedule."))' ~/.pm2/logs/*-out.log
jq -cR 'fromjson? | select(.level == "error")' ~/.pm2/logs/*.log
grep -h '"oaworks.api.process.crashed"' ~/.pm2/logs/*-error.log | jq .
```

To see which event names exist, run `grep -rn "'event.name'" worker/src server/src`.
