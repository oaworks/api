import { afterEach, beforeEach, describe, vi } from 'vitest'
import { createContext } from '../support/app.js'
import { withCassette } from '../support/cassette.js'
import { caseTest, expectToMatchFile, fakeIndexes, stageCases, useFixedClock } from '../support/stages.js'

// The full source records are in the cassette and in the recorded mirror writes; expected.json only needs to say which was chosen.
const identified = ({ cr, openalex, epmc, givenpmcid, exists, refresh }) => ({
  cr: typeof cr === 'object' ? { DOI: cr.DOI } : cr,
  openalex: openalex && { id: openalex.id, doi: openalex.doi },
  epmc: epmc && { pmcid: epmc.pmcid, doi: epmc.doi },
  givenpmcid,
  exists: exists && { _id: exists._id },
  refresh,
})

describe('Identify stage', () => {
  beforeEach(useFixedClock)
  afterEach(() => vi.useRealTimers())

  for (const testCase of stageCases('identify')) {
    caseTest(testCase.input.description, async () => {
      const app = await createContext()
      const { ident, openalex, refresh, everything, indexes } = structuredClone(testCase.input)
      const calls = fakeIndexes(app, {
        'src.crossref.works': [],
        'src.openalex.works': [],
        'src.epmc': [],
        'src.epmc.notinepmc': [],
        'report.works': [],
        ...indexes,
      })
      const rec = {}

      const result = await withCassette(testCase.cassette, () => app.report.works.process._identify(rec, ident, openalex, refresh, everything))

      expectToMatchFile({ rec, ...identified(result) }, testCase.expected)
      expectToMatchFile(calls, testCase.calls)
    })
  }
})
