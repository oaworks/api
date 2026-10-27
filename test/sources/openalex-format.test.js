import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createContext } from '../support/app.js'

const [recorded] = JSON.parse(fs.readFileSync(new URL('./cassettes/openalex-work.json', import.meta.url), 'utf8'))

describe('OpenAlex work formatting', () => {
  it.fails('keeps fractional concept scores, which the works stage turns into percentages (suspected bug: they are floored to 0)', async () => {
    const app = await createContext()
    const work = structuredClone(recorded.response)
    const scores = work.concepts.map((concept) => concept.score)

    const formatted = await app.src.openalex.works._format(work)

    expect(formatted.concepts.map((concept) => concept.score)).toEqual(scores)
  })
})
