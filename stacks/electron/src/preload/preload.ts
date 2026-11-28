import { contextBridge, ipcRenderer } from 'electron'

import { commands } from '../shared/contract'
import type { DesktopApi } from '../shared/contract'
import { invoke } from '../shared/invoke'

const api: DesktopApi = {
  appInfo: () => invoke(ipcRenderer.invoke, commands.appInfo, {}),
  openLink: (destination) => invoke(ipcRenderer.invoke, commands.openLink, { destination }),
}

contextBridge.exposeInMainWorld('desktop', api)
