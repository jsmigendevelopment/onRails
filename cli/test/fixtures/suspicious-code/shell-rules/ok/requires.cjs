// Inert test fixture for issue 882: `require()` in prose, and calls that name one plain file.
const a = require('node:fs')
const b = require("./local.js")
const c = require(`node:path`)
const d = require.resolve(name)
const e = createRequire(import.meta.url)
const f = loader.require(name)
const g = needrequire(name)
export const load = (file) => e.resolve(file)
const o = (0, fn)(name)
const p = require.cache[name]
const q = require.main
const r = window.require ? 1 : 0
const s = module.require('node:fs')
const t = require.call(null, 'node:fs')
