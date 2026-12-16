import { describe, expect, it } from 'vitest'
import { bindTo, loadFragments } from '../support/fragments.js'

const doi = '10.1234/example'
const tokens = { token: 'live-token', sandbox: 'sandbox-token' }

const fakeZenodo = ({ alreadyHas = false } = {}) => {
  const requests = []
  const fetch = async (url) => {
    requests.push(new URL(url))
    const { pathname } = new URL(url)
    if (pathname === '/api/records') return { hits: alreadyHas ? { total: 1, hits: [{ id: 99 }] } : { total: 0, hits: [] } }
    if (pathname === '/api/deposit/depositions') return { id: 123, metadata: { prereserve_doi: { doi: '10.5072/zenodo.123' } } }
    if (pathname.endsWith('/files')) return { links: { download: `https://${new URL(url).host}/files/paper.pdf` } }
    if (pathname.endsWith('/actions/publish')) return { id: 123 }
    throw new Error(`Unexpected request to ${url}`)
  }
  return { fetch, requests }
}

const deposit = async ({ demo, zenodo = tokens, alreadyHas } = {}) => {
  const { P, S } = loadFragments(['worker/src/deposit.coffee', 'worker/src/sources/zenodo.coffee'], { settings: { dev: false }, secrets: { zenodo } })
  const { fetch, requests } = fakeZenodo({ alreadyHas })
  const params = { doi, demo, email: 'author@example.com', metadata: { doi, title: 'A paper', author: [{ family: 'Smith', given: 'Jo' }] } }
  const context = {
    S,
    params,
    request: { files: [{ filename: 'paper.pdf', data: Buffer.from('%PDF') }] },
    fetch,
    copy: structuredClone,
    datetime: async () => '2026-11-25',
    permissions: async () => ({ best_permission: { licence: 'cc-by', version: 'acceptedVersion' } }),
    archivable: async () => ({ archivable: true, checksum: 'checksum', name: 'paper.pdf', version: 'acceptedVersion' }),
    sleep: async () => {},
    deposits: async () => {},
    mail: async () => {},
    templates: async () => ({ content: '' }),
    template: async () => ({ subject: 'Deposit', content: '' }),
  }
  context.src = bindTo(context, P.src)
  const record = await P.deposit.call(context)
  return { record, requests }
}

const depositions = (requests) => requests.filter((url) => url.pathname.startsWith('/api/deposit'))
const tokensUsed = (requests) => new Set(requests.map((url) => url.searchParams.get('access_token')).filter(Boolean))

describe('deposits to Zenodo from a live API', () => {
  it('sends a demo deposit to the sandbox, with the sandbox token', async () => {
    const { record, requests } = await deposit({ demo: true })

    expect(depositions(requests)).not.toHaveLength(0)
    expect(new Set(requests.map((url) => url.host))).toEqual(new Set(['sandbox.zenodo.org']))
    expect(tokensUsed(requests)).toEqual(new Set(['sandbox-token']))
    expect(record.zenodo.url).toBe('https://sandbox.zenodo.org/record/123')
  })

  it('sends any other deposit to Zenodo, with the live token', async () => {
    const { record, requests } = await deposit()

    expect(depositions(requests)).not.toHaveLength(0)
    expect(new Set(requests.map((url) => url.host))).toEqual(new Set(['zenodo.org']))
    expect(tokensUsed(requests)).toEqual(new Set(['live-token']))
    expect(record.zenodo.url).toBe('https://zenodo.org/record/123')
  })

  it('sends every deposit to the sandbox when always_sandbox is set, even with a live token', async () => {
    const { record, requests } = await deposit({ zenodo: { ...tokens, always_sandbox: true } })

    expect(depositions(requests)).not.toHaveLength(0)
    expect(new Set(requests.map((url) => url.host))).toEqual(new Set(['sandbox.zenodo.org']))
    expect(tokensUsed(requests)).toEqual(new Set(['sandbox-token']))
    expect(record.zenodo.url).toBe('https://sandbox.zenodo.org/record/123')
  })

  it('leaves a demo deposit for review when there is no sandbox token', async () => {
    const { record, requests } = await deposit({ demo: true, zenodo: { token: 'live-token' } })

    expect(depositions(requests)).toHaveLength(0)
    expect(tokensUsed(requests)).toEqual(new Set())
    expect(record).toMatchObject({ type: 'review', error: 'No Zenodo credentials available' })
  })

  it('deposits a demo again when the sandbox already has the DOI', async () => {
    const { record, requests } = await deposit({ demo: true, alreadyHas: true })

    expect(depositions(requests)).not.toHaveLength(0)
    expect(record).toMatchObject({ type: 'zenodo', zenodo: { url: 'https://sandbox.zenodo.org/record/123' } })
  })
})
