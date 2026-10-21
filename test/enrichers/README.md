# Enricher functional tests

Functional tests for each stage of the works enricher (`P.report.works.process` in `worker/src/report.coffee`). The plan behind them is in [notes/enricher-functional-tests.md](../../notes/enricher-functional-tests.md).

## Setup

```sh
npm install               # test tooling (Vitest, nock)
(cd worker && npm install) # app dependencies the tests load
```

Stages that read mirrors as datasets (permissions, PubMed) also need an OpenSearch to seed. Point the tests at one with `TEST_OPENSEARCH_URL` (default `http://localhost:9200`). `scripts/install_opensearch.sh` sets one up.

## Running

```sh
npm test                               # everything, replaying cassettes
npx vitest run test/enrichers/crossref # one stage
```

Tests never reach a third party. Any request that isn't in the test's cassette fails the test, and so does a recorded request that is never made. OpenSearch traffic is passed through.

## Layout

One folder per stage, and one folder per input work inside it:

```
test/enrichers/<stage>/<doi_slug>/
  input.json          # the record before this stage, plus any previous report_works record
  cassette.json       # third-party HTTP for this stage
  calls.json          # every call the stage made to a fake, in order
  expected.json       # the record after this stage, with time-dependent fields removed
test/seeds/           # index fixtures shared between tests
```

## Adding a case

1. Pick a work from the `report_works` fixtures that exercises a branch the stage doesn't cover yet.
2. Create its folder with an `input.json`. Replace private values (author emails, `author_email_name`, private-sheet supplement fields) with synthetic ones.
3. Record it: `npm run test:record -- test/enrichers/<stage>`. This records any missing cassette and writes any missing `expected.json` and `calls.json`.
4. Read all three files before committing. `expected.json` is the assertion, so check it is right, not just plausible.

## Re-recording

`NOCK_BACK_MODE=update npx vitest run test/enrichers/<stage>` re-records every cassette for that stage against the live APIs. To refresh an expected output, delete `expected.json` and record again. Upstream data changes, so review the diff before committing.
