import { describe, it } from 'vitest'
import { createContext } from '../support/app.js'
import { withCassette } from '../support/cassette.js'
import { expectToMatchFile, fakeIndexes, stageCases } from '../support/stages.js'

describe('Previous record stage', () => {
  for (const testCase of stageCases('previous')) {
    it(testCase.input.description, async () => {
      const app = await createContext()
      const calls = fakeIndexes(app, {})
      const { rec, exists, refresh } = structuredClone(testCase.input)

      await withCassette(testCase.cassette, () => app.report.works.process._previous(rec, exists, refresh))

      expectToMatchFile({ rec }, testCase.expected)
      expectToMatchFile(calls, testCase.calls)
    })
  }
})
