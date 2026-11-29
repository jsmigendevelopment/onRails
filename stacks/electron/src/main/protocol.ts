import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { app, protocol } from 'electron'

const scheme = 'app'
export const APP_URL = 'app://desktop/'

const assets = new Map([
  [APP_URL, { file: 'index.html', type: 'text/html; charset=utf-8' }],
  [`${APP_URL}renderer.js`, { file: 'renderer.js', type: 'text/javascript; charset=utf-8' }],
  [`${APP_URL}style.css`, { file: 'style.css', type: 'text/css; charset=utf-8' }],
])
const policy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ')

/** Lets the local UI use a secure origin without granting CSP exceptions. */
export function registerAppScheme() {
  protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true } }])
}

/** Serves only the three known bundled assets, with a CSP header on the document. */
export function serveRenderer() {
  protocol.handle(scheme, async (request) => {
    const asset = assets.get(request.url)
    if (request.method !== 'GET' || !asset) return new Response(null, { status: 404 })

    const bytes = await readFile(join(app.getAppPath(), 'dist', 'renderer', asset.file))
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': asset.type,
        'Content-Security-Policy': policy,
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}

/** The renderer may load only known URLs from its local asset map. */
export function isRendererAsset(url: string) {
  return assets.has(url)
}
