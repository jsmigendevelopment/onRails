import type { DesktopApi } from '../shared/contract'

declare global {
  interface Window {
    desktop: DesktopApi
  }
}

const status = document.querySelector('#status')
const linkStatus = document.querySelector('#link-status')
const refresh = document.querySelector('#refresh')
const docs = document.querySelector('#docs')

if (!status || !linkStatus || !refresh || !docs) throw new Error('Missing desktop starter controls')

async function updateStatus(target: Element) {
  target.textContent = 'Connecting to the desktop app…'
  const result = await window.desktop.appInfo()
  target.textContent = result.ok
    ? `${result.data.name} ${result.data.version} is ready.`
    : 'Could not read app status. Try Refresh status.'
}

refresh.addEventListener('click', () => void updateStatus(status))
docs.addEventListener('click', () => {
  void window.desktop.openLink('electron-security').then((result) => {
    linkStatus.textContent = result.ok ? '' : 'Could not open the guide. Try again.'
  })
})
void updateStatus(status)
