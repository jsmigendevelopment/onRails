import { join } from 'node:path'

import { BrowserWindow, session } from 'electron'

import { APP_URL, isRendererAsset } from './protocol'

/** Installs the policies once, on the session used by the app window. */
export function secureSession() {
  const desktopSession = session.defaultSession
  desktopSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false))
  desktopSession.setPermissionCheckHandler(() => false)
  desktopSession.setDevicePermissionHandler(() => false)
  desktopSession.on('will-download', (event) => event.preventDefault())
  desktopSession.webRequest.onBeforeRequest((request, reply) => {
    reply({ cancel: !isRendererAsset(request.url) })
  })
}

/** Creates the only window, with web privileges declared together and denied by default. */
export function createWindow() {
  const window = new BrowserWindow({
    width: 860,
    height: 570,
    minWidth: 360,
    minHeight: 440,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    },
  })

  const contents = window.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event) => event.preventDefault())
  contents.on('will-frame-navigate', (event) => event.preventDefault())
  contents.on('will-redirect', (event) => event.preventDefault())
  contents.on('will-attach-webview', (event) => event.preventDefault())
  return window
}

/** Only main initiates the first navigation, to the fixed local page. */
export function loadRenderer(window: BrowserWindow) {
  return window.loadURL(APP_URL)
}
