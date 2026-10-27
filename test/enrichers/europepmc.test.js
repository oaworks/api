import { afterEach, beforeEach, describe, vi } from 'vitest'
import { createContext } from '../support/app.js'
import { withCassette } from '../support/cassette.js'
import { caseTest, emptyIndexes, expectToMatchFile, stageCases, useFixedClock } from '../support/stages.js'

describe('Europe PMC stage', () => {
  beforeEach(useFixedClock)
  afterEach(() => vi.useRealTimers())

  for (const testCase of stageCases('europepmc')) {
    caseTest(testCase.input.description, async () => {
      const app = await createContext()
      const calls = emptyIndexes(app, ['src.epmc', 'src.epmc.notinepmc'])
      const { rec, epmc, refresh, everything_asked } = structuredClone(testCase.input)

      const found = await withCassette(testCase.cassette, () => app.report.works.process._europepmc(rec, epmc, refresh, everything_asked))

      expectToMatchFile({ rec, epmc: found }, testCase.expected)
      expectToMatchFile(calls, testCase.calls)
    })
  }
})
