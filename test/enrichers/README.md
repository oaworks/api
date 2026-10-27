# Enricher functional tests

Functional tests for each stage of the works enricher (`P.report.works.process` in `worker/src/report.coffee`). The plan behind them is in [notes/enricher-functional-tests.md](../../notes/enricher-functional-tests.md).

## Setup

```sh
npm install               # test tooling (Vitest, nock)
(cd worker && npm install) # app dependencies the tests load
```

No test needs OpenSearch or network access: indexes are faked, seeded where needed from `test/seeds/`, and third-party HTTP is replayed from cassettes.

## Running

```sh
npm test                               # everything, replaying cassettes
npx vitest run test/enrichers/crossref # one stage
```

Tests never reach a third party. Any request that isn't in the test's cassette fails the test, and so does a recorded request that is never made.

## Continuous integration

On a pull request, CI comments on each failure ([docs/continuous-integration.md](../../docs/continuous-integration.md)). A case test's failure is attributed to a file in its case folder: the `expected.json` or `calls.json` that didn't match, the `cassette.json` when a request wasn't recorded or a recording wasn't used, or `input.json` when none of those accounts for it (for example, the stage threw). Most failures are in case files the pull request doesn't change, so they appear in the summary comment, linked to the exact file.

## Layout

One folder per stage, and one folder per input work inside it:

```
test/enrichers/<stage>/<doi_slug>/
  input.json          # a description of the case, and the record before this stage
  cassette.json       # third-party HTTP for this stage
  calls.json          # every call the stage made to a fake, in order
  expected.json       # the record after this stage, and any source record the stage returns
test/seeds/           # index fixtures shared between tests
```

## Adding a case

1. Pick a work from the `report_works` fixtures that exercises a branch the stage doesn't cover yet.
2. Create its folder with an `input.json`. Replace private values (author emails, `author_email_name`, private-sheet supplement fields) with synthetic ones.
3. Record it: `npm run test:record -- test/enrichers/<stage>`. This records any missing cassette and writes any missing `expected.json` and `calls.json`.
4. Read all three files before committing. `expected.json` is the assertion, so check it is right, not just plausible.

## Re-recording

`NOCK_BACK_MODE=update npx vitest run test/enrichers/<stage>` re-records every cassette for that stage against the live APIs. To refresh an expected output, delete `expected.json` and record again. Upstream data changes, so review the diff before committing.

## End to end

`e2e.test.js` runs `P.report.works.process` as a whole on the cases in `e2e/`, with the same fakes and seeds as the stage tests. These cases were recorded against `process` before it was split into stages, and still pass, so they show the stages compose to the original behaviour.

Unlike the stage tests, they record current behaviour, suspected bugs included. When fixing a bug, check the change in each `expected.json` here, then delete and re-record the affected cases.

## Suspected bugs

Some cases expect the behaviour we believe is correct where we suspect a bug. Their description ends with `(suspected bug: …)`, and they run as expected failures (`it.fails`), so the suite stays green while the code still behaves as it does today. Vitest counts them as "expected fail".

If a change makes one of them pass, it fails with "Expect test to fail". That means the suspected bug is fixed, or the code changed in a way worth checking. Remove the suffix from its description and its entry below, then delete and re-record the affected end-to-end cases (see above).

To add one, record the case as usual, then edit `expected.json` (or `calls.json`) to the behaviour you believe is correct, and end the description with the suffix.

- `unpaywall/10.1159_000542154` and `unpaywall/10.1101_2023.05.17.23290105`: any `ncbi.` repository URL is parsed as a PubMed URL, so a PMC URL produces a wrong `PMID` (the PMC number, or `2023` from a file name).
- `europepmc/10.1126_science.adk9893`: the data availability statement is found twice, the second time cut short with trailing markup (`<xref rid=SD2 …`), so the duplicate check misses it.
- `crossref/10.12688_gatesopenres.15189.3`: `replaces` is reset for each replaced version Crossref lists, so only the last is kept.
- `crossref/10.12688_wellcomeopenres.18598.2`: re-keying the replaced version's supplements isn't awaited, so the old rows are deleted but the re-keyed rows are never saved.
- `test/sources/openalex-format.test.js`: `src.openalex.works._format` floors every concept score, so the fractions OpenAlex returns (0 to 1) all become 0, and the works stage stores every concept score as 0.
- `identify/10.3389_fphar.2024.1507551`: a refresh window (`refresh` as a number of milliseconds) is compared with the previous record's `updated` timestamp itself, not with `Date.now() - refresh`, so it never triggers a refresh.
- `previous/10.3389_fphar.2024.1507551`: the previous record's greeting name (`author_email_name`) is only meant to carry over when its email matches this run's, but the general copy of missing fields carries it over regardless.
