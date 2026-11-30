import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'

/** Read a bounded regular UTF-8 file without following a link at the file itself. */
export function readInstallText(path: string, limit: number): string | undefined {
  try {
    const before = lstatSync(path)
    if (!before.isFile() || before.size > limit) return undefined
    const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    try {
      const opened = fstatSync(fd)
      if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size > limit)
        return undefined
      // Read one extra byte to detect growth without letting a concurrent writer defeat the bound.
      const bytes = Buffer.allocUnsafe(opened.size + 1)
      let length = 0
      while (length < bytes.length) {
        const count = readSync(fd, bytes, length, bytes.length - length, null)
        if (count === 0) break
        length += count
      }
      if (length !== opened.size) return undefined
      // Preserve a BOM so a shim with extra bytes cannot match the captured template.
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length))
    } finally {
      closeSync(fd)
    }
  } catch {
    // Any read or decoding error leaves the file unverified.
    return undefined
  }
}
