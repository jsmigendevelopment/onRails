import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'

import { securityViolations } from './security-rules.mjs'

const problems = []
for (const entry of await readdir('src', { recursive: true, withFileTypes: true })) {
  if (entry.isFile() && /\.[cm]?[jt]sx?$/.test(entry.name)) {
    const source = join(entry.parentPath, entry.name)
    const path = relative('src', source).split('\\').join('/')
    problems.push(...securityViolations(path, await readFile(source, 'utf8')))
  }
}
if (problems.length) {
  process.stderr.write(problems.join('\n') + '\n')
  process.exitCode = 1
}
