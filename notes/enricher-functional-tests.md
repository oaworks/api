# Enricher functional tests

## Goal

File-based, auditable functional tests for each stage of `P.report.works.process` (`worker/src/report.coffee`). For each stage and each input work there is a folder holding the input, the recorded third-party HTTP traffic, and the expected output.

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
2. **Choose and install a VCR package.** It records and replays client traffic, passes OpenSearch traffic through, and fails on any unexpected host or request.
3. **Write `test/enrichers/README.md`** explaining how to run, record and re-record the tests.
4. **Extract the stages one at a time** from `report.works.process` into their own functions, with `process` calling them in turn. Each extraction is committed with its functional tests.

## Stages

| Stage | Third parties | Index state it reads |
|---|---|---|
| Identifier normalisation | Europe PMC (PMCID input), OpenAlex | previous `report_works` record |
| Crossref | Crossref | `report_orgs_supplements` (for `update-to`) |
| OpenAlex | OpenAlex | |
| Unpaywall | Unpaywall | |
| Supplements and orgs | | `report_orgs_supplements` |
| Author email name | | |
| Publisher name | | `report_publishers` |
| PubMed | none (mirror only) | `src_pubmed` |
| Permissions and journal OA type | Crossref, Unpaywall | `permissions_*`, `src_doaj_journals`, `src_crossref_journals`, `src_ror`, `src_oadoi` (searched as a dataset) |
| Funder country | | `report_orgs` |
| Europe PMC | Europe PMC, NCBI (full-text fallback) | `src_epmc`, `src_epmc_notinepmc`, `licences` (empty in production), full-text XML on disk under `S.directory` |
| Final derivations | | |

## How mirroring fits

Mirror indexes (`src_*`) are filled two ways: by bulk loaders that run in the background, and as a read-through cache when a lookup misses. In enricher tests:

- **Read-through mirrors always miss**, so the cassette is the only source of upstream data. Every call to them, reads included, is recorded to `calls.json` instead of reaching OpenSearch, so test order never matters. Other indexes a stage reads or changes (such as `report_works`) are faked the same way, seeded with records where a case needs them.
- **Mirrors searched as datasets** (permissions, PubMed) are seeded from files in `test/seeds/` into a real OpenSearch.
- **The Europe PMC full-text cache is on disk** (`S.directory/epmc/fulltext/`), so tests point `S.directory` at an empty temporary folder.
- **Freshness rules** (hit, stale, miss, cached "not found", `refresh`) get their own tests with a fake clock and a fake client, without cassettes.

## Test folder layout

```
test/enrichers/<stage>/<doi_slug>/
  input.json          # the record before this stage, plus any previous report_works record
  cassette.json       # third-party traffic for this stage
  calls.json          # every call the stage made to a fake, in order
  expected.json       # the record after this stage, with time-dependent fields removed
test/seeds/           # index fixtures shared between tests
```

Inputs are chosen from the `report_works` fixtures, picking DOIs that cover each stage's branches. Expected outputs come from a recording run and are checked by hand. The stored `report_works` record is used for comparison only, because it was built against older upstream data.

## Things to fix along the way

- Inject a clock. `updated`, `took`, the `*_date` fields, refresh windows and Europe PMC's 3-year rule all use the current time. Until then, stage tests that write timestamps fix `Date` with `useFixedClock`.
- Make the previous `report_works` record an explicit input to the stages instead of an index read.
- Make clients report "unavailable" separately from "not found". Europe PMC caches a 0-result search as "not in EPMC", so an outage must never look like an empty result.
- Reset the in-memory `_report_publishers` and `_processing_orgs` caches between tests.
- Test data is drawn from the gitignored fixtures, so private fields (author emails, `author_email_name`, private-sheet supplement values) are replaced with synthetic values before committing.
- Tests are written in JavaScript and run with Vitest. They load the app the same way `construct.coffee` builds it: every `worker/src` file compiled and joined into one script.
