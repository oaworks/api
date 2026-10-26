# Works enrichment pipeline

`P.report.works.process` (in [src/report.coffee](src/report.coffee)) builds the enriched record of one scholarly work, which is stored in `report_works`. It takes one identifier, a DOI, a PMCID or an OpenAlex ID, and runs a fixed series of stages. Each stage is a function on `P.report.works.process`, and each has functional tests under [../test/enrichers/](../test/enrichers/).

## The pipeline

Every input goes through the same stages in the same order. A stage that lacks what it needs does nothing (see [What each stage does](#what-each-stage-does)).

```mermaid
stateDiagram-v2
    direction TB
    state "Read inputs and normalise refresh" as inputs
    state "_identify" as identify
    identify : Find the work and its previous record
    state "_crossref" as crossref
    crossref : Map the Crossref record and handle replaced versions
    state "_openalex" as openalex
    openalex : Map the OpenAlex record
    state "Fill in a missing DOI and PMCID from identification" as fallbacks
    state "_unpaywall" as unpaywall
    unpaywall : Map open access status and locations
    state "_supplements" as supplements
    supplements : Gather the organisations' supplement data
    state "_previous" as previous
    previous : Carry over values from the previous record
    state "_authorEmail" as authorEmail
    authorEmail : Choose a greeting name and encrypt the email
    state "_pubmed" as pubmed
    pubmed : Fill in PubMed identifiers, types and dates
    state "_permissions" as permissions
    permissions : Work out archiving rights and journal OA type
    state "_europepmc" as europepmc
    europepmc : Add the full-text licence and data availability
    state "_derived" as derived
    derived : Derive the OA and data availability flags
    state "_supplementOverrides" as overrides
    overrides : Apply the organisations' corrections
    state "Set _id and timestamps" as stamp
    state finish <<choice>>
    state "Save to report_works" as save
    state "Add to the processed batch" as batch

    [*] --> inputs : DOI, PMCID or OpenAlex ID
    inputs --> identify
    identify --> crossref
    crossref --> openalex
    openalex --> fallbacks
    fallbacks --> unpaywall
    unpaywall --> supplements
    supplements --> previous
    previous --> authorEmail
    authorEmail --> pubmed
    pubmed --> permissions
    permissions --> europepmc
    europepmc --> derived
    derived --> overrides
    overrides --> stamp
    stamp --> finish
    finish --> save : requested directly for this work
    finish --> batch : taken from the queue
    finish --> [*] : otherwise, only returned
    save --> [*]
    batch --> [*]
```

When it finishes, `process` logs which sources knew the work. If any stage throws, `process` logs the error and returns nothing. A work taken from the queue is put back on it, up to four attempts in all. If Crossref gave no answer on the last attempt, the work is dropped from the queue and its record stays as it was.

## Identifying the work

`_identify` is the only stage whose flow depends on the kind of input. It uses the same five steps for every input, in a different order, and a PMCID first searches the OpenAlex mirror. A step drawn dashed isn't used for that kind of input.

### From a DOI

```mermaid
stateDiagram-v2
    direction TB
    state "Look up in Europe PMC" as epmc
    state "Look up in OpenAlex" as openalex
    state "Look up in Crossref" as crossref
    state "Load the previous record" as previous
    state "Apply the refresh rules" as rules
    classDef unused fill:none,color:#999,stroke:#999,stroke-dasharray:5 5
    class epmc unused

    [*] --> crossref : DOI
    crossref --> previous : by DOI
    previous --> rules
    rules --> openalex : by DOI
    openalex --> [*]
```

### From a PMCID

```mermaid
stateDiagram-v2
    direction TB
    state "Search the OpenAlex mirror" as mirror
    state "Look up in Europe PMC" as epmc
    state "Look up in OpenAlex" as openalex
    state "Look up in Crossref" as crossref
    state "Load the previous record" as previous
    state "Apply the refresh rules" as rules
    state inMirror <<choice>>
    state hasDoi <<choice>>
    state needsOpenAlex <<choice>>

    [*] --> mirror : PMCID
    mirror --> inMirror
    inMirror --> previous : found, with a DOI
    inMirror --> rules : found, without a DOI
    inMirror --> epmc : not found
    previous --> crossref : found in the mirror, by DOI
    epmc --> hasDoi
    hasDoi --> crossref : Europe PMC gives a DOI
    hasDoi --> rules : not found, or no DOI
    crossref --> previous : from Europe PMC, by DOI
    previous --> rules : from Europe PMC
    crossref --> rules : found in the mirror
    rules --> needsOpenAlex
    needsOpenAlex --> openalex : not in the mirror, DOI known, look up by DOI
    needsOpenAlex --> [*] : otherwise
    openalex --> [*]
```

### From an OpenAlex ID

```mermaid
stateDiagram-v2
    direction TB
    state "Look up in Europe PMC" as epmc
    state "Look up in OpenAlex" as openalex
    state "Look up in Crossref" as crossref
    state "Load the previous record" as previous
    state "Apply the refresh rules" as rules
    state hasDoi <<choice>>
    classDef unused fill:none,color:#999,stroke:#999,stroke-dasharray:5 5
    class epmc unused

    [*] --> openalex : OpenAlex ID
    openalex --> hasDoi
    hasDoi --> previous : OpenAlex gives a DOI
    hasDoi --> rules : not found, or no DOI
    previous --> crossref : by DOI
    crossref --> rules
    rules --> [*]
```

The steps:

- **Look up** in a source: read its mirror index first, and call its API when the mirror has no fresh enough copy (see `src.*` in [src/sources/](src/sources/)). Crossref must answer: if it doesn't, the work fails.
- **Search the OpenAlex mirror**: from a PMCID only, search the `src_openalex_works` mirror for the PMCID's landing page. The OpenAlex API is never called for a PMCID.
- **Load the previous record**: read the record an earlier run of this pipeline saved for the work in `report_works`. It is found by DOI only (records are keyed by the DOI, lower-cased with `/` as `_`), so works without a DOI, which are saved under their OpenAlex ID or PMCID, never have one. From an OpenAlex ID, or a PMCID found in the mirror, finding one forces a full refresh.
- **Apply the refresh rules**: unless a full refresh is already forced, copy the previous record's PMCID, publication types and data availability onto the new record, and force a full refresh if there was no previous record.

## What each stage does

| Stage | What it does | Does nothing when | Calls | Reads or changes |
|---|---|---|---|---|
| `_identify` | Finds the work and its previous record, and decides `refresh` (above) | | Crossref, OpenAlex, Europe PMC | their mirrors, `report_works` |
| `_crossref` | Maps the Crossref record; deletes replaced versions and moves their supplements to this DOI | the work isn't in Crossref | | `report_works`, `report_orgs_supplements` |
| `_openalex` | Maps the OpenAlex record: authors, concepts, licences, identifiers | the work isn't in OpenAlex | | |
| `_unpaywall` | Maps the Unpaywall record: OA status and locations; passes the record on to `_permissions` | there is no DOI | Unpaywall | `src_oadoi` |
| `_supplements` | Reads the organisations' supplements: orgs, email, data availability; counts the authors | there is no DOI, OpenAlex ID or PMCID | | `report_orgs_supplements` |
| `_previous` | Copies values the new record lacks from the previous record | there is no previous record | | |
| `_authorEmail` | Works out the greeting name for the contact email, then encrypts the email | there is no email | | |
| `_pubmed` | Fills in PMCID, PMID, publication types and dates | none of them is missing, or the work isn't in the mirror | | `src_pubmed` |
| `_permissions` | Sets `can_archive`, `version` and the journal's OA type | there is no DOI, or the journal OA type is already set | | through the permissions service |
| `_europepmc` | Sets full-text availability, the Europe PMC licence, data availability statements and the submitted date; asks Europe PMC afresh only when everything was asked for | there is no DOI or PMCID, or the work isn't in Europe PMC | Europe PMC, NCBI | `src_epmc`, `src_epmc_notinepmc`, full text on disk |
| `_derived` | Sets `is_oa`, `has_repository_copy` and the data availability flags | | | |
| `_supplementOverrides` | Lets supplement values override the record's | there are no supplements | | |
