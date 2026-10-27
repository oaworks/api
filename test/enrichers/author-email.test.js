import { describe } from 'vitest'
import { createContext } from '../support/app.js'
import { withCassette } from '../support/cassette.js'
import { caseTest, expectToMatchFile, fakeIndexes, stageCases } from '../support/stages.js'

describe('Author email stage', () => {
  for (const testCase of stageCases('author-email')) {
    caseTest(testCase.input.description, async () => {
      const app = await createContext()
      const calls = fakeIndexes(app, {})
      const { rec, exists, refresh } = structuredClone(testCase.input)

      await withCassette(testCase.cassette, () => app.report.works.process._authorEmail(rec, exists, refresh))

      expectToMatchFile({ rec, email: rec.email && (await app.decrypt(rec.email)) }, testCase.expected)
      expectToMatchFile(calls, testCase.calls)
    })
  }
})
