# Releasing the onrails CLI

The CLI goes to npm as `onrails`. After the first version, GitHub Actions publishes it. No npm token is stored anywhere. npm trusts one workflow in this repo instead. That's called trusted publishing (OIDC).

The CLI, the plugin and the kit carry one version. `npm run versions:check` in `cli/` fails if they drift, and CI runs it on every pull request.

## One time: set it up

Only the owner can do these steps. They need your npm account and the repo's settings, which an agent session can't change.

### 1. Publish the first version by hand

Trusted publishing is set in the package's settings on npmjs.com, so the package has to exist first. The first version goes from your machine.

```bash
npm login
cd cli && npm run bundle && npm publish --access public
```

### 2. Make the `release` environment on GitHub

Do this before step 3. A tag pushed before it exists would publish with no one approving.

1. Repo → **Settings** → **Environments** → **New environment**.
2. Name: `release`. Exactly that, lowercase.
3. Tick **Required reviewers** and add yourself.
4. Under **Deployment branches and tags**, pick **Selected branches and tags**, add a **Tag** rule, and enter `v*`.

Now every publish waits for your click.

### 3. Add the trusted publisher on npmjs.com

Go to npmjs.com → **Packages** → `onrails` → **Settings** → **Trusted publishing**. Pick **GitHub Actions** and fill in:

| Field | Value |
|---|---|
| Organization or user | `jsmigendevelopment` |
| Repository | `onRails` |
| Workflow filename | `release.yml` (the file name only, not the path) |
| Environment name | `release` |
| Allowed actions | `npm publish` |

Every field is case-sensitive. npm doesn't check them when you save. A typo shows up only when a publish fails.

**Cut the first CI release within 2 days.** A new trusted publisher that hasn't published in 2 days expires, and you have to delete it and add it again.

### 4. Then lock tokens out

Once a CI release has worked: **Settings** → **Publishing access** → **Require two-factor authentication and disallow tokens**. Trusted publishing keeps working. Revoke any old npm tokens you no longer use.

## When to release

**Only when the owner asks.** Agents never cut a version on their own: no version bump, no tag and no publish after a merge, a pass, or a batch of features. Merged changes collect as fragments in `changelog.d/` until the owner says to release. This holds at every automation level, Full included.

## Every release

1. Make sure everything you want is merged, with its fragment in `changelog.d/`.
2. **Freeze and rehearse the candidate** (#2417). The candidate is the commit main is at now. Until the bump merges, nothing else merges, records-only pull requests included. An agent that wrote none of the release's changes rehearses it, in a scratch worktree of the candidate with the bump applied (`npm run release:bump <version>` there, never pushed):
   - clean installs from npm (the packed tarball) and from each host's plugin;
   - upgrades from the last two versions, with local edits in the project: the dry run writes nothing, and a second run changes nothing;
   - one issue taken through the loop with a planted failing check, which the loop must catch.

   Each case runs in Claude Code and in Codex. The rehearser writes `docs/rehearsals/<version>.json`:

   ```json
   {
     "version": "0.8.3",
     "candidate_sha": "<the full 40-character SHA main is at>",
     "rehearsed_by": "<the rehearsing session>",
     "tarball_integrity": "<what `npm run release:digest` printed in cli/>",
     "upgrades_from": ["0.8.2", "0.8.1"],
     "rows": [
       { "host": "claude-code", "case": "clean-npm", "installed_source": "npm onrails-0.8.3.tgz",
         "skill_digest": "sha256:<64 hex>", "project_pin": "0.8.3", "result": "pass" }
     ]
   }
   ```

   `rows` holds exactly one row per host (`claude-code`, `codex`) and case (`clean-npm`, `clean-plugin`, `upgrade-from-<each of upgrades_from>`, `loop-planted-failure`), each with the digest of the skills the host loaded and the version the project pins. Every result is `pass`; a failing case stops the release. `rehearsal-record.mjs` in the coordinate skill checks the record.
3. On a branch from the candidate, bump the version:

   ```bash
   cd cli && npm run release:bump 0.5.0
   ```

   It sets the version in `cli/package.json` and both plugin manifests, updates the `AGENTS.md` footer, and rebuilds `plugin/cli/`. It folds every fragment in `changelog.d/`, plus any lines still under **Unreleased**, into a new `## [0.5.0]` section in `CHANGELOG.md`: Added, Changed, Fixed, Removed, each sorted by issue number. Then it deletes those fragments. A fragment with a bad name, an unknown type or text that isn't a list item stops it before it changes anything: fix the fragment and run it again. This pull request is the only one that edits `CHANGELOG.md`. It lists the tests that name the old version. Update the ones that check the package version.
4. Commit the rehearsal record with the bump. Run `npm test`, then open a pull request whose description has the line `Rehearsal: docs/rehearsals/<version>.json`, and merge it. `pr-rules.mjs` refuses the bump unless that record is complete and its `candidate_sha` is the commit main is at: if main moved, rehearse again.
5. Tag the merge on `main` and push the tag:

   ```bash
   git checkout main && git pull
   git tag v0.5.0 && git push origin v0.5.0
   ```

6. Open the **release** run in the repo's **Actions** tab and approve it.

The workflow stops if the tag isn't exactly `v` plus the version in `cli/package.json`. It runs the same checks as CI, checks the package holds only `bin/`, `src/`, `kit/`, `package.json`, `README.md` and `LICENSE`, then publishes with provenance (a signed record of which commit and workflow built it). Before `npm publish` packs, npm runs `prepublishOnly`: `release-digest.mjs` packs the CLI and stops the publish unless the tarball's integrity is the rehearsed one. The published tarball is the rehearsed file.

Public counts (skills, checks, tests) come from the tagged tree, never from a branch.

A version is never retagged. A wrong tag, or a publish the digest check stopped? Fix it and release the next version. A version on npm can't be reused either.

## The keyed evals

The `evals` workflow, which reads the provider key, runs only by hand on `main`. Pull requests run the evals from the session, without the key (#1348).
