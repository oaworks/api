import fs from 'node:fs'
import { afterEach, beforeEach, describe, vi } from 'vitest'
import { createContext } from '../support/app.js'
import { withCassette } from '../support/cassette.js'
import { caseTest, expectToMatchFile, fakeIndexes, fakeServices, stageCases, useFixedClock } from '../support/stages.js'

const seed = (name) => JSON.parse(fs.readFileSync(new URL(`../seeds/${name}.json`, import.meta.url), 'utf8'))

// These cases were recorded against process before it was split into stages, so they check the stages still compose to the same result.
describe('Works processing end to end', () => {
  beforeEach(useFixedClock)
  afterEach(() => vi.useRealTimers())

  for (const testCase of stageCases('e2e')) {
    caseTest(testCase.input.description, async () => {
      const app = await createContext()
      const { ident, indexes, services } = structuredClone(testCase.input)
      const calls = fakeIndexes(app, {
        'src.crossref.works': [],
        'src.openalex.works': [],
        'src.oadoi': [],
        'src.epmc': [],
        'src.epmc.notinepmc': [],
        'src.pubmed': seed('src_pubmed'),
        'report.works': [],
        'report.works.count': [],
        'report.orgs.supplements': [],
        'index._for': {},
        ...indexes,
      })
      fakeServices(app, { permissions: undefined, 'permissions.journals.oa.type': undefined, ...services }, calls)

      const rec = await withCassette(testCase.cassette, () => app.report.works.process(ident))

      expectToMatchFile({ rec }, testCase.expected)
      expectToMatchFile(calls, testCase.calls)
    })
  }
})
