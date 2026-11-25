import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import coffee from 'coffeescript'

const root = fileURLToPath(new URL('../..', import.meta.url))

// Evaluates just the named worker/src files, sharing P and S as construct.coffee's bundle does, so a test needs no app dependencies and stubs only what those files call.
export const loadFragments = (files, { settings = {}, secrets = {} } = {}) => {
  const code = files.map((file) => coffee.compile(fs.readFileSync(path.join(root, 'worker/src', file), 'utf8'), { bare: true })).join('\n')
  const secretNames = Object.keys(secrets).map((name) => `SECRETS_${name.toUpperCase()}`)
  const P = { src: {} }
  const S = { src: {}, ...settings }
  new Function('P', 'S', ...secretNames, code)(P, S, ...Object.values(secrets).map((value) => JSON.stringify(value)))
  return { P, S }
}

// Like the app, functions called with `@` see the request context as `this`, however deeply they are nested.
export const bindTo = (context, functions) =>
  Object.fromEntries(Object.entries(functions).map(([name, value]) => [
    name,
    typeof value === 'function' ? value.bind(context) : value && typeof value === 'object' ? bindTo(context, value) : value,
  ]))
