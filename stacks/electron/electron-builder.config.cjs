const sign = process.env.ONRAILS_SIGN === '1'
const feed = process.env.ONRAILS_UPDATE_URL
const publisherName = process.env.ONRAILS_WINDOWS_PUBLISHER?.trim()
const certificateSha1 = process.env.ONRAILS_WINDOWS_CERT_SHA1?.trim()

if (feed) {
  const url = new URL(feed)
  if (!sign || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Updates require ONRAILS_SIGN=1 and a credential-free HTTPS feed URL.')
  }
}

module.exports = {
  appId: 'org.onrails.desktopstarter',
  directories: { output: 'dist/installers' },
  files: ['dist/main.cjs', 'dist/preload.cjs', 'dist/renderer/**/*', 'package.json'],
  asar: true,
  npmRebuild: false,
  forceCodeSigning: sign,
  beforePack({ electronPlatformName }) {
    if (sign && process.platform !== electronPlatformName)
      throw new Error('Sign on the target platform.')
    if (feed && electronPlatformName === 'win32' && !publisherName) {
      throw new Error('Set ONRAILS_WINDOWS_PUBLISHER to the signing certificate publisher for updates.')
    }
    if (
      sign &&
      electronPlatformName === 'darwin' &&
      !['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID'].every((name) => process.env[name])
    ) {
      throw new Error(
        'Provide APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID for notarization.',
      )
    }
  },
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: false,
    resetAdHocDarwinSignature: process.platform === 'darwin' && !sign,
  },
  win: {
    target: 'nsis',
    signExecutable: sign,
    verifyUpdateCodeSignature: true,
    signtoolOptions: { publisherName, certificateSha1 },
  },
  mac: {
    target: ['dmg', 'zip'],
    hardenedRuntime: true,
    ...(sign ? { notarize: true } : { identity: null, notarize: false }),
  },
  publish: feed ? { provider: 'generic', url: feed } : null,
}
