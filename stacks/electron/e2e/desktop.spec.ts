import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { _electron as electron, expect, test } from '@playwright/test'

test('AC-787-3 AC-787-4: opens the bundled window and uses the typed bridge', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'onrails-electron-'))
  try {
    const app = await electron.launch({
      args: ['.', `--user-data-dir=${profile}`],
      chromiumSandbox: true,
    })
    try {
      const page = await app.firstWindow()
      await expect(page.getByRole('heading', { name: 'Desktop Starter' })).toBeVisible()
      await expect(page.getByText(/Desktop Starter \d+\.\d+\.\d+ is ready\./)).toBeVisible()
      await page.getByRole('button', { name: 'Refresh status' }).click()
      await expect(page.getByText(/is ready\./)).toBeVisible()
      expect(
        await page.evaluate(() => ({
          process: 'process' in window,
          require: 'require' in window,
          bridge: Object.keys(window.desktop).sort(),
        })),
      ).toEqual({ process: false, require: false, bridge: ['appInfo', 'openLink'] })
      expect(await app.evaluate(({ app }) => app.commandLine.hasSwitch('no-sandbox'))).toBe(false)
      expect(
        await app.evaluate(({ BrowserWindow }) => {
          const contents = BrowserWindow.getAllWindows()[0].webContents as Electron.WebContents & {
            getLastWebPreferences(): Electron.WebPreferences
          }
          const { webSecurity, contextIsolation, sandbox, nodeIntegration } =
            contents.getLastWebPreferences()
          return { webSecurity, contextIsolation, sandbox, nodeIntegration }
        }),
      ).toEqual({ webSecurity: true, contextIsolation: true, sandbox: true, nodeIntegration: false })

      const response = await page.reload()
      expect(response?.headers()['content-security-policy']).toContain("default-src 'none'")
      expect(await page.evaluate(() => window.open('app://desktop/') === null)).toBe(true)
      let remoteRequests = 0
      await page.route('https://example.invalid/**', async (route) => {
        remoteRequests++
        await route.fulfill({
          status: 200,
          body: 'remote response',
          headers: { 'access-control-allow-origin': '*' },
        })
      })
      expect(
        await page.evaluate(async () => ({
          geolocation: (await navigator.permissions.query({ name: 'geolocation' })).state,
          notification: await Notification.requestPermission(),
          remoteRequest: await fetch('https://example.invalid/').then(
            () => 'allowed',
            () => 'blocked',
          ),
        })),
      ).toEqual({ geolocation: 'denied', notification: 'denied', remoteRequest: 'blocked' })
      const navigation = await app.evaluateHandle(({ BrowserWindow }) => {
        const state = { attempted: false, prevented: false }
        BrowserWindow.getAllWindows()[0].webContents.once('will-frame-navigate', (event) => {
          state.attempted = true
          state.prevented = event.defaultPrevented
        })
        return state
      })
      await page.evaluate(() => {
        location.href = 'https://example.invalid/'
      })
      await expect.poll(() => navigation.jsonValue()).toEqual({ attempted: true, prevented: true })
      expect(
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getURL()),
      ).toBe('app://desktop/')
      expect(app.windows()).toHaveLength(1)
      expect(remoteRequests).toBe(0)
    } finally {
      await app.close()
    }
  } finally {
    await rm(profile, { recursive: true, force: true })
  }
})
