import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

function releaseConfig({ sign = '', feed = '', publisher = '' } = {}) {
  return spawnSync(
    process.execPath,
    ['-p', 'JSON.stringify(require("./electron-builder.config.cjs"))'],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        ONRAILS_SIGN: sign,
        ONRAILS_UPDATE_URL: feed,
        ONRAILS_WINDOWS_PUBLISHER: publisher,
      },
    },
  )
}

test('AC-787-5: local packaging defaults to a hardened app with signing and updates disabled', () => {
  const { status, stdout } = releaseConfig()
  assert.equal(status, 0)
  const config = JSON.parse(stdout)
  assert.equal(config.asar, true)
  assert.equal(config.electronFuses.enableNodeCliInspectArguments, false)
  assert.equal(config.electronFuses.onlyLoadAppFromAsar, true)
  assert.equal(config.forceCodeSigning, false)
  assert.equal(config.win.signExecutable, false)
  assert.equal(config.mac.identity, null)
  assert.equal(config.publish, null)
})

test('AC-787-5: the updater feed requires signing and a credential-free HTTPS URL', () => {
  for (const options of [
    { feed: 'https://updates.example.invalid/' },
    { sign: '1', feed: 'http://updates.example.invalid/' },
    { sign: '1', feed: 'https://secret@updates.example.invalid/' },
  ]) {
    const result = releaseConfig(options)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Updates require ONRAILS_SIGN=1/)
  }

  const feed = 'https://updates.example.invalid/'
  const { status, stdout } = releaseConfig({ sign: '1', feed, publisher: 'Desktop Publisher' })
  assert.equal(status, 0)
  const config = JSON.parse(stdout)
  assert.equal(config.forceCodeSigning, true)
  assert.equal(config.win.verifyUpdateCodeSignature, true)
  assert.equal(config.win.signtoolOptions.publisherName, 'Desktop Publisher')
  assert.deepEqual(config.publish, { provider: 'generic', url: feed })
})
