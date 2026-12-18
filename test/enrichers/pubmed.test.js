import fs from 'node:fs'
import { describe } from 'vitest'
import { createContext } from '../support/app.js'
import { withCassette } from '../support/cassette.js'
import { caseTest, expectToMatchFile, fakeIndexes, stageCases } from '../support/stages.js'

const pubmed = JSON.parse(fs.readFileSync(new URL('../seeds/src_pubmed.json', import.meta.url), 'utf8'))

describe('PubMed stage', () => {
  for (const testCase of stageCases('pubmed')) {
    caseTest(testCase.input.description, async () => {
      const app = await createContext()
      const calls = fakeIndexes(app, { 'src.pubmed': pubmed })
      const { rec } = structuredClone(testCase.input)

      const found = await withCassette(testCase.cassette, () => app.report.works.process._pubmed(rec))

      expectToMatchFile({ rec, pubmed: found }, testCase.expected)
      expectToMatchFile(calls, testCase.calls)
    })
  }
})
