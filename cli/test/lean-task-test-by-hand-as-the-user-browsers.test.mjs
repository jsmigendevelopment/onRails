// #3065 slice 5: mid-run, a selected browser can't complete a requested action. The skill's table, secrets and qa send
// browser work to test-by-hand-as-the-user's references/browsers.md. The recipe now puts the stop rules and the browser
// choice first, and leaves the setup steps below "Steps", where a mid-run reader stops. These tests check that the
// shorter path keeps every stop, reporting and browser-choice rule, that nothing was dropped from the whole file, and
// that both installed mirrors carry the same text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const REF = "test-by-hand-as-the-user/references/browsers.md";
const MIRRORS = [".agents/skills", ".claude/skills"];
// The whole recipe on aimain before this slice (db271163; 2,832 B on 42d8d9313 too): "Stop and say so" sat last, after
// the browser choice and the five setup steps, so a reader looking for the stop rule mid-run read it all.
const BYTES_BEFORE = 2832;
const STOP = "\n## Steps\n";

const read = (path) => readFileSync(join(REPO, path), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

/** What a mid-run reader reads: the recipe from the top up to "Steps". */
function stopPath(text) {
  const end = text.indexOf(STOP);
  assert.ok(end > 0, "the setup steps follow the stop rules and the browser choice");
  return text.slice(0, end + 1);
}

// What a reader whose browser can't finish an action must reach, word for word.
const PATH = {
  "keeps the title": "# Testing in Claude in Chrome or the built-in browser",
  "keeps the source line": "Read your host's own browser skills first (Claude Code: `chrome-browser`, `built-in-browser`): they are the source. Short version, checked 2026-11-26.",
  "routes a mid-run reader and says where to stop": "An action failed or the browser stopped answering mid-run? Read through \"Which browser\" and stop before \"Steps\", then close the tabs you opened (step 5) before you report; read on for the setup.",
  "stops on a permission prompt": "- **A site waits for the person's permission?** Below Full, tell them and wait. On Full, skip it, list it as not tested and put it in the FYI. Declined? Skip it and list it as not tested. Never work around it.",
  "stops on alerts": "- **Alerts and confirm boxes freeze the extension.** Don't click what raises one, such as Delete. A test needs it? Below Full, warn the person first. On Full, don't click it: list it as not tested and put it in the FYI. Stuck on one? Below Full, ask them to close it in Chrome. On Full, an open alert blocks every command to the extension: stop using Claude in Chrome for the rest of the run, list everything left as not tested and put it in the FYI.",
  "stops when not connected": "- **Not connected, or no answer?** Say so once. Don't retry in a loop.",
  "stops on repeated failure": "- **The same action fails 2 or 3 times?** Stop and say what you tried. Below Full, ask how to go on. On Full, mark that row not tested, put what you tried in the FYI and go on with the rest.",
  "names Claude in Chrome": "- **Claude in Chrome:** an extension in the person's real Chrome, with their sign-ins. Tools: `mcp__claude-in-chrome__*` (only `enable__mcp__claude-in-chrome` shows? Call it first).",
  "names the built-in browser and its localhost limit": "It runs on the person's computer, not where you run, so it can't open `localhost` or `file://` from your shell: use the preview or the test site.",
  "keeps the account rule": "Both act as the person: never sign out, change a setting or act on an account beyond the test.",
};

// The setup a mid-run reader already did, still in the whole file for a first run.
const BELOW = {
  "one ToolSearch call": "1. **Load the tools in one ToolSearch call.** Claude in Chrome: one `select:` list with `tabs_context_mcp`, `tabs_create_mcp`, `navigate`, `read_page`, `computer`, `tabs_close_mcp`, `read_console_messages` and `read_network_requests`. The built-in browser: one query for the whole prefix.",
  "own tab": "2. **Look, then open your own tab.** Read the tab list first (`tabs_context_mcp` or `tabs_context`); a tab ID from another session is stale, so read it again.",
  "page as text": "3. **Read the page as text** (`read_page`, `get_page_text`) for your table's values. Screenshot (`computer`) each fail, and the layout when it is the point.",
  "console filter": "4. **Filter the console:** `read_console_messages` with a `pattern` keeps only the app's lines. `read_network_requests` shows failed calls and what they answered.",
  "close tabs": "5. **Close the tabs you opened** before you report.",
};

test("AC-1913145-1: WHEN a selected browser cannot complete a requested action THEN the stop, reporting and browser choice rules are reachable without the setup", () => {
  const texts = MIRRORS.map((root) => read(`${root}/${REF}`));
  assert.equal(texts[1], texts[0], "both mirrors carry the same recipe");
  for (const [i, root] of MIRRORS.entries()) {
    const path = stopPath(texts[i]);
    for (const [what, line] of Object.entries(PATH)) assert.ok(path.includes(line), `${root}: the path ${what}`);
    assert.ok(path.indexOf("## Stop and say so") < path.indexOf("## Which browser"), `${root}: the stop rules come first`);
    assert.ok(bytes(path) < BYTES_BEFORE, `${root}: the path reads ${bytes(path)} B, under the ${BYTES_BEFORE} B full read`);
  }
});

test("AC-1913145-1: WHEN it is the first run THEN the alternate route still reaches every setup step, and the callers still route here", () => {
  for (const root of MIRRORS) {
    const text = read(`${root}/${REF}`);
    const path = stopPath(text);
    for (const [what, line] of Object.entries(BELOW)) {
      assert.ok(text.includes(line), `${root}: the whole recipe keeps the ${what} step`);
      assert.ok(!path.includes(line), `${root}: the mid-run path skips the ${what} step`);
    }
    assert.equal(text.match(/^## /gm).length, 3, `${root}: all three sections remain`);
    assert.ok(read(`${root}/test-by-hand-as-the-user/SKILL.md`).includes("| `references/browsers.md` | You test in Claude in Chrome or the built-in browser: loading the tools, a new tab, site permissions, dialogs to avoid. |"), `${root}: the skill table still routes here`);
    assert.ok(read(`${root}/secrets/SKILL.md`).includes("How to drive them: `test-by-hand-as-the-user`'s `references/browsers.md`."), `${root}: secrets still routes here`);
  }
});
