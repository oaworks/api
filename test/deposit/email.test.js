import { describe, expect, it } from 'vitest'
import { loadFragments } from '../support/fragments.js'

const logs = 'logs@example.com'

const depositEmail = async (deposit) => {
  const { P, S } = loadFragments(['worker/src/deposit.coffee'], { settings: { dev: false, log: { logs }, deposit } })
  const sent = []
  const doi = '10.1234/example'
  const context = {
    S,
    params: {
      doi,
      email: 'author@example.com',
      config: { email: 'depositor@example.com' },
      metadata: { doi, title: 'A paper', author: [] },
    },
    request: {},
    src: { zenodo: { records: { search: async () => ({}) } } },
    copy: structuredClone,
    datetime: async () => '2026-11-25',
    permissions: async () => ({}),
    archivable: async () => ({ archivable: true, checksum: 'checksum', name: 'paper.pdf' }),
    deposits: async () => {},
    templates: async () => ({ content: '' }),
    template: async () => ({ subject: 'Deposit', content: '' }),
    mail: async (message) => sent.push(message),
  }
  await P.deposit.call(context, undefined, { filename: 'paper.pdf', data: Buffer.from('%PDF') })
  return sent.find((message) => message.from)
}

describe('the email sent about a deposit', () => {
  it('comes from deposits@oa.works, and copies in the logs and shared@oa.works', async () => {
    const email = await depositEmail(undefined)

    expect(email).toMatchObject({ from: 'deposits@oa.works', to: ['depositor@example.com'], bcc: [logs, 'shared@oa.works'] })
  })

  it('comes from the configured address, and copies in the configured addresses', async () => {
    const email = await depositEmail({ from: 'deposits@example.dev', bcc: ['team@example.dev'] })

    expect(email).toMatchObject({ from: 'deposits@example.dev', bcc: [logs, 'team@example.dev'] })
  })

  it('copies in nobody but the logs when the configured list is empty', async () => {
    const email = await depositEmail({ bcc: [] })

    expect(email.bcc).toEqual([logs])
  })
})
