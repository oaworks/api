import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, vi } from 'vitest'

const recording = ['record', 'update'].includes(process.env.NOCK_BACK_MODE)

export const useFixedClock = () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-22T00:00:00Z'))
}
const enrichersDir = fileURLToPath(new URL('../enrichers', import.meta.url))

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

// Every call to these mirrors is recorded and finds nothing, so the cassette is the only source of upstream data.
export const emptyMirrors = (app, names) => {
  const calls = []
  for (const name of names) {
    const keys = name.split('.')
    const parent = keys.slice(0, -1).reduce((node, key) => node[key], app)
    const mirror = parent[keys.at(-1)]
    const empty = async (...args) => {
      calls.push({ call: name, args })
    }
    parent[keys.at(-1)] = Object.assign(empty, mirror)
  }
  return calls
}

// Values go through JSON as they would on their way into OpenSearch, which drops undefined fields.
export const expectToMatchFile = (actual, file) => {
  const stored = JSON.parse(JSON.stringify(actual ?? null))
  if (recording && !fs.existsSync(file)) fs.writeFileSync(file, `${JSON.stringify(stored, null, 2)}\n`)
  expect(stored).toEqual(readJson(file))
}
