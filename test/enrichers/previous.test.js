import { describe } from 'vitest'
import { createContext } from '../support/app.js'
import { withCassette } from '../support/cassette.js'
import { caseTest, expectToMatchFile, fakeIndexes, stageCases } from '../support/stages.js'

describe('Previous record stage', () => {
  for (const testCase of stageCases('previous')) {
    caseTest(testCase.input.description, async () => {
      const app = await createContext()
      const calls = fakeIndexes(app, {})
      const { rec, exists, refresh } = structuredClone(testCase.input)

      await withCassette(testCase.cassette, () => app.report.works.process._previous(rec, exists, refresh))

      expectToMatchFile({ rec }, testCase.expected)
      expectToMatchFile(calls, testCase.calls)
    })
  }
})
