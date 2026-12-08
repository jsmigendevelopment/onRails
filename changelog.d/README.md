# Changelog fragments

Pull requests don't edit `CHANGELOG.md`. Each one adds a fragment here, and the release bump folds them into the new version section (#1431).

- **Name:** `<issue>.<type>.md`, where `<type>` is `breaking`, `added`, `changed`, `fixed`, `removed`, `deprecated` or `security`. Example: `1431.added.md`. A change that breaks something for people who update is a `breaking` fragment: `update` warns about a release with a Breaking section.
- **Text:** one or more Markdown list items, written exactly as they'd appear in `CHANGELOG.md`, each ending with `(#<issue>)`. A longer item continues on lines indented by two spaces. No headings, no blank lines.
- **No line needed:** a pull request that changes only files under `docs/`, or has the `no-changelog` label.

`cd cli && npm run release:bump <version>` reads every fragment, sorts each type by issue number under Breaking, Added, Changed, Fixed, Removed, Deprecated and Security, in that order, adds any lines still under **Unreleased**, and deletes the fragments it used. A fragment with a bad name, an unknown type or text that isn't a list item stops the bump, and nothing changes. This file stays.
