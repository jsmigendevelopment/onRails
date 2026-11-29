import { shell } from 'electron'

/** Opens the fixed documentation destination without accepting a renderer URL. */
export function openSecurityGuide() {
  return shell.openExternal('https://www.electronjs.org/docs/latest/tutorial/security')
}
