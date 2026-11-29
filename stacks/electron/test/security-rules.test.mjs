import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { test } from 'node:test'

import { securityViolations } from '../scripts/security-rules.mjs'

test('AC-787-4: the guard fails insecure changes to every BrowserWindow setting', async () => {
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

test('AC-787-4: the guard fails prohibited imports, privileged navigation and unsafe external opens', () => {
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

async function packSources() {
  const sources = []
  for (const entry of await readdir('src', { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.[cm]?[jt]sx?$/.test(entry.name)) continue
    const path = `${entry.parentPath}/${entry.name}`.replaceAll('\\', '/')
    sources.push([path.slice(path.indexOf('src/') + 4), await readFile(path, 'utf8')])
  }
  return sources
}

test('AC-787-4: the guard stays quiet on every file of the pack', async () => {
  const sources = await packSources()
  assert.ok(sources.length >= 10)
  for (const [file, source] of sources) assert.deepEqual(securityViolations(file, source), [], file)
})

test('AC-787-4: the guard flags command-line switches that weaken the sandbox', () => {
  for (const source of [
    "app.commandLine.appendSwitch('no-sandbox')",
    "app.commandLine.appendSwitch('--no-sandbox')",
    "app.commandLine.appendSwitch('disable-web-security')",
    "app.commandLine.appendSwitch('disable-site-isolation-trials')",
    "app.commandLine.appendSwitch('ignore-certificate-errors')",
    "app.commandLine.appendSwitch('enable-blink-features', 'Anything')",
    "app.commandLine['appendSwitch']('no-sandbox')",
    "app.commandLine.appendArgument('--disable-web-security')",
    "const flag = 'no-sandbox'; app.commandLine.appendSwitch(flag)",
    'app.commandLine.appendSwitch(name)',
    'app.commandLine[method]("lang", "en")',
  ]) {
    assert.match(securityViolations('main/main.ts', source).join('\n'), /command-line switch/, source)
  }
  for (const source of [
    "app.commandLine.appendSwitch('lang', 'en-US')",
    "const gpu = app.commandLine.hasSwitch('disable-gpu')",
  ]) {
    assert.deepEqual(securityViolations('main/main.ts', source), [], source)
  }
})

test('AC-787-4: the guard allows shell only as openExternal with a fixed HTTPS literal', () => {
  const external = 'main/external.ts'
  const fixed = "shell.openExternal('https://www.electronjs.org/docs/latest/tutorial/security')"
  assert.deepEqual(securityViolations(external, `import { shell } from 'electron'\n${fixed}`), [])
  for (const [file, source] of [
    [external, "shell.openPath('/tmp/document')"],
    [external, "shell.showItemInFolder('/tmp/document')"],
    [external, "shell['openPath']('/tmp/document')"],
    [external, "shell[method]('https://example.invalid/')"],
    [external, "shell?.openExternal('https://example.invalid/')"],
    [external, "const open = shell.openExternal; open('https://example.invalid/')"],
    [external, "const alias = shell; alias.openExternal('https://example.invalid/')"],
    [external, "shell.openExternal('https://example.invalid/', { activate: true })"],
    ['main/main.ts', fixed],
    ['main/main.ts', "electron.shell.openPath('/tmp/document')"],
    ['preload/preload.ts', "shell.openPath('/tmp/document')"],
  ]) {
    assert.match(securityViolations(file, source).join('\n'), /shell may appear only/, source)
  }
})

test('AC-787-4: the guard flags experimental and Blink features', () => {
  const file = 'main/window.ts'
  for (const source of [
    'const prefs = { experimentalFeatures: true }',
    "const prefs = { 'experimentalFeatures': true }",
    "const prefs = { enableBlinkFeatures: 'Anything' }",
    "prefs['enableBlinkFeatures'] = 'Anything'",
    'const { enableBlinkFeatures } = prefs',
  ]) {
    assert.match(securityViolations(file, source).join('\n'), /must not be enabled/, source)
  }
  assert.doesNotMatch(
    securityViolations(file, 'const prefs = { sandbox: true }').join('\n'),
    /must not be enabled/,
  )
})
