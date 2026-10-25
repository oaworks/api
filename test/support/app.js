import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import https from 'node:https'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import coffee from 'coffeescript'
import fetch from 'node-fetch'

const root = fileURLToPath(new URL('../..', import.meta.url))
const workerRequire = createRequire(path.join(root, 'worker/package.json'))

// Same order as construct.coffee's _walk: a directory's files come before its subdirectories'.
const sourceFiles = (dir) => {
  const entries = fs.readdirSync(dir).sort().map((name) => path.join(dir, name))
  const subdirectories = entries.filter((entry) => fs.lstatSync(entry).isDirectory())
  const files = entries.filter((entry) => entry.endsWith('.coffee') && !subdirectories.includes(entry))
  return [...files, ...subdirectories.flatMap(sourceFiles)]
}

let compiled
const compileWorker = () => {
  compiled ??= sourceFiles(path.join(root, 'worker/src'))
    .map((file) => coffee.compile(fs.readFileSync(file, 'utf8'), { bare: true }))
    .join('\n')
    .replace(/^import\s*\{([^}]+)\}\s*from\s*'([^']+)';?$/gm, "const {$1} = __require('$2');")
    .replace(/^import\s+(\w+)\s+from\s*'([^']+)';?$/gm, "const $1 = __require('$2');")
  if (/^import /m.test(compiled)) throw new Error('worker/src uses an import form the test loader does not support')
  return compiled
}

const nodeFs = { ...fs.promises, createReadStream: fs.createReadStream, createWriteStream: fs.createWriteStream }

// Europe PMC full text is cached under directory/epmc/fulltext, and the cache silently does nothing if that folder is missing.
const emptyDirectory = () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oaworks-test-'))
  fs.mkdirSync(path.join(directory, 'epmc/fulltext'), { recursive: true })
  return directory
}

export const testSettings = () => ({
  cron: false,
  directory: emptyDirectory(),
  encrypt: { salt: 'test-key-of-thirty-two-bytes-000', iv: 'test-iv-16-bytes' },
  index: { url: process.env.TEST_OPENSEARCH_URL ?? 'http://localhost:9200' },
})

export const testSecrets = () => ({
  mail: { to: 'tests@oa.works' },
})

// Each call evaluates the app afresh, so module-level state (in-memory caches, rate counters) never leaks between tests.
export const loadApp = ({ settings = testSettings(), secrets = testSecrets() } = {}) => {
  const secretNames = Object.keys(secrets).map((name) => `SECRETS_${name.toUpperCase()}`)
  const run = new Function('__require', 'fetch', 'fs', 'crypto', 'https', 'SECRETS_SETTINGS', ...secretNames, `${compileWorker()}\nreturn P`)
  return run(workerRequire, fetch, nodeFs, crypto, https, JSON.stringify(settings), ...Object.values(secrets).map((value) => JSON.stringify(value)))
}

// P binds every function onto the request context it is called with; a HEAD to an unroutable path does only that.
export const createContext = async (P = loadApp(), params = {}) => {
  const context = { request: { url: '/_test', method: 'HEAD', headers: {} }, params }
  await P.call(context)
  return context
}
