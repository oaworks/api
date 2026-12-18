import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import { attributeFailureTo } from './case-files.js'

const recording = ['record', 'update'].includes(process.env.NOCK_BACK_MODE)
const enrichersDir = fileURLToPath(new URL('../enrichers', import.meta.url))

export const useFixedClock = () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-22T00:00:00Z'))
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

// A suspected-bug case expects the behaviour we believe is correct, so it runs as an expected failure. If the code is
// fixed, the case fails with "Expect test to fail", as a prompt to drop the suffix from its description.
export const caseTest = (description, fn) => (/\(suspected bug: .+\)$/.test(description) ? it.fails : it)(description, fn)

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
const isKeyLike = (value) => typeof value === 'string' && !/[\s*~?="]/.test(value)
const isKeyRead = (args) => args.length === 1 && isKeyLike(args[0])
const isSearch = (args) => typeof args[0] === 'string' && !isKeyLike(args[0])
const idOf = (key) => key.replace(/\//g, '_').toLowerCase()

// Real index calls are network I/O, so fakes yield to the event loop too: code that forgets to await one behaves as in production.
const ioDelay = () => new Promise((resolve) => setImmediate(resolve))

const valuesAt = (record, path) => path.split('.').reduce(
  (values, key) => values.flatMap((value) => value?.[key] ?? []).flatMap((value) => (Array.isArray(value) ? value : [value])),
  [record],
)

// Understands only the query forms the works stages use, and throws on anything else rather than quietly finding nothing.
// A .keyword field matches exactly; any other field matches case-insensitively, standing in for OpenSearch's analysed match.
const matcher = (query) => {
  if (query === '*') return () => true
  const clauses = query.split(' OR ').map((clause) => {
    const [, field, value] = clause.match(/^([\w.-]+):"([^"]*)"$/) ?? []
    if (!field) throw new Error(`Index fakes cannot evaluate the query ${query}`)
    if (field.endsWith('.keyword')) return (record) => valuesAt(record, field.slice(0, -'.keyword'.length)).includes(value)
    return (record) => valuesAt(record, field).some((found) => String(found).toLowerCase() === value.toLowerCase())
  })
  return (record) => clauses.some((matches) => matches(record))
}

const sorted = (records, sort) => {
  const [[field, direction] = []] = Object.entries(sort ?? {})
  if (!field) return records
  const valueOf = (record) => String(valuesAt(record, field.replace(/\.keyword$/, ''))[0] ?? '')
  return [...records].sort((a, b) => valueOf(a).localeCompare(valueOf(b)) * (direction === 'desc' ? -1 : 1))
}

// As P._wrapper does, a search of size 1 returns the record itself, and any other search returns OpenSearch's hits.
const searchResult = (records, query, size) => {
  const matches = records.filter(matcher(query)).map((record) => structuredClone(record))
  if (size === 1) return matches[0]
  return { hits: { total: matches.length, hits: matches.map(({ _id, ...source }) => ({ _id, _source: source })) } }
}

const fakeIndex = (calls, name, records) => async (...args) => {
  calls.push({ call: name, args })
  await ioDelay()
  if (isKeyRead(args)) return structuredClone(records.find((record) => record._id === idOf(args[0])))
  if (isSearch(args)) return searchResult(records, args[0], typeof args[1] === 'number' ? args[1] : args[1]?.size)
}

const fakeScroll = (calls, rowsByIndex) => async function* (...args) {
  calls.push({ call: 'index._for', args })
  const matches = matcher(args[1])
  for (const row of sorted(rowsByIndex[args[0]] ?? [], args[2]?.sort)) {
    await ioDelay()
    if (matches(row)) yield structuredClone(row)
  }
}

const replace = (app, name, fake) => {
  const keys = name.split('.')
  const parent = keys.slice(0, -1).reduce((node, key) => node[key], app)
  parent[keys.at(-1)] = Object.assign(fake, parent[keys.at(-1)])
}

// Replaces index functions with fakes that record every call. A key read finds a seeded record by _id, a search
// matches seeded records, and writes and deletes change nothing. 'index._for' scrolls yield the rows seeded for the index name.
export const fakeIndexes = (app, seeds) => {
  const calls = []
  for (const [name, seed] of Object.entries(seeds)) {
    replace(app, name, name === 'index._for' ? fakeScroll(calls, seed) : fakeIndex(calls, name, seed))
  }
  return calls
}

// Replaces whole services with fakes that record every call and answer with a canned response. For stages that only
// glue a service in, when the service itself needs more than index fakes can provide. Passing the list returned by
// fakeIndexes as calls records both kinds of call in one list, in the order they happen.
export const fakeServices = (app, responses, calls = []) => {
  for (const [name, response] of Object.entries(responses)) {
    replace(app, name, async (...args) => {
      calls.push({ call: name, args: structuredClone(args) })
      await ioDelay()
      return structuredClone(response)
    })
  }
  return calls
}

export const emptyIndexes = (app, names) => fakeIndexes(app, Object.fromEntries(names.map((name) => [name, []])))

// Values go through JSON as they would on their way into OpenSearch, which drops undefined fields.
export const expectToMatchFile = (actual, file) => {
  const stored = JSON.parse(JSON.stringify(actual ?? null))
  if (recording && !fs.existsSync(file)) fs.writeFileSync(file, `${JSON.stringify(stored, null, 2)}\n`)
  attributeFailureTo(file, () => expect(stored).toEqual(readJson(file)))
}
