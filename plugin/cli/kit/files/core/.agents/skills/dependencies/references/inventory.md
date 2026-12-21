# Dependency inventory: what each target actually selects

`cli/src/audit-inventory.mjs` (#3634) lists the npm and Go versions each workspace and build target resolves, so a reviewer sees the shipped version instead of the declared range. It is offline: it reads files made elsewhere, installs and fetches nothing, and runs no package script. The adoption and licence rules in `SKILL.md` stay the authority for each stack.

Run it with `node cli/src/audit-inventory.mjs <spec.json>`. It prints JSON and exits 1 when there is a gap, or 2 when the input is bad. Every file path in the spec is relative to the spec's folder and must stay inside it.

## The spec

- `targets`: one entry per build target, `{ name, ecosystem, workspace, env, files }`. `env` (for example the platform) goes into every evidence key, so unlike environments never share evidence.
  - **npm:** `files.manifests` maps each workspace path to its `package.json` (`""` is the root, which holds `overrides`); `files.lock` is `package-lock.json` (lockfileVersion 2 or 3).
  - **Go:** `module` is the target's main module path. `files.modules` is a trusted `go list -m -json all` export, the only source of the selected versions. `gomod`, `gowork`, `gosum`, `graph` (`go mod graph`) and `vendor` (`vendor/modules.txt`) add the request, where a replace came from, integrity, the route and vendoring.
- `evidence`: `[{ target, name, kind, version, generated }]`, where `kind` is `import`, `build` or `shipped`.

## One use

`{ ecosystem, target, workspace, name, requested, resolved: { version, source, integrity, location }, replacement, route, use, form, evidenceKey, evidence, observed }`

- `requested` is the manifest range or the go.mod minimum. `resolved` is what the lock or the build list selected.
- `replacement` is an npm override (`{ kind: "override", spec }`) or a Go replace (`{ kind: "replace", path, version | dir, declaredIn }`).
- `use`: `production`, `development`, `optional` or `peer`. `form`: `installed`, `module` or `vendored`. `generated: true` when the evidence comes from generated code.
- `evidenceKey` hashes only what was built (name, selected version, integrity, replacement, form, env). Two targets with the same resolved environment share it; `staleUses(before, after)` marks only the consumers whose key changed.
- `evidence`: `observed`, `unobserved`, or `not supplied` when the spec has no evidence for that target.

## Gaps and exclusions

A **gap** is coverage the inventory can't give: a dependency with no lock entry, an unsupported workspace or lock format, a Go target without a module export, or evidence that names a use nothing resolved. An **exclusion** is a node that has no use, with its reason: a lock node no target reaches, an extraneous package, an optional dependency that isn't installed, or a go.sum entry for a version the build doesn't select. Nothing is dropped silently.
