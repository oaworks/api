# Test seeds

Records that seed faked indexes in the enricher tests (`test/enrichers/`). Each file is a JSON array of records for one index. Nothing here is loaded into OpenSearch: a test passes a file's records to `fakeIndexes`, which answers key reads and searches from them.

Seeds are for reference data that several cases share. Records only one case needs go in that case's `input.json`, under `indexes`. Read-through mirrors of third parties (Crossref, OpenAlex, Unpaywall, Europe PMC) are not seeded: tests keep them empty, so the cassettes are the only source of upstream data.

| File | Faked function | What it holds | Where it came from | Used by |
|---|---|---|---|---|
| `src_pubmed.json` | `src.pubmed` | Four records from the PubMed mirror. The mirror is bulk-loaded and never calls PubMed, so there is no HTTP to record | Read from the public `/src/pubmed/<PMID>` route on `api.oa.works` | `pubmed`, `e2e` |

Changing a seed changes the results of every case that uses it, including the end-to-end cases in `test/enrichers/e2e/`. Don't copy records from `fixtures/` without replacing private values first: real organisation records, for example, hold encrypted sheet URLs and keys.
