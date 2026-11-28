import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

import { securityViolations } from '../scripts/security-rules.mjs'

test('the guard fails insecure changes to every BrowserWindow setting', async () => {
  const file = 'main/window.ts'
  const original = await readFile('src/' + file, 'utf8')
  assert.deepEqual(securityViolations(file, original), [])
  for (const [property, value] of [
    ['contextIsolation', false],
    ['sandbox', false],
    ['nodeIntegration', true],
    ['nodeIntegrationInWorker', true],
    ['nodeIntegrationInSubFrames', true],
    ['webSecurity', false],
    ['allowRunningInsecureContent', true],
    ['webviewTag', true],
  ]) {
    const changed = original.replace(
      new RegExp(`\\b${property}: (true|false)`),
      `'${property}': ${value}`,
    )
    assert.match(securityViolations(file, changed).join('\n'), new RegExp(property))
  }
  assert.match(
    securityViolations(file, original.replace('sandbox: true,', '')).join('\n'),
    /webPreferences/,
  )
})

test('the guard fails prohibited imports, privileged navigation and unsafe external opens', () => {
  for (const [file, source, message] of [
    [
      'main/main.ts',
      "import { getCurrentWindow } from '@electron/remote/main'",
      'disallowed process import',
    ],
    ['main/main.ts', "import { remote as bridge } from 'electron'", 'disabled Electron API'],
    ['main/main.ts', "export { shell } from 'electron'", 'stay in their importing file'],
    ['main/main.ts', "import { BrowserWindow as Win } from 'electron'", 'BrowserWindow belongs'],
    ['renderer/renderer.ts', "import { ipcRenderer } from 'electron'", 'disallowed process import'],
    ['renderer/renderer.ts', "import './nested/../../main/main'", 'disallowed process import'],
    ['renderer/renderer.ts', "import fs from 'node:fs'", 'disallowed process import'],
    ['renderer/renderer.ts', 'const x = process.env', 'Node globals'],
    ['renderer/renderer.ts', "const x = import('electron')", 'static, explicit imports'],
    ['main/main.ts', "shell['openExternal']('https://example.invalid/')", 'openExternal is restricted'],
    ['main/external.ts', 'shell.openExternal(userValue)', 'openExternal is restricted'],
    ['main/external.ts', 'const { openExternal: open } = shell', 'openExternal is restricted'],
    ['main/external.ts', "shell.openExternal('file:///tmp/document')", 'openExternal is restricted'],
    ['main/window.ts', "window.loadURL('https://example.invalid/')", 'local APP_URL'],
  ]) {
    assert.match(securityViolations(file, source).join('\n'), new RegExp(message))
  }
})
