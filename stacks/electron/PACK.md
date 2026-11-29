# Electron stack pack

Offer this starter in `/idea` when the pitch calls for an installable Windows or macOS desktop app. For example, “I want an offline desktop app for organizing recipes on my Windows PC.” The pack includes an Electron window, a schema-checked desktop bridge, and local build and test commands.

For slice 0, run `npx onrails add --list` to find `electron`. Apply it with `npx onrails add electron <project-dir>` using a kit version that includes the pack. For an unpublished checkout, copy the contents of `stacks/electron/` into the new app directory, including dotfiles. Load the copied `stack-electron` skill and follow the [starter README](README.md) to install, open the app, and run the local gate.

Record `ci = "local"` and the check commands in the new project’s kit docs. Show the desktop window as the first slice 0 result. Use local packages for testing, and treat distribution, signing credentials, and the update feed as release setup.
