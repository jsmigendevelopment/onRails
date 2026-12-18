import type { Route } from '@playwright/test'

import { expect, test } from './gate'
import { hydrated, navigate } from './helpers'

test('AC-2324-2: deleting one __word__ leaves the other rows usable', async ({ page }) => {
  const pending = new Map<string, Route>()
  const rows = ['First', 'Second', 'Third'].map((title) => ({
    id: `id-${title}`,
    title,
    createdAt: 1,
    updatedAt: 1,
  }))
  const ok = (data: unknown) => ({ result: { ok: true, data } })
  await page.route('**/_serverFn/**', async (route) => {
    // Hold both deletes so the same mounted section has two mutations in flight.
    if (route.request().method() !== 'POST') return route.fulfill({ json: ok(rows) })
    const body = route.request().postData()
    const row = rows.find(({ id }) => body?.includes(id))
    if (!row) throw new Error('Unexpected delete request')
    pending.set(row.id, route)
  })
  await page.goto('/')
  await hydrated(page)
  await navigate(page, '/__mod__')
  const remove = (title: string) => page.getByRole('button', { name: `Delete ${title}` })
  await remove('First').click()
  await expect(remove('First')).toBeDisabled()
  await expect(remove('Third')).toBeEnabled()
  await remove('Third').click()
  await expect(remove('Third')).toBeDisabled()
  await expect(remove('First')).toBeDisabled()
  await expect(remove('Second')).toBeEnabled()
  await expect.poll(() => [...pending.keys()].sort()).toEqual(['id-First', 'id-Third'])
  await Promise.all([...pending].map(([id, route]) => route.fulfill({ json: ok({ id }) })))
  await expect(remove('First')).toBeEnabled()
  await expect(remove('Third')).toBeEnabled()
})
