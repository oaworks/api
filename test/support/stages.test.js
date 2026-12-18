import { describe, expect, it } from 'vitest'
import { fakeIndexes, fakeServices } from './stages.js'

const records = [
  { _id: '10.1_b', DOI: '10.1/B', title: 'Second', ids: { pmid: ['2'] } },
  { _id: '10.1_a', DOI: '10.1/a', title: 'First', ids: { pmid: ['1'] } },
]

const fakeApp = () => {
  const app = { works: () => {}, index: {} }
  app.index._for = () => {}
  const calls = fakeIndexes(app, { works: records, 'index._for': { works_index: records } })
  return { app, calls }
}

const collect = async (rows) => {
  const all = []
  for await (const row of rows) all.push(row)
  return all
}

describe('index fakes', () => {
  it('reads a seeded record by key, normalised as record ids are', async () => {
    const { app, calls } = fakeApp()
    expect(await app.works('10.1/A')).toEqual(records[1])
    expect(calls).toEqual([{ call: 'works', args: ['10.1/A'] }])
  })

  it('returns the record itself for a search of size 1, and hits otherwise', async () => {
    const { app } = fakeApp()
    expect(await app.works('DOI:"10.1/b"', 1)).toEqual(records[0])
    expect(await app.works('DOI.keyword:"10.1/b"', 1)).toBeUndefined()
    expect(await app.works('*', 10)).toEqual({ hits: { total: 2, hits: records.map(({ _id, ...source }) => ({ _id, _source: source })) } })
  })

  it('matches OR clauses and nested array fields', async () => {
    const { app } = fakeApp()
    const result = await app.works('DOI.keyword:"10.1/a" OR ids.pmid.keyword:"2"')
    expect(result.hits.total).toBe(2)
  })

  it('throws on queries it cannot evaluate', async () => {
    const { app } = fakeApp()
    await expect(app.works('title:First AND DOI:*')).rejects.toThrow(/cannot evaluate/)
  })

  it('changes nothing on writes and deletes', async () => {
    const { app } = fakeApp()
    expect(await app.works({ _id: 'new' })).toBeUndefined()
    expect(await app.works('10.1/a', '')).toBeUndefined()
    expect(await app.works('10.1/a')).toEqual(records[1])
  })

  it('scrolls matching rows in the requested order', async () => {
    const { app } = fakeApp()
    const rows = await collect(app.index._for('works_index', 'DOI.keyword:"10.1/a" OR DOI.keyword:"10.1/B"', { sort: { 'title.keyword': 'asc' } }))
    expect(rows.map((row) => row.title)).toEqual(['First', 'Second'])
  })
})

describe('service fakes', () => {
  it('answers every call with the canned response, recording a snapshot of the arguments', async () => {
    const app = { permissions: () => {} }
    app.permissions.journals = { oa: { type: () => {} } }
    const calls = fakeServices(app, { permissions: { best_permission: { can_archive: true } }, 'permissions.journals.oa.type': 'gold' })
    const meta = { DOI: '10.1/a' }

    expect(await app.permissions(meta)).toEqual({ best_permission: { can_archive: true } })
    meta.DOI = 'changed afterwards'
    expect(await app.permissions.journals.oa.type(['1234-5678'])).toBe('gold')
    expect(calls).toEqual([
      { call: 'permissions', args: [{ DOI: '10.1/a' }] },
      { call: 'permissions.journals.oa.type', args: [['1234-5678']] },
    ])
  })

  it('records into the list from fakeIndexes, in the order calls happen', async () => {
    const { app, calls } = fakeApp()
    app.permissions = () => {}
    fakeServices(app, { permissions: 'answer' }, calls)

    await app.works('10.1/a')
    await app.permissions('10.1/a')
    await app.works('10.1/b')
    expect(calls.map(({ call }) => call)).toEqual(['works', 'permissions', 'works'])
  })
})
