import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import coffee from 'coffeescript'

const root = fileURLToPath(new URL('../..', import.meta.url))

// Evaluates just the named files (relative to the repo root), sharing P and S as construct.coffee's bundle does, so a test needs no app dependencies and stubs only what those files call.
// globals stand in for the files' npm imports, such as pino, which are left out. Returns P and S as the files left them, and the logger if they made one.
export const loadFragments = (files, { settings = {}, secrets = {}, globals = {} } = {}) => {
  const code = files.map((file) => coffee.compile(fs.readFileSync(path.join(root, file), 'utf8'), { bare: true })).join('\n')
    .replace(/^import .*$/gm, '')
  const secretNames = Object.keys(secrets).map((name) => `SECRETS_${name.toUpperCase()}`)
  const P = { src: {} }
  const S = { src: {}, ...settings }
  const exported = `${code}\nreturn { P, S, logger: typeof logger === 'undefined' ? undefined : logger }`
  return new Function('P', 'S', ...secretNames, ...Object.keys(globals), exported)(
    P, S, ...Object.values(secrets).map((value) => JSON.stringify(value)), ...Object.values(globals))
}

// Like the app, functions called with `@` see the request context as `this`, however deeply they are nested.
export const bindTo = (context, functions) =>
  Object.fromEntries(Object.entries(functions).map(([name, value]) => [
    name,
    typeof value === 'function' ? bindFunction(context, value) : value && typeof value === 'object' ? bindTo(context, value) : value,
  ]))

// Binds a function along with the functions set on it, such as a source's _fetch client.
export const bindFunction = (context, fn) => Object.assign(fn.bind(context), bindTo(context, fn))
