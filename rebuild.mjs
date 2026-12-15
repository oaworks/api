// What `npm run watch` does on each save: builds the server, without deploying anything, then waits until the API is running it.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const url = `http://127.0.0.1:${process.env.port ?? 4000}/`
// pm2 gives the running API 60s to finish its requests before restarting it.
const restartTimeout = 75_000

const read = path => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

const runningApi = async () => {
  try {
    return await (await fetch(url)).json()
  } catch {
    return undefined
  }
}

const { stdout } = spawnSync('coffee construct.coffee build server 2>&1', { shell: true, encoding: 'utf8', maxBuffer: Infinity })
const built = read('server/dist/server.js').match(/^S\.built = "(.*)";$/m)?.[1]

// construct.coffee exits with 0 even if bundling fails, which leaves the previous bundle in place.
if (!built || !read('server/dist/server.min.js').includes(built)) {
  console.log(stdout)
  console.log('Build failed, so the API is still running the last one that worked.')
  process.exit(1)
}

const giveUp = Date.now() + restartTimeout
while (Date.now() < giveUp) {
  const api = await runningApi()
  if (api?.built === built) {
    console.log(`API v${api.version} is running the build from ${built.split(' ')[4]}`)
    process.exit()
  }
  await sleep(250)
}

console.log(`Built, but the API at ${url} isn't running it. See \`pm2 logs\`.`)
process.exit(1)
