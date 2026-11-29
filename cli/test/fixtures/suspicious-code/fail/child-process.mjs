require('child_process').exec(cmd)
require('node:child_process').exec(atob('bHM='))
import * as c from 'node:child_process'
c.exec(cmd)
import { exec as go } from 'node:child_process'
go(cmd)
const child = require('child_process')
child.exec(cmd)
const { execSync: sh } = require('node:child_process')
sh(cmd)
;(await import('node:child_process')).exec(cmd)
import('node:child_process').then((m) => m.exec(cmd))
