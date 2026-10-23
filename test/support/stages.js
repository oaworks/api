import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, vi } from 'vitest'

const recording = ['record', 'update'].includes(process.env.NOCK_BACK_MODE)
const enrichersDir = fileURLToPath(new URL('../enrichers', import.meta.url))

export const useFixedClock = () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-22T00:00:00Z'))
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

export const stageCases = (stage) => {
  const stageDir = path.join(enrichersDir, stage)
  return fs.readdirSync(stageDir)
    .filter((name) => fs.lstatSync(path.join(stageDir, name)).isDirectory())
    .sort()
    .map((name) => {
      const folder = path.join(stageDir, name)
      return {
        name,
        input: readJson(path.join(folder, 'input.json')),
        cassette: path.join(folder, 'cassette.json'),
        expected: path.join(folder, 'expected.json'),
        calls: path.join(folder, 'calls.json'),
      }
    })
}

// The same test P._wrapper uses to tell a record key from a query.
const isKey = (args) => args.length === 1 && typeof args[0] === 'string' && !/[\s*~?="]/.test(args[0])
const idOf = (key) => key.replace(/\//g, '_').toLowerCase()

// Real index calls are network I/O, so fakes yield to the event loop too: code that forgets to await one behaves as in production.
const ioDelay = () => new Promise((resolve) => setImmediate(resolve))

const fakeIndex = (calls, name, records) => async (...args) => {
  calls.push({ call: name, args })
  await ioDelay()
  if (isKey(args)) return records.find((record) => record._id === idOf(args[0]))
}

const matcher = (query) => {
  const [, field, value] = query.match(/^([\w.]+)\.keyword:"([^"]*)"$/) ?? []
  if (!field) throw new Error(`The fake index._for cannot evaluate the query ${query}`)
  return (row) => row[field] === value
}

const fakeScroll = (calls, rowsByIndex) => async function* (...args) {
  calls.push({ call: 'index._for', args })
  const matches = matcher(args[1])
  for (const row of rowsByIndex[args[0]] ?? []) {
    await ioDelay()
    if (matches(row)) yield structuredClone(row)
  }
}

// Replaces index functions with fakes that record every call. A key read finds a seeded record by _id;
// every other call (searches, writes, deletes) finds nothing. 'index._for' scrolls yield the rows seeded for the index name.
export const fakeIndexes = (app, seeds) => {
  const calls = []
  for (const [name, seed] of Object.entries(seeds)) {
    const keys = name.split('.')
    const parent = keys.slice(0, -1).reduce((node, key) => node[key], app)
    const fake = name === 'index._for' ? fakeScroll(calls, seed) : fakeIndex(calls, name, seed)
    parent[keys.at(-1)] = Object.assign(fake, parent[keys.at(-1)])
  }
  return calls
}

export const emptyIndexes = (app, names) => fakeIndexes(app, Object.fromEntries(names.map((name) => [name, []])))

// Values go through JSON as they would on their way into OpenSearch, which drops undefined fields.
export const expectToMatchFile = (actual, file) => {
  const stored = JSON.parse(JSON.stringify(actual ?? null))
  if (recording && !fs.existsSync(file)) fs.writeFileSync(file, `${JSON.stringify(stored, null, 2)}\n`)
  expect(stored).toEqual(readJson(file))
}
