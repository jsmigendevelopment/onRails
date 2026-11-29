// Inert test fixture for issue 882: nothing here is ever run.
const a = require(name)
const b = require('./plugins/' + name)
const c = require(`./plugins/${name}`)
const d = require(path.join(dir, 'x'))
const e = module.require(name)
const f = require ( getName() )
const g = require('./a' + '.js')
const h = require(name)
