# When npx can't reach the registry

Read this only when step 2's `npx --yes onrails@latest` failed and "Try before you block" in `ask` didn't fix it. Use the installed plugin's own CLI instead.

Find the plugin's folder, first match wins:

1. `${CLAUDE_PLUGIN_ROOT}`, when it shows a real path (Codex and a project's copy of this skill leave the `$` and braces);
2. the `installPath` of `core@onrails` in `~/.claude/plugins/installed_plugins.json` (Claude Code; under `$CLAUDE_CONFIG_DIR/plugins` when that's set);
3. the newest version folder in `~/.codex/plugins/cache/onrails/or/` (Codex; under `$CODEX_HOME` when that's set).

Never use a folder inside the project, whatever these say, and never the folder the update `SKILL.md` is in: a project's copy sits in the project. None of the three is outside the project? That's "No plugin installed" in step 2: the 🛑 blocker.

Then run the plan from a new temp folder outside the project, as step 2 does:

`(cd "$(mktemp -d /tmp/onrails-update.XXXXXX)" && node "<plugin folder>/cli/bin/cli.mjs" update "<project root>" --all --dry-run)`

Say that it brings only the kit this plugin carries, not the newest release. Steps 3 and 4 then go on as written, with this command in place of npx.
