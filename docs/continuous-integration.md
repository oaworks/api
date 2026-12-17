# Continuous integration

`.github/workflows/tests.yml` runs the whole suite on every pull request, on Node 24.22.1, the version production runs.

When a test fails, the workflow comments on the pull request:

- **A comment on the test file itself**, when the pull request changes it (or already has one from an earlier run), with the test's message and the expected/received diff.
- **A summary comment** in the pull request conversation lists every failure, linking to its file at the pull request's latest commit, with its output. It's needed because GitHub only allows comments on files a pull request changes.
- **Later runs update these comments** rather than adding new ones, and mark them passing once fixed. Nothing is posted while every test passes.
- **Where the token can't comment** (for example, on pull requests from forks), the workflow prints a warning instead. The failures are still in the test output, the annotations and the job summary.

The comment step is `.github/scripts/report-test-failures.cjs`. The failures it reads come from `test/support/failure-reporter.js`.

## Updating the actions

The workflow's actions are pinned to commit SHAs, with the version in a comment. To update them, run [actions-up](https://github.com/azat-io/actions-up), which needs Node 22 or later:

```sh
npx -p node@24 -p actions-up@2.0.0 -- actions-up --min-age 14
```

`--min-age 14` holds back any action release less than two weeks old.
