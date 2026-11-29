# Electron starter

An installable desktop starter for Windows and macOS. The example window uses a small desktop API to call the main process. The app runs offline. Installation downloads the pinned packages and Electron binary. Packaging may download additional tools.

## First run

Use Node.js 22.18 or later and pnpm (the version in `packageManager`; Corepack or `npm install -g pnpm` provides it). Apply the pack from a kit release that includes it, then enter the new project directory.

```sh
npx onrails add electron my-desktop-app
cd my-desktop-app
pnpm install --frozen-lockfile
pnpm start
```

For an unpublished kit checkout, copy the contents of `stacks/electron/`, including dotfiles, into an empty project directory and run `pnpm install --frozen-lockfile` and `pnpm start` there. The **Desktop Starter** window shows the app version. Select **Refresh status** to run the example IPC command again. **Open Electron security guide** opens the fixed documentation link in your system browser.

## Commands

| Command                          | What it runs                                                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `pnpm start`                     | Build and open the desktop app.                                                                                     |
| `pnpm run check`                 | Lint, typecheck, the two scans, unit tests, and build, in that order.                                               |
| `pnpm run check:suspicious`      | Fail on code that builds or runs code at run time, a decoder beside something that runs it, or a long encoded blob. |
| `pnpm run check:install-scripts` | Read every installed package's install scripts as text, never run them, and fail on the same things.                |
| `pnpm run lint`                  | Check process boundaries and the Electron security rules.                                                           |
| `pnpm run typecheck`             | Type-check the TypeScript sources.                                                                                  |
| `pnpm test`                      | Run the unit and security-guard tests.                                                                              |
| `pnpm run build`                 | Bundle the application into `dist/`.                                                                                |
| `pnpm run test:e2e`              | Build and launch the app with Playwright’s Electron driver.                                                         |
| `pnpm run gate`                  | Run `check` and Playwright locally before review.                                                                   |
| `pnpm run package:win`           | Build Windows NSIS artifacts locally.                                                                               |
| `pnpm run package:mac`           | Build macOS DMG and ZIP artifacts locally.                                                                          |

The two scans are copies of the TanStack Start pack's (`scripts/check-suspicious.ts`, `scripts/check-install-scripts.ts`, `scripts/suspicious/`): the kit's sync writes them, so do not edit them here. A real use of dynamic code gets an allow comment that links the security review; a dependency's install script is cleared by name and version with `--allow` in the `check:install-scripts` script.

Run the gate from a clean checkout of the commit under review. In a Linux session without a display, install Xvfb and Electron’s system libraries and use `xvfb-run -a pnpm run gate`. On Windows and macOS, run it in a desktop session. Playwright launches the Electron binary from the project dependencies. A separate Playwright Chromium installation is unnecessary. The local gate adds no GitHub Actions workflows and uses no signing credentials.

## Process boundaries

| Path            | Responsibility                                                                      |
| --------------- | ----------------------------------------------------------------------------------- |
| `src/main/`     | Creates the window, applies the security policy, registers IPC, and owns OS access. |
| `src/preload/`  | Exposes a small typed API via `contextBridge`.                                      |
| `src/renderer/` | Browser UI and local assets. It calls the bridge for desktop work.                  |
| `src/shared/`   | Zod request and response schemas and their inferred types.                          |
| `scripts/`      | Build, packaging and security guard commands.                                       |
| `e2e/`          | Playwright tests against the built desktop app.                                     |

The window uses `app://desktop/` with context isolation, the renderer sandbox and web security enabled. Node integration is disabled. The local protocol serves an allowlist of bundled assets with a Content Security Policy. The session denies downloads, webviews, new windows, navigation away from the page, and permission checks and requests. The external-link command accepts a named destination and opens a fixed HTTPS URL from main. Keep each new OS capability behind a named bridge method and add its request and result schemas alongside the existing ones. Main checks the sending window, top frame and URL. Main and preload parse request and result values on both sides of the bridge. The renderer sees only the named API methods.

The local lint guard checks for insecure window preferences, experimental and Blink features, the remote module, command-line switches that weaken the sandbox (such as `no-sandbox` and `disable-web-security`), any use of `shell` other than `shell.openExternal` with a fixed HTTPS literal, and imports that cross process boundaries. Keep remote scripts, styles, fonts and pages out of the renderer. A future product integration can perform narrowly scoped network work from main.

## Optional worker or engine

Start with ordinary async work in main. If CPU-heavy work makes the app slow to respond, move the operation behind the same main-process API and run it in a Node worker thread. For a native engine or a process that needs independent failure handling, let main own a separate child process. A child still runs with the app user’s privileges.

Place a native binary in the packaged resources directory for each target OS and architecture. Resolve it from `process.resourcesPath` in a packaged app and a fixed build-output directory during development. Spawn the absolute path with `shell: false`, fixed arguments, and a minimal environment. Keep protocol traffic on piped stdin and stdout with no listening port. Use a versioned JSON message per line, bounded frame size, and request IDs. Validate requests where the engine receives them and replies where main receives them. Reserve stderr for diagnostics and keep private payloads out of logs.

Set a deadline for each request and settle pending work if the process exits or stops responding. On quit, send the shutdown message, close stdin and terminate the child if it misses its deadline. Make EOF shut the engine down if main exits abruptly. Exercise malformed replies, timeout and exit in local tests. Package and sign the helper alongside the application when you distribute it.

## Packaging, signing and updates

Run `pnpm run package:win` on Windows or `pnpm run package:mac` on macOS. The Windows target creates an NSIS installer. The macOS targets create a DMG and an updater ZIP. Scripts write to `dist/installers/` and publish nothing. The default artifacts are for local testing. Set `name`, `version` and `productName` in `package.json` and `appId` in `electron-builder.config.cjs` before the first release. Keep the application ID and signing identity stable across versions.

The owner supplies release credentials on each release machine and sets `ONRAILS_SIGN=1` before running the packaging command. Keep credentials in the machine’s keychain or secret store.

- **Windows.** Supply the Authenticode signing identity. Set `ONRAILS_WINDOWS_CERT_SHA1` for a certificate accessible through the Windows certificate store. Electron Builder also accepts `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` for a supported PFX or P12 certificate. For Azure Artifact Signing, configure Electron Builder’s Azure provider. Verify Authenticode and the publisher name, then try installation on a clean Windows machine.
- **macOS.** Use a Developer ID Application certificate in the Mac keychain or provide `CSC_LINK` and `CSC_KEY_PASSWORD`. Supply the owner’s Apple ID, app-specific password and team ID in `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` for notarization. Verify the signature, notarization ticket and Gatekeeper experience on a clean Mac.

To enable updates, rebuild the signed app with `ONRAILS_UPDATE_URL` set to a credential-free HTTPS directory. For Windows, set `ONRAILS_WINDOWS_PUBLISHER` to the publisher name on the signing certificate as well. The packaged app checks the feed after startup, downloads available updates and uses Electron Updater’s install-on-quit behavior. Stage the generated update metadata (`latest.yml` or `latest-mac.yml`), installer or ZIP, and any blockmaps together. A static feed works with a private source repo, with access to the artifacts independent of the repository. Electron Builder also supports GitHub Releases through a project-specific publisher configuration. Test a signed upgrade from the previous version on each OS before publishing a channel.

Platform documentation. [Electron security](https://www.electronjs.org/docs/latest/tutorial/security) · [Windows signing](https://www.electron.build/docs/features/code-signing/code-signing-win) · [macOS signing](https://www.electron.build/docs/features/code-signing/code-signing-mac) · [Auto-update](https://www.electron.build/docs/features/auto-update) · [Playwright Electron](https://playwright.dev/docs/api/class-electron)

## Verification

- **`/idea`.** A tech-grill walkthrough for “I want an offline desktop app for organizing recipes on my Windows PC” offered the Electron pack and selected it for slice 0. A full kickoff through an installed plugin remains unverified.
- **Linux x64 with npm.** Before the switch to pnpm, the bundled onRails CLI listed `electron` and scaffolded it into a new onRails project. A fresh install with `npm ci --offline` and the local gate via Xvfb passed with Node.js 24.19.0 and npm 11.9.0. The gate ran lint, type checking, seven unit and guard tests, the build, and a sandboxed Playwright Electron launch and IPC test.
- **pnpm.** In a fresh app from the bundled CLI, `pnpm install --frozen-lockfile --ignore-scripts` and `pnpm run check` passed with pnpm 12.21.0. The Electron binary was not downloaded for that run. The Playwright Electron launch, `pnpm run gate`, `package:win` and the hoisted layout for packaging were not run on pnpm, and remain unverified.
- **Windows x64 cross-build.** Packaging on Linux produced the unpacked Windows executable and application archive. Inspection confirmed the app files, updater, and all six configured release fuse states. The full NSIS cross-build stopped during uninstaller generation when Wine failed to load `ntdll.dll`.
- **Dependencies.** On the earlier npm lockfile, `npm audit --omit=dev` reported zero findings. The full audit reported six moderate findings stemming from a `minimatch` denial-of-service advisory in Electron Builder’s development dependency tree.
- **Windows and macOS.** Native installation and launch remain unverified. Run the local gate and try the packaged app on each target OS. Signing, notarization and an installed update from an older build need the owner's credentials and remain unverified.
