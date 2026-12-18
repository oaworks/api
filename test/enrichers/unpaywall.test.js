import { describe } from 'vitest'
import { createContext } from '../support/app.js'
import { withCassette } from '../support/cassette.js'
import { caseTest, emptyIndexes, expectToMatchFile, stageCases } from '../support/stages.js'

describe('Unpaywall stage', () => {
  for (const testCase of stageCases('unpaywall')) {
    caseTest(testCase.input.description, async () => {
      const app = await createContext()
      const calls = emptyIndexes(app, ['src.oadoi'])
      const rec = structuredClone(testCase.input.rec)

      const oadoi = await withCassette(testCase.cassette, () => app.report.works.process._unpaywall(rec))

      expectToMatchFile({ rec, oadoi }, testCase.expected)
      expectToMatchFile(calls, testCase.calls)
    })
  }
})
