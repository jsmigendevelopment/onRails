import { runInNewContext } from 'node:vm'

import { describe, expect, it } from 'vitest'

import { THEME_SCRIPT, THEME_STORAGE_KEY, THEME_TOGGLE_ATTRIBUTE } from './theme'

// The worked local override from src/lib/theme.ts: an app changes its light and dark role colors,
// keyed off `data-theme` exactly like styles.css. It never picks the mode itself.
const APP_OVERRIDE_CSS = `
:root { --background: oklch(0.99 0.01 95); --muted-foreground: oklch(0.45 0.02 95); }
[data-theme='dark'] { --background: oklch(0.18 0.02 260); --muted-foreground: oklch(0.78 0.02 260); }
`

// The mistake this guards against: one unscoped palette, so dark visitors get light colors.
const UNSCOPED_OVERRIDE_CSS = `
:root { --background: oklch(0.99 0.01 95); --muted-foreground: oklch(0.45 0.02 95); }
`

type Mode = 'light' | 'dark'

/** The role values an element with this `data-theme` gets: `:root` first, then its mode's block. */
function rolesFor(css: string, dataTheme: string | null): Record<string, string> {
  const roles: Record<string, string> = {}
  for (const [, selector = '', body = ''] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const sel = selector.trim()
    if (sel !== ':root' && sel !== `[data-theme='${dataTheme}']`) continue
    for (const [, name = '', value = ''] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      roles[name] = value.trim()
    }
  }
  return roles
}

/** Runs the shipped inline script against a fake first paint: storage, system setting and <html>. */
function firstPaint({ saved, system }: { saved?: string | null; system: Mode }) {
  const store = new Map<string, string>()
  if (saved != null) store.set(THEME_STORAGE_KEY, saved)
  const attrs = new Map<string, string>()
  const media = { matches: system === 'dark', listeners: [] as (() => void)[] }
  const clicks: ((e: unknown) => void)[] = []
  const html = {
    style: { colorScheme: '' },
    setAttribute: (name: string, value: string) => attrs.set(name, value),
    getAttribute: (name: string) => attrs.get(name) ?? null,
  }
  const page: Record<string, unknown> = {
    document: { documentElement: html },
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    },
    matchMedia: () => ({
      get matches() {
        return media.matches
      },
      addEventListener: (_type: string, fn: () => void) => media.listeners.push(fn),
    }),
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      if (type === 'click') clicks.push(fn)
    },
  }
  page.window = page
  runInNewContext(THEME_SCRIPT, page)

  return {
    mode: () => html.getAttribute('data-theme'),
    colorScheme: () => html.style.colorScheme,
    saved: () => store.get(THEME_STORAGE_KEY) ?? null,
    roles: (css = APP_OVERRIDE_CSS) => rolesFor(css, html.getAttribute('data-theme')),
    setSystem(next: Mode) {
      media.matches = next === 'dark'
      for (const fn of media.listeners) fn()
    },
    clickToggle() {
      const target = { closest: (sel: string) => (sel === `[${THEME_TOGGLE_ATTRIBUTE}]` ? {} : null) }
      for (const fn of clicks) fn({ target })
    },
  }
}

const LIGHT = rolesFor(APP_OVERRIDE_CSS, 'light')
const DARK = rolesFor(APP_OVERRIDE_CSS, 'dark')

describe('AC-3244-2 (AC-3144-R8-2): a local theme override respects the saved choice', () => {
  it('fixture: the override gives each mode its own role colors', () => {
    for (const role of ['--background', '--muted-foreground']) {
      expect(LIGHT[role]).toMatch(/^oklch\(/)
      expect(DARK[role]).toMatch(/^oklch\(/)
      expect(DARK[role]).not.toBe(LIGHT[role])
    }
  })

  it.each([
    { saved: 'dark', system: 'light' },
    { saved: 'light', system: 'dark' },
  ] as const)('first paint uses the saved $saved mode over a $system system', ({ saved, system }) => {
    const page = firstPaint({ saved, system })
    expect(page.mode()).toBe(saved)
    expect(page.colorScheme()).toBe(saved)
    expect(page.roles()).toEqual(saved === 'dark' ? DARK : LIGHT)
    expect(page.saved()).toBe(saved)
  })

  it('a saved choice holds when the system setting changes', () => {
    const page = firstPaint({ saved: 'dark', system: 'dark' })
    page.setSystem('light')
    expect(page.mode()).toBe('dark')
    expect(page.roles()).toEqual(DARK)
    expect(page.saved()).toBe('dark')
  })

  it.each(['light', 'dark'] as const)('an unset preference follows a %s system', (system) => {
    const page = firstPaint({ system })
    expect(page.mode()).toBe(system)
    expect(page.roles()).toEqual(system === 'dark' ? DARK : LIGHT)
    expect(page.saved()).toBeNull()
  })

  it('an unset preference follows the system live and never writes a saved choice', () => {
    const page = firstPaint({ system: 'light' })
    page.setSystem('dark')
    expect(page.mode()).toBe('dark')
    expect(page.roles()).toEqual(DARK)
    page.setSystem('light')
    expect(page.roles()).toEqual(LIGHT)
    expect(page.saved()).toBeNull()
  })

  it('an invalid stored value counts as unset and is left as it is', () => {
    const page = firstPaint({ saved: 'sepia', system: 'dark' })
    expect(page.mode()).toBe('dark')
    expect(page.saved()).toBe('sepia')
  })

  it('the existing toggle saves the visitor choice, which then outranks the system', () => {
    const page = firstPaint({ system: 'light' })
    page.clickToggle()
    expect(page.mode()).toBe('dark')
    expect(page.saved()).toBe('dark')
    page.setSystem('light')
    expect(page.roles()).toEqual(DARK)
  })

  it('catches an unscoped override: a dark visitor would get the light palette', () => {
    const page = firstPaint({ saved: 'dark', system: 'dark' })
    expect(page.mode()).toBe('dark')
    expect(page.roles(UNSCOPED_OVERRIDE_CSS)).toEqual(LIGHT)
    expect(page.roles(UNSCOPED_OVERRIDE_CSS)).not.toEqual(DARK)
  })
})
