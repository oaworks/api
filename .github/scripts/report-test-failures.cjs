const fs = require('node:fs')

const summaryMarker = '<!-- enricher-tests-summary -->'
const fileMarker = (path) => `<!-- enricher-tests:${path} -->`
const passingMarker = '<!-- enricher-tests-passing -->'
const outputLimit = 6000
const commentLimit = 65000

const commentTarget = (failure) =>
  failure.caseFile ?? (failure.caseFolder ? `${failure.caseFolder}/input.json` : undefined) ?? failure.testFile

const truncate = (text, limit) => (text.length > limit ? `${text.slice(0, limit)}\n… truncated: see the test run for the rest` : text)

const fence = (text, language = '') => {
  const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const ticks = '`'.repeat(Math.max(3, longestRun + 1))
  return `${ticks}${language}\n${text}\n${ticks}`
}

const failureOutput = (failure) =>
  failure.errors
    .map(({ message, diff }) => [fence(truncate(message, outputLimit)), diff && fence(truncate(diff, outputLimit), 'diff')].filter(Boolean).join('\n\n'))
    .join('\n\n')

const shortSha = (sha) => sha.slice(0, 7)
const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const fileCommentBody = (path, failures, { sha, runUrl }, withOutput) =>
  [
    fileMarker(path),
    `**Failing at \`${shortSha(sha)}\`**`,
    ...(withOutput ? [] : ['The output is too long for one comment: see the test run.']),
    ...failures.flatMap((failure) => [`**${failure.test}**`, ...(withOutput ? [failureOutput(failure)] : [])]),
    `[Test run](${runUrl})`,
  ].join('\n\n')

const summaryBody = (failures, { sha, runUrl, blobUrl }, withOutput) => {
  const details = failures.map((failure) => {
    const target = commentTarget(failure)
    const content = [target && `[\`${target}\`](${blobUrl(target)})`, withOutput && failureOutput(failure)].filter(Boolean)
    return `<details><summary>${escapeHtml(failure.test)}</summary>\n\n${content.join('\n\n')}\n\n</details>`
  })
  return [
    summaryMarker,
    `### Tests: ${failures.length} failing at \`${shortSha(sha)}\``,
    ...(withOutput ? [] : ['The output is too long for one comment: see the test run.']),
    ...details,
    `[Test run](${runUrl})`,
  ].join('\n\n')
}

const groupByTarget = (failures) => {
  const groups = new Map()
  for (const failure of failures) {
    const target = commentTarget(failure)
    if (target) groups.set(target, [...(groups.get(target) ?? []), failure])
  }
  return groups
}

// Decides every comment to create or update. existingFileComments maps a path to this workflow's latest review comment on it.
const planComments = ({ failures, changedFiles, existingFileComments, existingSummary, sha, runUrl, blobUrl }) => {
  const context = { sha, runUrl, blobUrl }
  const fileComments = []
  const failuresByTarget = groupByTarget(failures)
  for (const [path, pathFailures] of failuresByTarget) {
    const existing = existingFileComments.get(path)
    // A review comment can only be created on a file the pull request changes, but an existing one stays updatable.
    if (!existing && !changedFiles.includes(path)) continue
    const body = fileCommentBody(path, pathFailures, context, true)
    fileComments.push({ path, body: body.length > commentLimit ? fileCommentBody(path, pathFailures, context, false) : body, existingId: existing?.id })
  }
  for (const [path, comment] of existingFileComments) {
    if (failuresByTarget.has(path) || comment.body.includes(passingMarker)) continue
    fileComments.push({ path, body: `${fileMarker(path)}\n${passingMarker}\n\n**Passing again at \`${shortSha(sha)}\`.**\n\n[Test run](${runUrl})`, existingId: comment.id })
  }

  let summary
  if (failures.length) {
    const body = summaryBody(failures, context, true)
    summary = { body: body.length > commentLimit ? summaryBody(failures, context, false) : body, existingId: existingSummary?.id }
  } else if (existingSummary && !existingSummary.body.includes(passingMarker)) {
    summary = { body: `${summaryMarker}\n${passingMarker}\n\n### Tests: all passing at \`${shortSha(sha)}\`\n\n[Test run](${runUrl})`, existingId: existingSummary.id }
  }
  return { fileComments, summary }
}

const isOwnComment = (comment, marker) => comment.user?.login === 'github-actions[bot]' && comment.body?.includes(marker)

const run = async ({ github, context, core, failuresFile = process.env.TEST_FAILURES_FILE }) => {
  const pullRequest = context.payload.pull_request
  if (!pullRequest) return core.info('Not a pull request, so there is nothing to comment on.')
  if (!failuresFile || !fs.existsSync(failuresFile)) return core.warning('The tests wrote no failures file, so they did not finish. Not commenting on the pull request.')

  const failures = JSON.parse(fs.readFileSync(failuresFile, 'utf8'))
  const { owner, repo } = context.repo
  const sha = pullRequest.head.sha
  const pull = { owner, repo, pull_number: pullRequest.number }
  const repoUrl = `${context.serverUrl}/${owner}/${repo}`

  try {
    const [files, reviewComments, issueComments] = await Promise.all([
      github.paginate(github.rest.pulls.listFiles, { ...pull, per_page: 100 }),
      github.paginate(github.rest.pulls.listReviewComments, { ...pull, per_page: 100 }),
      github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: pullRequest.number, per_page: 100 }),
    ])
    const existingFileComments = new Map()
    for (const comment of reviewComments) {
      if (isOwnComment(comment, fileMarker(comment.path))) existingFileComments.set(comment.path, comment)
    }
    const plan = planComments({
      failures,
      changedFiles: files.filter((file) => file.status !== 'removed').map((file) => file.filename),
      existingFileComments,
      existingSummary: issueComments.filter((comment) => isOwnComment(comment, summaryMarker)).at(-1),
      sha,
      runUrl: `${repoUrl}/actions/runs/${context.runId}`,
      blobUrl: (path) => `${repoUrl}/blob/${sha}/${path}`,
    })

    if (plan.summary?.existingId) await github.rest.issues.updateComment({ owner, repo, comment_id: plan.summary.existingId, body: plan.summary.body })
    else if (plan.summary) await github.rest.issues.createComment({ owner, repo, issue_number: pullRequest.number, body: plan.summary.body })
    for (const { path, body, existingId } of plan.fileComments) {
      try {
        if (existingId) await github.rest.pulls.updateReviewComment({ owner, repo, comment_id: existingId, body })
        else await github.rest.pulls.createReviewComment({ ...pull, commit_id: sha, path, body, subject_type: 'file' })
      } catch (error) {
        if (![403, 404, 422].includes(error.status)) throw error
        core.warning(`Could not comment on ${path} (${error.status}: ${error.message}). Its failure is still in the summary comment.`)
      }
    }
  } catch (error) {
    if (error.status !== 403 && error.status !== 404) throw error
    core.warning(`Could not comment on the pull request (${error.status}: ${error.message}). This token may only read the repository, as on pull requests from forks. The failures are still in the test output and job summary.`)
  }
}

module.exports = { run }
