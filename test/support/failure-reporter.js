import fs from 'node:fs'
import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'

const plainText = (value) => stripVTControlCharacters(String(value))

const describeError = (error) => ({
  message: plainText(error.message ?? error),
  diff: error.diff ? plainText(error.diff) : undefined,
})

// Writes every failure, with the case files it is about, to TEST_FAILURES_FILE for the PR comment step in CI.
export default class FailureReporter {
  onInit(vitest) {
    this.root = vitest.config.root
  }

  onTestRunEnd(testModules, unhandledErrors, reason) {
    const output = process.env.TEST_FAILURES_FILE
    if (!output) return
    const failures = []
    for (const testModule of testModules) {
      const testFile = path.relative(this.root, testModule.moduleId)
      for (const error of testModule.errors()) failures.push({ test: testFile, testFile, errors: [describeError(error)] })
      for (const suite of testModule.children.allSuites()) {
        for (const error of suite.errors()) failures.push({ test: suite.fullName, testFile, errors: [describeError(error)] })
      }
      for (const testCase of testModule.children.allTests('failed')) {
        const { caseFile, caseFolder } = testCase.meta()
        failures.push({ test: testCase.fullName, testFile, caseFile, caseFolder, errors: testCase.result().errors.map(describeError) })
      }
    }
    for (const error of unhandledErrors) failures.push({ test: 'Unhandled error', errors: [describeError(error)] })
    // A run can end red with nothing above to show (it was interrupted, say), and an empty list reads as "all passing".
    if (reason !== 'passed' && !failures.length) {
      failures.push({ test: 'Test run', errors: [{ message: `The test run ended ${reason} without a failing test: see the test run.` }] })
    }
    fs.mkdirSync(path.dirname(output), { recursive: true })
    fs.writeFileSync(output, `${JSON.stringify(failures, null, 2)}\n`)
  }
}
