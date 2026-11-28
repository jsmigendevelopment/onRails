import { app, dialog } from 'electron'
import type { BrowserWindow } from 'electron'

import { registerIpc } from './ipc'
import { registerAppScheme, serveRenderer } from './protocol'
import { checkForUpdates } from './updates'
import { createWindow, loadRenderer, secureSession } from './window'

registerAppScheme()
app.enableSandbox()

let window: BrowserWindow | null = null

function startupFailed() {
  dialog.showErrorBox(
    'Desktop Starter',
    'The desktop window could not open. Rebuild the app and try again.',
  )
  app.quit()
}

async function openWindow() {
  const next = createWindow()
  window = next
  next.on('closed', () => {
    window = null
  })
  await loadRenderer(next)
}

void app
  .whenReady()
  .then(async () => {
    secureSession()
    serveRenderer()
    registerIpc(() => window)
    await openWindow()
    app.on('activate', () => {
      if (!window) void openWindow().catch(startupFailed)
    })
    await checkForUpdates()
  })
  .catch(startupFailed)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
