# Electron starter

An installable, offline desktop starter for Windows and macOS. Its example window calls the main process through a small desktop API. Installation downloads the pinned packages and Electron binary; packaging may download more tools.

## First run

Use Node.js 22.18 or later and pnpm (the version in `packageManager`, from Corepack or `npm install -g pnpm`). Apply the pack from a kit release that includes it:

```sh
npx onrails add electron my-desktop-app
cd my-desktop-app
pnpm install --frozen-lockfile
pnpm start
```

From an unpublished kit checkout, copy `stacks/electron/`, dotfiles included, into an empty directory and run `pnpm install --frozen-lockfile` and `pnpm start` there. The **Desktop Starter** window shows the app version. **Refresh status** reruns the example IPC command. **Open Electron security guide** opens the fixed documentation link in your system browser.

## Commands

| Command                | What it runs                                                |
| ---------------------- | ----------------------------------------------------------- |
| `pnpm start`           | Build and open the desktop app.                             |
| `pnpm run check`       | Lint, typecheck, unit tests, and build, in that order.      |
| `pnpm run lint`        | Check process boundaries and the Electron security rules.   |
| `pnpm run typecheck`   | Type-check the TypeScript sources.                          |
| `pnpm test`            | Run the unit and security-guard tests.                      |
| `pnpm run build`       | Bundle the application into `dist/`.                        |
| `pnpm run test:e2e`    | Build and launch the app with Playwright’s Electron driver. |
| `pnpm run gate`        | Run `check` and Playwright locally before review.           |
| `pnpm run package:win` | Build Windows NSIS artifacts locally.                       |
| `pnpm run package:mac` | Build macOS DMG and ZIP artifacts locally.                  |

Run the gate from a clean checkout of the commit under review: in a desktop session on Windows and macOS, or on headless Linux with Xvfb and Electron’s system libraries installed, as `xvfb-run -a pnpm run gate`. Playwright launches the project’s own Electron binary, so no separate Playwright Chromium is needed. The local gate adds no GitHub Actions workflows and uses no signing credentials.

## Process boundaries

| Path            | Responsibility                                                                      |
| --------------- | ----------------------------------------------------------------------------------- |
| `src/main/`     | Creates the window, applies the security policy, registers IPC, and owns OS access. |
| `src/preload/`  | Exposes a small typed API via `contextBridge`.                                      |
| `src/renderer/` | Browser UI and local assets. It calls the bridge for desktop work.                  |
| `src/shared/`   | Zod request and response schemas and their inferred types.                          |
| `scripts/`      | Build, packaging and security guard commands.                                       |
| `e2e/`          | Playwright tests against the built desktop app.                                     |

The window loads `app://desktop/` with context isolation, the renderer sandbox and web security on, and Node integration off. The local protocol serves an allowlist of bundled assets under a Content Security Policy. The session denies downloads, webviews, new windows, navigation away from the page, and permission checks and requests. The external-link command takes a named destination and opens a fixed HTTPS URL from main.

Put each new OS capability behind a named bridge method, with request and result schemas next to the existing ones. Main checks the sending window, top frame and URL; main and preload both parse requests and results; the renderer sees only the named methods.

The lint guard flags insecure window preferences, experimental and Blink features, the remote module, sandbox-weakening switches (such as `no-sandbox` and `disable-web-security`), any `shell` use other than `shell.openExternal` with a fixed HTTPS literal, and imports across process boundaries. Keep remote scripts, styles, fonts and pages out of the renderer; narrowly scoped network work for a future integration belongs in main.

## Optional worker or engine

Start with ordinary async work in main. If CPU-heavy work slows the app, run it in a Node worker thread behind the same main-process API. For a native engine or work that needs its own failure handling, main owns a child process, which still runs with the app user’s privileges.

Ship one native binary per target OS and architecture in the packaged resources directory. Resolve it from `process.resourcesPath` when packaged and from a fixed build-output directory in development. Spawn the absolute path with `shell: false`, fixed arguments and a minimal environment. Talk over piped stdin and stdout, never a listening port: one versioned JSON message per line, bounded frame size, request IDs. The engine validates requests and main validates replies. Use stderr only for diagnostics and keep private payloads out of logs.

Give each request a deadline and settle pending work if the process exits or hangs. On quit, send the shutdown message, close stdin and terminate a child that misses its deadline; EOF shuts the engine down if main exits abruptly. Test malformed replies, timeout and exit locally. Package and sign the helper with the application when you distribute it.

## Packaging, signing and updates

Run `pnpm run package:win` on Windows (NSIS installer) or `pnpm run package:mac` on macOS (DMG and updater ZIP). Both write to `dist/installers/`, publish nothing, and by default are for local testing only. Before the first release, set `name`, `version` and `productName` in `package.json` and `appId` in `electron-builder.config.cjs`. Keep the application ID and signing identity stable across versions.

To sign, the owner puts release credentials in each release machine’s keychain or secret store and sets `ONRAILS_SIGN=1` before packaging.

- **Windows.** Supply the Authenticode identity: `ONRAILS_WINDOWS_CERT_SHA1` for a certificate in the Windows certificate store, `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` for a PFX or P12 file, or Electron Builder’s Azure provider for Azure Artifact Signing. Verify Authenticode and the publisher name, then install on a clean Windows machine.
- **macOS.** Use a Developer ID Application certificate from the keychain or `CSC_LINK` and `CSC_KEY_PASSWORD`. For notarization, set the owner’s `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`. Verify the signature, notarization ticket and Gatekeeper on a clean Mac.

For updates, rebuild the signed app with `ONRAILS_UPDATE_URL` set to a credential-free HTTPS directory, plus `ONRAILS_WINDOWS_PUBLISHER` (the signing certificate’s publisher name) on Windows. The packaged app checks the feed after startup, downloads updates and installs on quit (Electron Updater). Upload the update metadata (`latest.yml` or `latest-mac.yml`), installer or ZIP, and any blockmaps together. A static feed works with a private source repo, since artifact access is separate from the repository; Electron Builder also supports GitHub Releases with a project-specific publisher configuration. Test a signed upgrade from the previous version on each OS before publishing a channel.

Platform documentation. [Electron security](https://www.electronjs.org/docs/latest/tutorial/security) · [Windows signing](https://www.electron.build/docs/features/code-signing/code-signing-win) · [macOS signing](https://www.electron.build/docs/features/code-signing/code-signing-mac) · [Auto-update](https://www.electron.build/docs/features/auto-update) · [Playwright Electron](https://playwright.dev/docs/api/class-electron)

## Verification

- **`/idea`.** A tech-grill walkthrough for “I want an offline desktop app for organizing recipes on my Windows PC” offered and selected the Electron pack for slice 0. A full kickoff through an installed plugin is unverified.
- **Linux x64 with npm.** Before the pnpm switch, the bundled CLI listed and scaffolded `electron`; `npm ci --offline` and the local gate via Xvfb passed on Node.js 24.19.0 and npm 11.9.0 (lint, typecheck, seven unit and guard tests, build, and a sandboxed Playwright Electron launch and IPC test).
- **pnpm.** In a fresh app from the bundled CLI, `pnpm install --frozen-lockfile --ignore-scripts` and `pnpm run check` passed on pnpm 12.21.0, without downloading the Electron binary. The Playwright Electron launch, `pnpm run gate`, `package:win` and the hoisted packaging layout are unverified on pnpm.
- **Windows x64 cross-build.** Packaging on Linux produced the unpacked Windows executable and app archive, with the app files, updater and all six configured release fuse states confirmed. The full NSIS cross-build stopped at uninstaller generation when Wine failed to load `ntdll.dll`.
- **Dependencies.** On the earlier npm lockfile, `npm audit --omit=dev` found nothing; the full audit found six moderate findings from a `minimatch` denial-of-service advisory in Electron Builder’s dev dependencies.
- **Windows and macOS.** Native install and launch are unverified: run the local gate and try the packaged app on each OS. Signing, notarization and an installed update from an older build need the owner's credentials and are unverified.
