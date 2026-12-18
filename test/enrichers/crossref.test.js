import { afterEach, beforeEach, describe, vi } from 'vitest'
import { createContext } from '../support/app.js'
import { withCassette } from '../support/cassette.js'
import { caseTest, expectToMatchFile, fakeIndexes, stageCases, useFixedClock } from '../support/stages.js'

describe('Crossref stage', () => {
  beforeEach(useFixedClock)
  afterEach(() => vi.useRealTimers())

  for (const testCase of stageCases('crossref')) {
    caseTest(testCase.input.description, async () => {
      const app = await createContext()
      const { rec, cr, exists, refresh: givenRefresh, indexes } = structuredClone(testCase.input)
      const calls = fakeIndexes(app, { 'report.works': [], 'report.orgs.supplements': [], 'index._for': {}, ...indexes })

      const refresh = await withCassette(testCase.cassette, () => app.report.works.process._crossref(rec, cr, exists, givenRefresh))

      expectToMatchFile({ rec, refresh }, testCase.expected)
      expectToMatchFile(calls, testCase.calls)
    })
  }
})
