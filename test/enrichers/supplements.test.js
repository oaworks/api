import { describe } from 'vitest'
import { createContext } from '../support/app.js'
import { withCassette } from '../support/cassette.js'
import { caseTest, expectToMatchFile, fakeIndexes, stageCases } from '../support/stages.js'

describe('Supplements stage', () => {
  for (const testCase of stageCases('supplements')) {
    caseTest(testCase.input.description, async () => {
      const app = await createContext()
      const { rec, indexes } = structuredClone(testCase.input)
      const calls = fakeIndexes(app, { 'index._for': {}, ...indexes })

      await withCassette(testCase.cassette, () => app.report.works.process._supplements(rec))

      expectToMatchFile({ rec }, testCase.expected)
      expectToMatchFile(calls, testCase.calls)
    })
  }
})
