import browserPino from 'pino/browser'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadFragments } from '../support/fragments.js'

afterEach(() => vi.restoreAllMocks())

// Runs the backend's first request, which registers and starts the 'startup' tasks. The browser build logs through console.log, which is simplest to read here.
const runAtStartup = async (task, args, schedule = 'startup') => {
  const lines = []
  vi.spyOn(console, 'log').mockImplementation((line) => {
    if (typeof line === 'string' && line.startsWith('{')) lines.push(JSON.parse(line))
  })
  const { P } = loadFragments(['worker/src/api.coffee', 'worker/src/utilities/logger.coffee'], { settings: { log_level: 'debug' }, globals: { pino: browserPino } })
  P.uid = () => 'request-id'
  P.datetime = () => '2026-11-26 04:00'
  P.task = task
  P.task._schedule = schedule
  P.task._args = args
  try { await P.call({ request: { url: '/task', method: 'GET', headers: {} } }) } catch {}
  const scheduleLines = () => lines.filter((line) => line['event.name']?.startsWith('oaworks.api.schedule.'))
  await vi.waitFor(() => expect(scheduleLines().map((line) => line['event.name'])).toContainEqual(expect.stringMatching(schedule === 'loop' ? /failed/ : /finished|failed/)))
  return scheduleLines()
}

describe('a scheduled task', () => {
  it('logs that it registered, started and finished, with its result', async () => {
    const lines = await runAtStartup(async () => ({ loaded: 2 }))
    expect(lines.map((line) => line['event.name'])).toEqual([
      'oaworks.api.schedule.registered', 'oaworks.api.schedule.started', 'oaworks.api.schedule.finished',
    ])
    expect(lines[2]).toMatchObject({
      level: 'info',
      'oaworks.api.schedule.task': 'task',
      'oaworks.api.schedule.cron': 'startup',
      'oaworks.api.schedule.duration': expect.any(Number),
      'oaworks.api.schedule.result': '{"loaded":2}',
    })
  })

  it('logs started and finished at debug for a loop task, which re-runs constantly', async () => {
    let runs = 0
    const lines = await runAtStartup(async () => { if (++runs > 1) throw new Error('stop looping') }, undefined, 'loop')
    const levelOf = (event) => lines.find((line) => line['event.name'] === `oaworks.api.schedule.${event}`).level
    expect([levelOf('started'), levelOf('finished'), levelOf('failed')]).toEqual(['debug', 'debug', 'error'])
  })

  it('logs a failed line, with the error and its args, when it throws', async () => {
    const lines = await runAtStartup(async () => { throw new TypeError('no items') }, { since: '2026-11-25' })
    expect(lines.at(-1)).toMatchObject({
      level: 'error',
      message: 'scheduled task failed',
      'event.name': 'oaworks.api.schedule.failed',
      'oaworks.api.schedule.task': 'task',
      'oaworks.api.schedule.cron': 'startup',
      'oaworks.api.schedule.args': expect.stringContaining('"since":"2026-11-25"'),
      'oaworks.api.schedule.duration': expect.any(Number),
      'exception.type': 'TypeError',
      'exception.message': 'no items',
    })
  })
})
