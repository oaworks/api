import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { run } from '../../.github/scripts/report-test-failures.cjs'

const sha = 'abcdef1234567890'
const botComment = (id, body, extra = {}) => ({ id, user: { login: 'github-actions[bot]' }, body, ...extra })

let dir
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'report-test-failures-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

// Runs the script against a fake pull request. `reject(call, args)` returns an HTTP status to fail that call with.
const report = async ({ failures, changedFiles = [], reviewComments = [], issueComments = [], reject = () => {} }) => {
  const failuresFile = path.join(dir, 'failures.json')
  fs.writeFileSync(failuresFile, JSON.stringify(failures))
  const calls = []
  const call = (name, result = {}) => async (args) => {
    const status = reject(name, args)
    if (status) throw Object.assign(new Error(`status ${status}`), { status })
    calls.push({ name, ...args })
    return result
  }
  const github = {
    paginate: (method, args) => method(args),
    rest: {
      pulls: {
        listFiles: call('listFiles', changedFiles.map((filename) => ({ filename, status: 'modified' }))),
        listReviewComments: call('listReviewComments', reviewComments),
        createReviewComment: call('createReviewComment'),
        updateReviewComment: call('updateReviewComment'),
      },
      issues: {
        listComments: call('listComments', issueComments),
        createComment: call('createComment'),
        updateComment: call('updateComment'),
      },
    },
  }
  const warnings = []
  const core = { info() {}, warning: (message) => warnings.push(message) }
  const context = {
    payload: { pull_request: { number: 7, head: { sha } } },
    repo: { owner: 'oaworks', repo: 'api' },
    serverUrl: 'https://github.com',
    runId: 99,
  }
  await run({ github, context, core, failuresFile })
  const written = (...names) => calls.filter((c) => names.includes(c.name))
  return { warnings, fileComments: written('createReviewComment', 'updateReviewComment'), summaries: written('createComment', 'updateComment') }
}

const failure = (testFile, test = 'does a thing', message = 'expected 1 to be 2') => ({ test, testFile, errors: [{ message }] })

it('comments on a changed test file that fails, and summarises in the conversation', async () => {
  const { fileComments, summaries } = await report({
    failures: [failure('test/a.test.js')],
    changedFiles: ['test/a.test.js'],
  })
  expect(fileComments).toEqual([expect.objectContaining({ name: 'createReviewComment', path: 'test/a.test.js', body: expect.stringContaining('expected 1 to be 2') })])
  expect(summaries).toEqual([expect.objectContaining({ name: 'createComment', body: expect.stringContaining('1 failing') })])
})

it('drops the output from a file comment that is too long for GitHub, keeping the test names', async () => {
  const bigFailures = Array.from({ length: 20 }, (_, i) => failure('test/a.test.js', `test ${i}`, 'x'.repeat(5000)))
  const { fileComments } = await report({ failures: bigFailures, changedFiles: ['test/a.test.js'] })
  const [{ body }] = fileComments
  expect(body.length).toBeLessThan(65536)
  expect(body).toContain('too long')
  expect(body).toContain('**test 19**')
  expect(body).not.toContain('xxxxx')
})

it('keeps updating its comment on a file that still fails after the pull request stops changing it', async () => {
  const { fileComments } = await report({
    failures: [failure('test/a.test.js', 'does a thing', 'now failing differently')],
    changedFiles: [],
    reviewComments: [botComment(5, '<!-- enricher-tests:test/a.test.js -->\n\nold failure', { path: 'test/a.test.js' })],
  })
  expect(fileComments).toEqual([expect.objectContaining({ name: 'updateReviewComment', comment_id: 5, body: expect.stringContaining('now failing differently') })])
})

it('does not create a comment on a failing file the pull request does not change', async () => {
  const { fileComments, summaries } = await report({ failures: [failure('test/a.test.js')], changedFiles: ['README.md'] })
  expect(fileComments).toEqual([])
  expect(summaries).toHaveLength(1)
})

it('carries on with the other files when one file comment is rejected', async () => {
  const { fileComments, warnings } = await report({
    failures: [failure('test/a.test.js'), failure('test/b.test.js')],
    changedFiles: ['test/a.test.js', 'test/b.test.js'],
    reject: (name, { path }) => name === 'createReviewComment' && path === 'test/a.test.js' && 404,
  })
  expect(fileComments).toEqual([expect.objectContaining({ path: 'test/b.test.js' })])
  expect(warnings).toEqual([expect.stringMatching(/test\/a\.test\.js.*404/)])
})

it('warns that the token may be read-only when it cannot read or write the summary', async () => {
  const { warnings, fileComments } = await report({
    failures: [failure('test/a.test.js')],
    changedFiles: ['test/a.test.js'],
    reject: (name) => name === 'createComment' && 403,
  })
  expect(fileComments).toEqual([])
  expect(warnings).toEqual([expect.stringContaining('only read the repository')])
})
