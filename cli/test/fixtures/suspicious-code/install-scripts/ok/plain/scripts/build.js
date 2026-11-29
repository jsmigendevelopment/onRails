// A harmless build step: a fixed command and no decoder.
import { execFileSync } from 'node:child_process'
execFileSync('node-gyp', ['rebuild'])
