import { describe, expect, it } from 'vitest'
import { loadFragments } from '../support/fragments.js'

const prefixes = ['https://files.example.com/']

const fetchedFor = async (url, url_prefixes) => {
  const { P, S } = loadFragments(['worker/src/deposit.coffee'], { settings: { archivable: url_prefixes && { url_prefixes } } })
  const fetched = []
  const context = {
    S,
    fn: 'archivable',
    params: { url, timeout: 20 },
    request: {},
    convert: {},
    src: { google: { sheets: async () => [] } },
    permissions: async () => ({}),
    fetch: async (requested) => {
      fetched.push(requested)
      return Buffer.from('not a paper')
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }
  await P.archivable.call(context)
  return fetched
}

describe('archivable fetching a url param', () => {
  it('fetches a url under a configured prefix', async () => {
    const url = 'https://files.example.com/paper.pdf'
    expect(await fetchedFor(url, prefixes)).toEqual([url])
  })

  it('does not fetch a url outside the configured prefixes', async () => {
    expect(await fetchedFor('https://files.example.com.evil.com/paper.pdf', prefixes)).toEqual([])
    expect(await fetchedFor('https://example.com/paper.pdf', prefixes)).toEqual([])
  })

  it('fetches no url when no prefixes are configured', async () => {
    expect(await fetchedFor('https://files.example.com/paper.pdf', undefined)).toEqual([])
  })
})
