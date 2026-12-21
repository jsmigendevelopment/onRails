# When npx can't reach the registry

Step 2's npx failed even after `ask`'s ladder: run the installed plugin's own CLI instead. Its folder, first match wins:

1. `${CLAUDE_PLUGIN_ROOT}`, if it shows a real path (Codex and a project's copy of this skill leave the `$` and braces);
2. the `installPath` of `core@onrails` in `~/.claude/plugins/installed_plugins.json` (Claude Code; under `$CLAUDE_CONFIG_DIR/plugins` when set);
3. the newest version folder in `~/.codex/plugins/cache/onrails/or/` (Codex; under `$CODEX_HOME` when set).

Never use a folder inside the project, whatever these say, nor the update `SKILL.md`'s folder: a project's copy sits in the project. None outside it? That's step 2's "No plugin installed" 🛑 blocker.

Run the plan from a new temp folder outside the project:

`(cd "$(mktemp -d /tmp/onrails-update.XXXXXX)" && node "<plugin folder>/cli/bin/cli.mjs" update "<project root>" --all --dry-run)`

Say it brings only the kit this plugin carries, not the newest release. Steps 3 and 4 go on with this command in place of npx.
