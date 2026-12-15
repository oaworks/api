import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import nock from 'nock'
import { attributeFailureTo, markCaseFolder } from './case-files.js'

// nock's own default, 'dryrun', would quietly let unrecorded requests reach the network.
nock.back.setMode(process.env.NOCK_BACK_MODE ?? 'lockdown')

const hostOf = (url) => new URL(url).host

const decoders = { gzip: zlib.gunzipSync, deflate: zlib.inflateSync, br: zlib.brotliDecompressSync }

const readable = (call) => {
  const headers = call.rawHeaders ?? {}
  const decode = decoders[headers['content-encoding']]
  let response = call.response
  if (decode && Array.isArray(response)) {
    const text = decode(Buffer.from(response.join(''), 'hex')).toString('utf8')
    try {
      response = JSON.parse(text)
    } catch {
      response = text
    }
  }
  const { rawHeaders, responseIsBinary, ...rest } = call
  return { ...rest, response, rawHeaders: { 'content-type': headers['content-type'] } }
}

// P.fetch swallows request errors, so an unrecorded request would otherwise surface only as an empty result.
export const withCassette = async (file, run, { passthrough = [] } = {}) => {
  if (fs.existsSync(path.join(path.dirname(file), 'input.json'))) markCaseFolder(path.dirname(file))
  const allowedHosts = passthrough.map(hostOf)
  const unexpectedRequests = []
  const onNoMatch = (request) => {
    if (!allowedHosts.includes(hostOf(request.url))) unexpectedRequests.push(`${request.method} ${request.url}`)
  }

  nock.back.fixtures = path.dirname(file)
  const { nockDone, context } = await nock.back(path.basename(file), {
    afterRecord: (calls) => calls.filter((call) => !allowedHosts.includes(hostOf(call.scope))).map(readable),
  })
  allowedHosts.forEach((host) => nock.enableNetConnect(host))
  nock.emitter.on('no match', onNoMatch)

  try {
    const result = await run()
    if (!context.isRecording) {
      attributeFailureTo(file, () => {
        if (unexpectedRequests.length) throw new Error(`Requests not in ${file}:\n${unexpectedRequests.join('\n')}`)
        context.assertScopesFinished()
      })
    }
    return result
  } finally {
    nock.emitter.removeListener('no match', onNoMatch)
    nockDone()
  }
}
