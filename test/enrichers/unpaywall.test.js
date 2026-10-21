import { describe, it } from 'vitest'
import { createContext } from '../support/app.js'
import { withCassette } from '../support/cassette.js'
import { emptyMirrors, expectToMatchFile, stageCases } from '../support/stages.js'

describe('Unpaywall stage', () => {
  for (const testCase of stageCases('unpaywall')) {
    it(testCase.input.description, async () => {
      const app = await createContext()
      const calls = emptyMirrors(app, ['src.oadoi'])
      const rec = structuredClone(testCase.input.rec)

      const oadoi = await withCassette(testCase.cassette, () => app.report.works.process._unpaywall(rec))

      expectToMatchFile({ rec, oadoi }, testCase.expected)
      expectToMatchFile(calls, testCase.calls)
    })
  }
})
