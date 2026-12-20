import AxeBuilder from '@axe-core/playwright'
import { type Page } from '@playwright/test'

import { expect, test } from './gate'
import { hydrated, navigate, ROUTES } from './helpers'

// WCAG 2.2 AA. `wcag22aa` is what turns on axe's target-size rule.
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']

async function expectNoViolations(page: Page, include?: string) {
  const builder = new AxeBuilder({ page }).withTags(TAGS)
  if (include) builder.include(include)
  const { violations } = await builder.analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])
}

/**
 * Serves the notes server functions from the test: an empty list, and a create that `answer`s.
 * A plain JSON body reaches the caller as `body.result`, or is thrown as `body.error` (that is
 * how Start's client reads a response it did not serialize; the request guards answer this way).
 */
async function fakeNotesServer(page: Page, answer: unknown, status = 200) {
  await page.route('**/_serverFn/**', (route) =>
    route.fulfill({
      status: route.request().method() === 'GET' ? 200 : status,
      json:
        route.request().method() === 'GET'
          ? { result: { ok: true, data: { items: [], nextCursor: null } } }
          : answer,
    }),
  )
}

/**
 * The text-on-surface role pairs the app ships (issue 3244, from AC-3144-R8-3). Ordinary text needs
 * 4.5 to 1. `muted-foreground` on `muted` is left out: the app only draws an icon there (3 to 1).
 */
const TEXT_PAIRS = [
  ['foreground', 'background'],
  ['muted-foreground', 'background'],
  ['muted-foreground', 'card'],
  ['muted-foreground', 'popover'],
  ['card-foreground', 'card'],
  ['popover-foreground', 'popover'],
] as const
const TEXT_MIN = 4.5

type Rgb = [number, number, number]

/** WCAG 2.2 contrast ratio of two opaque sRGB colors, 0 to 255 per channel. */
function contrast(a: Rgb, b: Rgb) {
  const lum = (c: Rgb) => {
    const [r, g, bl] = c.map((v) => {
      const s = v / 255
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

/**
 * Draws a sample of each pair on the page in its current mode: a surface filled with the role's
 * background and a paragraph in the role's text color. It resolves what the browser actually
 * paints, not the token name: each color is computed, then every background from the page down to
 * the sample is composited on a canvas (so a translucent surface counts what shows through), and
 * the text color is composited on top. Returns one line per pair below the minimum.
 */
async function textContrastFailures(page: Page) {
  const mode = await page.locator('html').getAttribute('data-theme')
  const samples = await page.evaluate((pairs) => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const paint = (color: string) => {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
    }
    const pixel = () => Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3))
    return pairs.map(([fg, bg]) => {
      const surface = document.createElement('div')
      surface.style.background = `var(--${bg})`
      const text = document.createElement('p')
      text.style.color = `var(--${fg})`
      text.textContent = 'Contrast sample'
      surface.appendChild(text)
      document.body.appendChild(surface)
      const layers: string[] = []
      for (let el: Element | null = text; el; el = el.parentElement)
        layers.unshift(getComputedStyle(el).backgroundColor)
      ctx.clearRect(0, 0, 1, 1)
      paint('#fff') // the browser's own canvas under the page
      for (const layer of layers) paint(layer)
      const background = pixel()
      paint(getComputedStyle(text).color)
      const foreground = pixel()
      surface.remove()
      return { fg, bg, foreground, background }
    })
  }, TEXT_PAIRS)
  return samples.flatMap(({ fg, bg, foreground, background }) => {
    const ratio = contrast(foreground as Rgb, background as Rgb)
    // Rounded down, so 4.495 never reads as a passing 4.50.
    const shown = (Math.floor(ratio * 100) / 100).toFixed(2)
    return ratio < TEXT_MIN ? [`${fg} on ${bg} in ${mode}: ${shown} to 1`] : []
  })
}

/** An app's local override of role colors for one mode, injected into this page only. */
async function overrideRoles(page: Page, mode: string, roles: Record<string, string>) {
  const body = Object.entries(roles)
    .map(([role, value]) => `--${role}: ${value};`)
    .join(' ')
  await page.addStyleTag({ content: `html[data-theme='${mode}'] { ${body} }` })
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`${theme} theme`, () => {
    test.use({ colorScheme: theme })

    // AC-3244-3 (from AC-3144-R8-3): resolved text and background colors, per mode.
    test.describe('resolved text contrast', () => {
      const other = theme === 'light' ? 'dark' : 'light'
      // Grays that fail on this mode's shipped surface, and ones that pass.
      const lowMuted = theme === 'light' ? 'oklch(0.7 0 0)' : 'oklch(0.45 0 0)'
      const goodMuted = theme === 'light' ? 'oklch(0.45 0 0)' : 'oklch(0.8 0 0)'

      test.beforeEach(async ({ page }) => {
        await page.goto('/')
        await hydrated(page)
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      })

      test('the shipped role pairs meet 4.5 to 1', async ({ page }) => {
        expect(await textContrastFailures(page)).toEqual([])
      })

      test('a low muted text override is named with its pair, ratio and mode', async ({ page }) => {
        await overrideRoles(page, theme, { 'muted-foreground': lowMuted })
        const failures = await textContrastFailures(page)
        expect(failures).toHaveLength(3)
        for (const surface of ['background', 'card', 'popover'])
          expect(failures).toContainEqual(
            expect.stringMatching(
              new RegExp(`^muted-foreground on ${surface} in ${theme}: [0-4]\\.\\d\\d to 1$`),
            ),
          )
      })

      test('a surface override is caught though the text token is unchanged', async ({ page }) => {
        // Only the background moves: a check by token name alone would still pass this.
        await overrideRoles(page, theme, { popover: 'oklch(0.6 0 0)' })
        const failures = await textContrastFailures(page)
        expect(failures).toContainEqual(
          expect.stringMatching(new RegExp(`^muted-foreground on popover in ${theme}: [0-4]\\.\\d\\d to 1$`)),
        )
        expect(failures.every((f) => f.includes(' on popover in '))).toBe(true)
      })

      test('a conforming muted text override is accepted', async ({ page }) => {
        await overrideRoles(page, theme, { 'muted-foreground': goodMuted })
        expect(await textContrastFailures(page)).toEqual([])
      })

      test("an override for the other mode leaves this one's pairs alone", async ({ page }) => {
        await overrideRoles(page, other, {
          'muted-foreground': theme === 'light' ? 'oklch(0.3 0 0)' : 'oklch(0.75 0 0)',
        })
        expect(await textContrastFailures(page)).toEqual([])
      })
    })

    for (const path of ROUTES) {
      test(`${path} has no axe violations`, async ({ page }) => {
        await page.goto(path)
        await hydrated(page)
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
        await expectNoViolations(page)
      })
    }

    test('the note form in its error states has no axe violations', async ({ page }) => {
      await fakeNotesServer(page, {
        result: {
          ok: false,
          error: {
            code: 'validation',
            message: 'Some fields need attention.',
            fields: { title: ['Taken.'] },
          },
        },
      })
      await page.goto('/')
      await hydrated(page)
      await navigate(page, '/notes')
      const title = page.getByLabel('New note title')
      await expect(title).toBeVisible()

      // Client-side error: empty submit. The field is marked, described and focused.
      await page.getByRole('button', { name: 'Add' }).click()
      await expect(title).toBeFocused()
      await expect(title).toHaveAttribute('aria-invalid', 'true')
      await expect(title).toHaveAccessibleDescription('Give the note a title.')
      await expectNoViolations(page, 'main')

      // Server-side field error: same pattern, the server's message.
      await title.fill('Groceries')
      await page.getByRole('button', { name: 'Add' }).click()
      await expect(title).toHaveAccessibleDescription('Taken.')
      await expect(title).toBeFocused()
      await expectNoViolations(page, 'main')
    })

    test('a form-level failure is announced in the alert region', async ({ page }) => {
      // The rate limiter's own answer, before any server function runs.
      await fakeNotesServer(
        page,
        { ok: false, error: { code: 'rate_limited', message: 'Too many requests.' } },
        429,
      )
      await page.goto('/')
      await hydrated(page)
      await navigate(page, '/notes')
      const alert = page.getByRole('alert')
      await expect(alert).toBeAttached() // present before it has anything to say
      await page.getByLabel('New note title').fill('Groceries')
      await page.getByRole('button', { name: 'Add' }).click()
      await expect(alert).toHaveText('Too many requests.')
      await expectNoViolations(page, 'main')
    })

    test('hover and focus states keep their contrast', async ({ page }) => {
      await page.goto('/')
      await hydrated(page)
      for (const target of await page
        .locator('main a:visible, main button:visible, header a:visible')
        .all()) {
        await target.hover()
        await target.focus()
        const { violations } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze()
        expect(violations.map((v) => v.id)).toEqual([])
      }
    })
  })
}

test('the skip link is the first stop and moves focus to the content', async ({ page, isMobile }) => {
  test.skip(isMobile, 'keyboard path')
  await page.goto('/')
  await hydrated(page)
  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: 'Skip to content' })
  await expect(skip).toBeFocused()
  await expect(skip).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('#main')).toBeFocused()
})

test('focus is a visible outline, so it survives forced colors', async ({ page, isMobile }) => {
  test.skip(isMobile, 'keyboard path')
  await page.goto('/')
  await hydrated(page)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  const style = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)
  expect(style).toBe('solid')
})

test('a client-side navigation moves focus to the new page heading', async ({ page }) => {
  await fakeNotesServer(page, { result: { ok: true, data: {} } })
  await page.goto('/notes')
  await hydrated(page)
  await navigate(page, '/')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
})

test('reduced motion: nothing animates', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await hydrated(page)
  const running = await page.evaluate(
    () => document.getAnimations().filter((a) => a.playState === 'running').length,
  )
  expect(running).toBe(0)
})

test('reflows at 320 by 256 (400% zoom) with no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 })
  for (const path of ROUTES) {
    await page.goto(path)
    await hydrated(page)
    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    )
    expect(fits, path).toBe(true)
  }
})
