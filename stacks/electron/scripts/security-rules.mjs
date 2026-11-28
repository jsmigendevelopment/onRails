import { posix } from 'node:path'
import ts from 'typescript'

const preferences = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
}
const windowFile = 'main/window.ts'
const shellFile = 'main/external.ts'
const electronOnly = {
  BrowserWindow: windowFile,
  shell: shellFile,
  ipcMain: 'main/ipc.ts',
  ipcRenderer: 'preload/preload.ts',
  contextBridge: 'preload/preload.ts',
}
const processImports = {
  renderer: ['renderer', 'shared'],
  preload: ['preload', 'shared'],
  shared: ['shared'],
  main: ['main', 'shared'],
}

function staticName(node) {
  if (node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node))) return node.text
  if (node && ts.isComputedPropertyName(node) && ts.isStringLiteralLike(node.expression)) {
    return node.expression.text
  }
  return undefined
}

function objectValue(object, property) {
  if (!object || !ts.isObjectLiteralExpression(object)) return undefined
  const entries = object.properties.filter((entry) => staticName(entry.name) === property)
  return entries.length === 1 && ts.isPropertyAssignment(entries[0]) ? entries[0].initializer : undefined
}

function propertyAccess(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    return node.argumentExpression.text
  }
  return undefined
}

function safeExternalCall(node) {
  if (!ts.isCallExpression(node) || node.arguments.length !== 1) return false
  const [address] = node.arguments
  if (!ts.isStringLiteralLike(address) || !URL.canParse(address.text)) return false
  const url = new URL(address.text)
  return url.protocol === 'https:' && !url.username && !url.password
}

function importAllowed(file, specifier) {
  if (/^(?:@electron\/remote|electron\/remote)(?:\/|$)/.test(specifier)) return false
  const area = file.split('/')[0]
  if (specifier.startsWith('.')) {
    const relative = posix.normalize(posix.join(posix.dirname(file), specifier))
    return processImports[area]?.includes(relative.split('/')[0])
  }
  if (area === 'main') return true
  return (area === 'preload' && specifier === 'electron') || (area === 'shared' && specifier === 'zod')
}

function inspectImport(node, file, report) {
  const specifier = staticName(node.moduleSpecifier)
  if (specifier === undefined) return
  if (!importAllowed(file, specifier)) report('disallowed process import: ' + specifier)
  if (specifier !== 'electron') return
  if (ts.isExportDeclaration(node)) {
    if (!node.isTypeOnly) report('Electron APIs must stay in their importing file')
    return
  }
  const clause = node.importClause
  if (!clause || clause.isTypeOnly) return
  if (clause.name || !clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) {
    report('use named Electron imports')
    return
  }
  for (const binding of clause.namedBindings.elements) {
    if (binding.isTypeOnly) continue
    const name = (binding.propertyName ?? binding.name).text
    if (['remote', 'BrowserView', 'WebContentsView'].includes(name))
      report('disabled Electron API: ' + name)
    if (
      Object.hasOwn(electronOnly, name) &&
      (electronOnly[name] !== file || name !== binding.name.text)
    ) {
      report(`${name} belongs in ${electronOnly[name]} and cannot be aliased`)
    }
  }
}

/** Checks the starter's process and security boundaries using syntax trees. */
export function securityViolations(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const problems = []
  function visit(node) {
    const report = (message) => {
      const { line } = tree.getLineAndCharacterOfPosition(node.getStart(tree))
      problems.push(`${file}:${line + 1}: ${message}`)
    }

    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) inspectImport(node, file, report)
    if (ts.isImportEqualsDeclaration(node)) report('use static, explicit imports')
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      report('use static, explicit imports')
    }
    if (
      ts.isIdentifier(node) &&
      file.startsWith('renderer/') &&
      ['process', 'require', 'Buffer', '__dirname', 'module', 'exports'].includes(node.text)
    ) {
      report('Node globals are unavailable in the renderer')
    }

    const name =
      propertyAccess(node) ??
      staticName(ts.isBindingElement(node) ? (node.propertyName ?? node.name) : node.name)
    if (name === 'enableRemoteModule' || name === 'remote') {
      report('the Electron remote module is forbidden')
    }
    if (
      name === 'APP_URL' &&
      ts.isVariableDeclaration(node) &&
      (file !== 'main/protocol.ts' ||
        !node.initializer ||
        !ts.isStringLiteral(node.initializer) ||
        node.initializer.text !== 'app://desktop/')
    ) {
      report('APP_URL must identify the bundled renderer')
    }
    if (
      Object.hasOwn(preferences, name) &&
      !ts.isPropertyAccessExpression(node) &&
      !ts.isElementAccessExpression(node)
    ) {
      const safeLiteral = preferences[name] ? ts.SyntaxKind.TrueKeyword : ts.SyntaxKind.FalseKeyword
      if (
        file !== windowFile ||
        !ts.isPropertyAssignment(node) ||
        node.initializer.kind !== safeLiteral
      ) {
        report(`${name} must be ${preferences[name]} in the window factory`)
      }
    }
    if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'BrowserWindow'
    ) {
      const options = node.arguments?.[0]
      const prefs = objectValue(options, 'webPreferences')
      if (
        file !== windowFile ||
        !options ||
        !ts.isObjectLiteralExpression(options) ||
        options.properties.some((entry) => !ts.isPropertyAssignment(entry) || !staticName(entry.name)) ||
        Object.keys(preferences).some((key) => !objectValue(prefs, key)) ||
        prefs.properties.some((entry) => !ts.isPropertyAssignment(entry) || !staticName(entry.name))
      ) {
        report('BrowserWindow requires the complete literal webPreferences in the window factory')
      }
    }
    if (
      name === 'openExternal' &&
      (file !== shellFile ||
        !safeExternalCall(node.parent) ||
        !ts.isPropertyAccessExpression(node) ||
        !ts.isIdentifier(node.expression) ||
        node.expression.text !== 'shell')
    ) {
      report('openExternal is restricted to fixed HTTPS URLs in the external link handler')
    }
    if (
      name === 'loadFile' ||
      (name === 'loadURL' &&
        (file !== windowFile ||
          !ts.isCallExpression(node.parent) ||
          node.parent.arguments[0]?.getText(tree) !== 'APP_URL'))
    ) {
      report('only the window factory may load the local APP_URL')
    }

    ts.forEachChild(node, visit)
  }
  visit(tree)
  return problems
}
