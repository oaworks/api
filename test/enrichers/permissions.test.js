import { describe } from 'vitest'
import { createContext } from '../support/app.js'
import { withCassette } from '../support/cassette.js'
import { caseTest, expectToMatchFile, fakeServices, stageCases } from '../support/stages.js'

// Permissions itself searches several dataset indexes; this stage is tested against its answers, recorded from api.oa.works.
describe('Permissions stage', () => {
  for (const testCase of stageCases('permissions')) {
    caseTest(testCase.input.description, async () => {
      const app = await createContext()
      const { rec, oadoi, cr, services } = structuredClone(testCase.input)
      const calls = fakeServices(app, { permissions: undefined, 'permissions.journals.oa.type': undefined, ...services })

      await withCassette(testCase.cassette, () => app.report.works.process._permissions(rec, oadoi, cr))

      expectToMatchFile({ rec }, testCase.expected)
      expectToMatchFile(calls, testCase.calls)
    })
  }
})
