import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import FailureReporter from '../support/failure-reporter.js'

const root = fileURLToPath(new URL('../..', import.meta.url))
const reporterPath = path.join(root, 'test/support/failure-reporter.js')
const vitestBin = path.join(root, 'node_modules/vitest/vitest.mjs')

let dir
let failuresFile
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'failure-reporter-'))
  failuresFile = path.join(dir, 'failures.json')
  process.env.TEST_FAILURES_FILE = failuresFile
})
afterEach(() => {
  delete process.env.TEST_FAILURES_FILE
  fs.rmSync(dir, { recursive: true, force: true })
})

const readFailures = () => JSON.parse(fs.readFileSync(failuresFile, 'utf8'))

// Runs fixture test files in their own vitest run, outside this suite's include pattern.
const runFixtures = (files) => {
  for (const [name, source] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), source)
  spawnSync(process.execPath, [vitestBin, 'run', '--globals', '--silent', `--reporter=${reporterPath}`], {
    cwd: dir,
    env: process.env,
  })
  return readFailures()
}

const endRun = (testModules, reason = 'failed', unhandledErrors = []) => {
  const reporter = new FailureReporter()
  reporter.onInit({ config: { root: dir } })
  reporter.onTestRunEnd(testModules, unhandledErrors, reason)
  return readFailures()
}

const moduleWith = (errors) => ({
  moduleId: path.join(dir, 'a.test.js'),
  errors: () => [],
  children: { allSuites: () => [], allTests: () => [{ fullName: 'a test', meta: () => ({}), result: () => ({ errors }) }] },
})

describe('a failing run', () => {
  it('reports failing tests and failing suite hooks against their test file', () => {
    const failures = runFixtures({
      'a.test.js': `
        it('fails', () => expect(1).toBe(2))
        describe('a suite', () => {
          beforeAll(() => { throw new Error('setup broke') })
          it('never runs', () => {})
        })`,
    })
    expect(failures).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ test: 'fails', testFile: 'a.test.js' }),
        { test: 'a suite', testFile: 'a.test.js', errors: [expect.objectContaining({ message: 'setup broke' })] },
      ]),
    )
  })

  it('is never reported as empty when it ended without a failing test', () => {
    const [failure, ...rest] = endRun([], 'interrupted')
    expect(rest).toEqual([])
    expect(failure.errors[0].message).toContain('interrupted')
  })

  it('reports nothing for a passing run', () => {
    expect(endRun([], 'passed')).toEqual([])
  })

  it('keeps reporting when an error message or diff is not a string', () => {
    const [failure] = endRun([moduleWith([{ message: 42, diff: { a: 1 } }])])
    expect(failure.errors).toEqual([{ message: '42', diff: '[object Object]' }])
  })
})
