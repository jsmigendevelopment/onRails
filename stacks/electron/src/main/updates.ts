import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { app } from 'electron'
import { autoUpdater } from 'electron-updater'

/** Only owner-configured, signed Windows and macOS packages contain a feed. */
export async function checkForUpdates() {
  if (!app.isPackaged || !['win32', 'darwin'].includes(process.platform)) return
  if (!existsSync(join(process.resourcesPath, 'app-update.yml'))) return

  autoUpdater.logger = null
  try {
    await autoUpdater.checkForUpdatesAndNotify()
  } catch {
    process.emitWarning('The desktop update check failed.')
  }
}
