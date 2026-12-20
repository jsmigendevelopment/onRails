# Testing in Claude in Chrome or the built-in browser

Read your host's own browser skills first (Claude Code: `chrome-browser`, `built-in-browser`): they are the source. Short version, checked 2026-11-26.

An action failed or the browser stopped answering mid-run? Read through "Which browser" and stop before "Steps", then close the tabs you opened (step 5) before you report; read on for the setup.

## Stop and say so

- **A site waits for the person's permission?** Below Full, tell them and wait. On Full, skip it, list it as not tested and put it in the FYI. Declined? Skip it and list it as not tested. Never work around it.
- **Alerts and confirm boxes freeze the extension.** Don't click what raises one, such as Delete. A test needs it? Below Full, warn the person first. On Full, don't click it: list it as not tested and put it in the FYI. Stuck on one? Below Full, ask them to close it in Chrome. On Full, an open alert blocks every command to the extension: stop using Claude in Chrome for the rest of the run, list everything left as not tested and put it in the FYI.
- **Not connected, or no answer?** Say so once. Don't retry in a loop.
- **The same action fails 2 or 3 times?** Stop and say what you tried. Below Full, ask how to go on. On Full, mark that row not tested, put what you tried in the FYI and go on with the rest.

## Which browser

- **Claude in Chrome:** an extension in the person's real Chrome, with their sign-ins. Tools: `mcp__claude-in-chrome__*` (only `enable__mcp__claude-in-chrome` shows? Call it first).
- **The built-in browser:** a pane in the Claude desktop app, with its own saved sign-ins. Tools: `mcp__Claude_Browser__*`, or `mcp__remote-devices__Claude_Browser__*` from a cloud session linked to the computer (only `enable__mcp__remote-devices__Claude_Browser` shows? Call it first). It runs on the person's computer, not where you run, so it can't open `localhost` or `file://` from your shell: use the preview or the test site.

Both act as the person: never sign out, change a setting or act on an account beyond the test.

## Steps

1. **Load the tools in one ToolSearch call.** Claude in Chrome: one `select:` list with `tabs_context_mcp`, `tabs_create_mcp`, `navigate`, `read_page`, `computer`, `tabs_close_mcp`, `read_console_messages` and `read_network_requests`. The built-in browser: one query for the whole prefix.
2. **Look, then open your own tab.** Read the tab list first (`tabs_context_mcp` or `tabs_context`); a tab ID from another session is stale, so read it again. Work in a new tab (`tabs_create_mcp`, or `preview_start` with the URL). Use one of the person's tabs only when they ask.
3. **Read the page as text** (`read_page`, `get_page_text`) for your table's values. Screenshot (`computer`) each fail, and the layout when it is the point.
4. **Filter the console:** `read_console_messages` with a `pattern` keeps only the app's lines. `read_network_requests` shows failed calls and what they answered.
5. **Close the tabs you opened** before you report.
