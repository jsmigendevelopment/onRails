// Inert test fixture for issue 882 (round 3): nothing here is ever run.
const a = require
// c
(name)
const b = module.require
//c
(name)
const c = global.require
//c
(name)
const d = require
//
.apply(null, [name])
const e = require
//c
?.(name)
const f = require  
  // c
(name)
