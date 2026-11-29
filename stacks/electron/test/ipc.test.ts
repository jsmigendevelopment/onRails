import assert from 'node:assert/strict'
import { test } from 'node:test'

import { handle } from '../src/main/handler.ts'
import { commands, invalidRequest, unavailable } from '../src/shared/contract.ts'
import { invoke } from '../src/shared/invoke.ts'

const validInfo = { name: 'Desktop Starter', version: '0.1.0' }

test('AC-787-3: the main handler refuses the wrong sender and malformed input without invoking its action', async () => {
  const forbidden = () => assert.fail('privileged action ran')
  assert.deepEqual(await handle(commands.appInfo, false, {}, forbidden), invalidRequest)
  assert.deepEqual(await handle(commands.appInfo, true, { extra: true }, forbidden), invalidRequest)
  assert.deepEqual(
    await handle(commands.openLink, true, { destination: 'another-destination' }, forbidden),
    invalidRequest,
  )
})

test('AC-787-3: the main handler checks its response and sends a stable failure when the action throws', async () => {
  assert.deepEqual(await handle(commands.appInfo, true, {}, () => validInfo), {
    ok: true,
    data: validInfo,
  })
  assert.deepEqual(
    await handle(commands.appInfo, true, {}, () => ({ ...validInfo, version: '' })),
    unavailable,
  )
  assert.deepEqual(
    await handle(commands.appInfo, true, {}, () => {
      throw new Error('internal')
    }),
    unavailable,
  )
})

test('AC-787-3: the preload checks its input and both result shapes before returning to the renderer', async () => {
  assert.deepEqual(
    await invoke(() => assert.fail('transport ran'), commands.appInfo, null),
    invalidRequest,
  )
  assert.deepEqual(await invoke(async () => ({ ok: true, data: {} }), commands.appInfo, {}), unavailable)
  assert.deepEqual(
    await invoke(async () => ({ ok: false, error: 'internal' }), commands.appInfo, {}),
    unavailable,
  )
  assert.deepEqual(await invoke(async () => invalidRequest, commands.appInfo, {}), invalidRequest)
  assert.deepEqual(
    await invoke(
      async (channel, input) => {
        assert.equal(channel, 'desktop:app-info')
        assert.deepEqual(input, {})
        return { ok: true, data: validInfo }
      },
      commands.appInfo,
      {},
    ),
    { ok: true, data: validInfo },
  )
})
