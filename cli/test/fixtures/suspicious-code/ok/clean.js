// Inert test fixture for issue 838: ordinary code passes.
import { execFileSync } from 'node:child_process'
const m = /a(b)/.exec('ab')
execFileSync('git', ['status'])
execFileSync('sh', ['-c', 'command -v node'])
execFileSync('sh', ['-c', 'cd "$1" && ls', 'sh', dir])
const encoded = Buffer.from('hello').toString('base64')
setTimeout(() => {}, 5)
const integrity = 'sha512-a4IohWZNQ+gxhn1BR0KBVVQAJfPJyxJO2edQ+Ppcbwrym/I+7W2w3Oz1bDfmdxnxwgWC8zcZVkkFQXTFm6THKh=='
const ansi = '\x1b[0m\x00\x00\x00\x00'
const short = 'ZbbdINEjIRbY0t+k6XBYwFeuuwgacEoztP7FMNrXD++B3vXz/Tv+mBlUscIay7le559KMK+zxknrLaF71nYuwHlwElq2/bUu7H580k08bf1WVn26dJyJsU/yRyBM+67DWVcpnO/9SGyq/EZvhMu16JacY4NmrMDO9mJflZLr1MK+p5bZCPIgtFlb1e6z5IhI355eueqr5qoXCo9H+svP0dj+TVHIhu78op+SITxrgUf9XVp5RHmNMFYbvVmh9He'
