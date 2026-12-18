import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { TestRunner } from 'vitest'

const root = fileURLToPath(new URL('../..', import.meta.url))

// Notes on the running test which case files a failure is about, so failure-reporter.js can point CI at them.
const mark = (key, file) => {
  const test = TestRunner.getCurrentTest()
  if (test) test.meta[key] = path.relative(root, file)
}

export const markCaseFolder = (folder) => mark('caseFolder', folder)

export const attributeFailureTo = (file, check) => {
  try {
    return check()
  } catch (error) {
    mark('caseFile', file)
    throw error
  }
}
