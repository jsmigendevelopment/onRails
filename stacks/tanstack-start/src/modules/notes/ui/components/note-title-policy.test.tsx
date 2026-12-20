import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { NOTE_TITLE_MAX_LENGTH } from '@/modules/notes/policy'
import { createNoteInput, renameNoteBody, renameNoteInput } from '@/modules/notes/schemas'

import { NoteCreateForm } from './note-create-form'

// One policy edit moves the title limit everywhere (AC-3631-1). 37 is far from the contract's 200,
// so a hard-coded attribute, schema bound or message shows up as a failure here.
vi.mock('@/modules/notes/policy', () => ({ NOTE_TITLE_MAX_LENGTH: 37 }))
// The network edge and the browser-only widget: the form's markup is what this test reads.
vi.mock('@/modules/notes/hooks/use-notes', () => ({ useCreateNote: () => ({ mutateAsync: vi.fn() }) }))
vi.mock('@/hooks/use-turnstile', () => ({
  useTurnstile: () => ({ enabled: false, prepare: vi.fn(), token: vi.fn() }),
}))

const id = '00000000-0000-4000-8000-000000000001'

describe('the Notes title limit has one owner', () => {
  it('runs against the substituted limit', () => {
    expect(NOTE_TITLE_MAX_LENGTH).toBe(37)
  })

  it('gives the rendered create input the policy’s maximum length', () => {
    const html = renderToString(<NoteCreateForm />)
    expect(html).toMatch(/maxLength="37"/)
    expect(html).not.toMatch(/maxLength="200"/)
  })

  it('accepts a title at the limit and rejects one over it, on create and rename', () => {
    const at = 'x'.repeat(37)
    const over = 'x'.repeat(38)
    expect(createNoteInput.safeParse({ title: at }).success).toBe(true)
    expect(renameNoteBody.safeParse({ title: at }).success).toBe(true)
    expect(renameNoteInput.safeParse({ id, title: at }).success).toBe(true)
    for (const result of [
      createNoteInput.safeParse({ title: over }),
      renameNoteBody.safeParse({ title: over }),
      renameNoteInput.safeParse({ id, title: over }),
    ]) {
      expect(result.success).toBe(false)
      expect(result.error?.issues[0]?.message).toBe('Keep the title under 37 characters.')
    }
  })
})
