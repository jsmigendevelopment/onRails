import { app, ipcMain } from 'electron'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'

import { commands } from '../shared/contract'
import { openSecurityGuide } from './external'
import { handle } from './handler'
import { APP_URL } from './protocol'

/** Binds the two named commands to the current app window's top frame. */
export function registerIpc(currentWindow: () => BrowserWindow | null) {
  function trusted(event: IpcMainInvokeEvent) {
    const contents = currentWindow()?.webContents
    const frame = event.senderFrame
    return (
      contents != null &&
      contents === event.sender &&
      frame === contents.mainFrame &&
      frame.url === APP_URL
    )
  }

  ipcMain.handle(commands.appInfo.channel, (event, payload: unknown) =>
    handle(commands.appInfo, trusted(event), payload, () => ({
      name: app.getName(),
      version: app.getVersion(),
    })),
  )
  ipcMain.handle(commands.openLink.channel, (event, payload: unknown) =>
    handle(commands.openLink, trusted(event), payload, async () => {
      await openSecurityGuide()
      return {}
    }),
  )
}
