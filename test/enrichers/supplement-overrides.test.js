import { describe, it } from 'vitest'
import { createContext } from '../support/app.js'
import { withCassette } from '../support/cassette.js'
import { expectToMatchFile, fakeIndexes, stageCases } from '../support/stages.js'

describe('Supplement overrides stage', () => {
  for (const testCase of stageCases('supplement-overrides')) {
    it(testCase.input.description, async () => {
      const app = await createContext()
      const calls = fakeIndexes(app, {})
      const { rec } = structuredClone(testCase.input)

      await withCassette(testCase.cassette, () => app.report.works.process._supplementOverrides(rec))

      expectToMatchFile({ rec }, testCase.expected)
      expectToMatchFile(calls, testCase.calls)
    })
  }
})
