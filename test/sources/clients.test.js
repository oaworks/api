import { beforeEach, describe, expect, it } from 'vitest'
import { createContext } from '../support/app.js'
import { withCassette } from '../support/cassette.js'

const doi = '10.7189/jogh.14.04198'
const pmcid = 'PMC11605490'
const cassette = (name) => new URL(`./cassettes/${name}.json`, import.meta.url).pathname

let app
beforeEach(async () => {
  app = await createContext()
})

describe('third-party clients', () => {
  it('fetches a Crossref work by DOI', async () => {
    const { message: work } = await withCassette(cassette('crossref-work'), () => app.src.crossref.works._fetch(doi))
    expect(work.DOI).toBe(doi)
  })

  it('fetches an OpenAlex work by DOI', async () => {
    const work = await withCassette(cassette('openalex-work'), () => app.src.openalex.works._fetch(`https://doi.org/${doi}`))
    expect(work.doi).toBe(`https://doi.org/${doi}`)
  })

  it('fetches an Unpaywall record by DOI', async () => {
    const record = await withCassette(cassette('unpaywall-record'), () => app.src.oadoi._fetch(doi))
    expect(record.doi).toBe(doi)
  })

  it('searches Europe PMC', async () => {
    const results = await withCassette(cassette('epmc-search'), () => app.src.epmc.search._fetch(`DOI:${doi}`))
    expect(results.resultList.result[0].pmcid).toBe(pmcid)
  })

  it('fetches full-text XML from Europe PMC', async () => {
    const xml = await withCassette(cassette('epmc-fulltext'), () => app.src.epmc.xml._fetchFromEbi(pmcid))
    expect(xml).toContain('<article')
  })

  it('fetches full-text XML from NCBI', async () => {
    const xml = await withCassette(cassette('ncbi-fulltext'), () => app.src.epmc.xml._fetchFromNcbi(pmcid))
    expect(xml).toContain('<article')
  })
})
