# Enricher functional tests

## Goal

File-based, auditable functional tests for each stage of `P.report.works.process` (`worker/src/report.coffee`). For each stage and each input work there is a folder holding the input, the recorded third-party HTTP traffic, the calls made to faked indexes and services, and the expected output.

## Steps

Each step is its own commit (conventional commits).

1. **Separate third-party calls from mirroring.** Each source the enricher reaches gets three layers:
   - **client**: one function per third-party request, returning the raw response. This is the seam for VCR now and a circuit breaker later.
   - **format**: the existing `_format`, a pure function.
   - **cache**: reads the mirror index, applies the source's freshness rule, calls the client on a miss, formats and saves.

   Enricher code only calls the cache layer. The clients are:

   | Client | Third party |
   |---|---|
   | `src.crossref.works._fetch(doi)` | Crossref |
   | `src.openalex.works._fetch(id)` | OpenAlex (`id` is `https://doi.org/<doi>`, a W-id, or `pmid:<pmid>`) |
   | `src.oadoi._fetch(doi)` | Unpaywall |
   | `src.epmc.search._fetch(query, cursor, size)` | Europe PMC search |
   | `src.epmc.xml._fetchFromEbi(pmcid)` | Europe PMC full text |
   | `src.epmc.xml._fetchFromNcbi(pmcid)` | NCBI full text |

   Clients are underscored functions on an existing node (like `_format`). A `_`-prefixed plain object would not have its functions bound by `P`.
2. **Choose and install a VCR package** (nock). It records and replays client traffic, and fails on any unexpected host or request.
3. **Write `test/enrichers/README.md`** explaining how to run, record and re-record the tests.
4. **Extract the stages one at a time** from `report.works.process` into their own functions, with `process` calling them in turn. Each extraction is committed with its functional tests. Done; an end-to-end test recorded against the original `process` shows the stages compose to the same behaviour.

## Stages

In the order `process` calls them:

| Stage | Third parties | Indexes it reads or changes |
|---|---|---|
| `_identify`: inputs, lookups, previous record, `refresh` | Europe PMC, Crossref, OpenAlex | `src_epmc`, `src_epmc_notinepmc`, `src_crossref_works`, `src_openalex_works`, `report_works` |
| `_crossref`: map the Crossref record, handle replaced versions | | `report_works`, `report_orgs_supplements` |
| `_openalex`: map the OpenAlex record | | |
| `_unpaywall` | Unpaywall | `src_oadoi` |
| `_supplements`: supplements, orgs, author count | | `report_orgs_supplements` |
| `_previous`: carry over the previous record | | |
| `_authorEmail`: greeting name, email encryption | | |
| `_pubmed` | none (mirror only) | `src_pubmed` |
| `_permissions`: can archive, version, journal OA type | via the permissions service | the service searches `permissions_*`, `src_doaj_journals`, `src_ror` and `src_oadoi` |
| `_europepmc` | Europe PMC, NCBI (full-text fallback) | `src_epmc`, `src_epmc_notinepmc`, full-text XML on disk under `S.directory` |
| `_derived`: OA and data availability flags | | |
| `_supplementOverrides` | | |

Saving the record, its `_id` and timestamps, and requeueing on error stay in `process`.

## How dependencies are faked

- **Third parties** are replayed from nock cassettes. The Crossref and OpenAlex mapping stages start from records already fetched, so their cassettes are empty, which proves they make no requests.
- **Read-through mirrors always miss**, so the cassette is the only source of upstream data. Every call to them, reads included, is recorded to `calls.json` instead of reaching OpenSearch, so test order never matters.
- **Other indexes** a stage reads or changes (such as `report_works`, `report_orgs_supplements`, `src_pubmed`) are faked the same way, seeded with records from the case or from `test/seeds/`. The fakes answer the query forms the stages use and throw on any other.
- **The permissions service** is faked as a whole, with answers recorded from `api.oa.works`, because it searches several dataset indexes. Its calls are recorded to `calls.json` alongside the index calls, in the order they happen.
- **The Europe PMC full-text cache is on disk** (`S.directory/epmc/fulltext/`), so tests point `S.directory` at an empty temporary folder.
- **Time** is fixed with `useFixedClock` where a stage writes or compares timestamps.

## Test folder layout

```
test/enrichers/<stage>/<case>/
  input.json          # a description of the case, and the stage's inputs
  cassette.json       # third-party traffic for this stage
  calls.json          # every call the stage made to a fake, in order
  expected.json       # the record after this stage, and anything the stage returns
test/seeds/           # index fixtures shared between tests
```

Inputs are chosen from the `report_works` fixtures, picking works that cover each stage's branches. Expected outputs come from a recording run and are checked by hand. Where a case shows a suspected bug, `expected.json` holds the behaviour we believe is correct and the case fails until the code is fixed or the expectation is corrected (see "Suspected bugs" in the README).

## Still to do

- Test the permissions service itself against a seeded OpenSearch, with `permissions_*`, DOAJ, Crossref journals and an Unpaywall slice loaded per test.
- Test the sources' freshness rules (hit, stale, miss, cached "not found", `refresh`) with a fake clock and a fake client, without cassettes.
- Make clients report "unavailable" separately from "not found". Crossref does, for the strict lookup in `_identify`; Europe PMC still caches a 0-result search as "not in EPMC", so an outage must never look like an empty result. This is the first step towards a circuit breaker per third party.
- Inject a clock rather than reading `Date` directly.
- Test data drawn from the gitignored fixtures has private fields (author emails, `author_email_name`, private-sheet supplement values) replaced with synthetic values before committing. Keep doing so for new cases.
