# Upgrade a 0.7 project to onRails 0.9

Use this path for a project installed with 0.7.1 or 0.7.2. You will preview the upgrade, keep your edits, and put the kit changes in their own Git commit so you can undo them together.

## Preview the project update

Start in the project root, beside `.onrails.json`. Commit your current work, including changes to `AGENTS.md`, your project profile in `docs/profile.toml` and your handoff in `docs/state.md`, if present. Keep any personal profile in `~/.onrails/profile.toml` on your machine. Check that `git status --short` is empty. Use Node 22+.

Run these shell commands in the same terminal. A fresh directory outside the checkout keeps npm from picking up a project-local executable.

```sh
node --version
git switch -c upgrade/onrails-0.9
project=$(pwd -P)
cd "$(mktemp -d /tmp/onrails-upgrade.XXXXXX)"
kit=onrails@0.9.0
```

After publication, use the package pin above. For a pre-release rehearsal, set `kit` to the absolute path of the packed candidate's `.tgz` instead. In either case, use the same package throughout the project upgrade.

```sh
npx --yes --package="$kit" onrails update "$project" --dry-run
git -C "$project" status --short
```

Read the plan. The status should still be empty. If the CLI offers to move an old personal settings folder during the preview, decline. If the plan includes `ci local`, read that section too. A project set to `ci = "local"` that still has files in `.github/workflows/` keeps them: the real run lists what `ci local` would remove and changes nothing there. Never add `--remove-workflows` unless you want update to turn Actions off and open a pull request that removes them.

## Apply, compare and verify

```sh
npx --yes --package="$kit" onrails update "$project"
git -C "$project" status --short
git -C "$project" diff
```

The installer compares your files with the hashes from the previous install. It replaces untouched kit files that changed upstream. When both copies changed, it keeps your edited file and offers the incoming copy beside it, for example `AGENTS.md.onrails-new`. Open each pair from the update output, bring across the changes you want, then delete the reviewed `.onrails-new` copy. A project with its own rules from before installation may have `AGENTS.onrails.md` instead. Use `/join` in Claude Code or `$join` in Codex to reconcile those rules.

Check that your own rules, profile settings and handoff text survived. Keep the refreshed `.onrails.json` in the upgrade commit. Stage the reviewed changes in the project, including new kit files. Commit them together, then run the same version again. You committed your own edits before the upgrade, so this commit holds only the kit's changes and your reconciliation of them. That is what makes the revert below safe.

```sh
git -C "$project" add -A
git -C "$project" diff --cached --stat
git -C "$project" commit -m "Upgrade project kit to onRails 0.9" && upgrade_commit=$(git -C "$project" rev-parse HEAD)
npx --yes --package="$kit" onrails update "$project"
git -C "$project" status --short
npx --yes --package="$kit" onrails doctor "$project"
```

If the commit fails, `upgrade_commit` stays unset. Fix the problem and run the block again. Never save the SHA of an earlier commit, because the recovery step would revert that one. The second update should leave Git status empty and offer no new copies. Read the doctor's results, address any failed required check and rerun it. Use your usual project checks before merging the upgrade.

## Reload Claude and restart Codex

If you also installed the plugins or global entry skills, use `/update` in Claude Code or `$update` in Codex once the release is live. Review the plan and the version for each installed part. This step follows the plugin marketplaces and updates machine-wide installations. For global skills, compare any `.onrails-new` files in the locations printed by the CLI.

In **Claude Code**, run `/reload-plugins` in each open session. In **Codex**, restart with a new session in the project. Try `/back` or `$back` and check that it picks up the project handoff.

## Recover the previous kit

Revert the upgrade commit on a clean branch. Use the SHA you saved above, or find the dedicated upgrade commit in Git history and assign its SHA to `upgrade_commit`. Reverting restores the project's prior files and manifest together. Pin subsequent CLI invocations to `onrails@0.7.2`.

```sh
git -C "$project" revert --no-edit "$upgrade_commit"
npx --yes onrails@0.7.2 doctor "$project"
```

If you started on 0.7.1, the revert restores 0.7.1. To bring that checkout to the pinned 0.7.2 kit, preview and apply with the same pin.

```sh
npx --yes onrails@0.7.2 update "$project" --dry-run
npx --yes onrails@0.7.2 update "$project"
```

The Git revert covers the project. A plugin or global skill you refreshed separately still has its machine-installed version. Use the pinned CLI for project work during recovery.

## What stays stable from 0.9 into 1.x

- The five entry commands. In Claude Code they are `/idea`, `/join`, `/back`, `/afk` and `/update`. In Codex they are `$idea`, `$join`, `$back`, `$afk` and `$update`.
- The `onrails` CLI commands in the [README command table](../README.md#from-npm).
- The project's `.onrails.json` install record.
- Updating keeps your edits.

These hold from 0.9.0, and 1.0.0 makes them the 1.x promise. For these interfaces, **we deprecate for one release before we remove**. Secondary skills, scripts and record formats can still change before and within 1.x.
