import { describe, it } from 'vitest'
import { createContext } from '../support/app.js'
import { withCassette } from '../support/cassette.js'
import { expectToMatchFile, fakeIndexes, stageCases } from '../support/stages.js'

describe('OpenAlex stage', () => {
  for (const testCase of stageCases('openalex')) {
    it(testCase.input.description, async () => {
      const app = await createContext()
      const calls = fakeIndexes(app, {})
      const { rec, openalex, exists, refresh: givenRefresh } = structuredClone(testCase.input)

      const refresh = await withCassette(testCase.cassette, () => app.report.works.process._openalex(rec, openalex, exists, givenRefresh))

      expectToMatchFile({ rec, refresh }, testCase.expected)
      expectToMatchFile(calls, testCase.calls)
    })
  }
})
