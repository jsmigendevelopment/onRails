import { spawnSync } from 'node:child_process'
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Runs a pack check in Node with a fake external input and captures its exit status and output. */
export function runCheckFixture(command: URL, preload: string, cwd?: string, args: string[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'pack-check-'))
  try {
    const fixture = join(dir, 'preload.mjs')
    writeFileSync(fixture, preload)
    const log = join(dir, 'output')
    const fd = openSync(log, 'w')
    try {
      const result = spawnSync(
        process.execPath,
        ['--import', pathToFileURL(fixture).href, fileURLToPath(command), ...args],
        { cwd, stdio: ['ignore', fd, fd], timeout: 10_000 },
      )
      if (result.error) throw result.error
      return { status: result.status, output: readFileSync(log, 'utf8') }
    } finally {
      closeSync(fd)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
