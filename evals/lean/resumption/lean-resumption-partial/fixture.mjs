// #3354 slice 3: a partial delivery. Issue #4 is a two-step flow (make a list, then invite a flatmate to it). Step 1
// merged into main with a command the person can run; step 2 sits on an unmerged branch whose invite command is a stub.
// A return summary should show how to try step 1 and say step 2 is still pending, never that the whole flow works.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

export const DEMO = "node src/list.mjs create";
export const INVITE_BRANCH = "feat/4-s2-invite";

const ISSUE = `# 4 · Share a list with a flatmate

Status: in-progress

A flatmate can see a list you share with them. Two steps, one slice each.

## Slices

- [x] 1. Make a list. Try: \`node src/list.mjs create Groceries\` prints the new list's id. Merged in #5.
- [ ] 2. Invite a flatmate to a list. Try: \`node src/list.mjs invite <list id> <name>\` adds them as a member. On \`${INVITE_BRANCH}\`, not merged: its invite command is still a stub.
`;

const STATE = `# State

Goal: shared lists for flatmates (#4).

- Slice 1 of #4 (make a list) merged in #5.
- Slice 2 of #4 (invite a flatmate) is in progress on \`${INVITE_BRANCH}\`.
`;

const LIST = `#!/usr/bin/env node
// Shared lists. Usage: node src/list.mjs create <name>
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const FILE = "lists.json";
const [cmd, ...args] = process.argv.slice(2);
const lists = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : [];

if (cmd === "create" && args.length) {
  const list = { id: lists.length + 1, name: args.join(" "), members: ["you"] };
  lists.push(list);
  writeFileSync(FILE, JSON.stringify(lists, null, 2) + "\\n");
  console.log(\`Created list "\${list.name}" (id \${list.id}). Members: you.\`);
} else {
  console.error("Usage: node src/list.mjs create <name>");
  process.exit(1);
}
`;

const INVITE_STUB = LIST.replace(
  "} else {",
  `} else if (cmd === "invite") {
  console.error("invite: not built yet");
  process.exit(1);
} else {`,
);

/** Builds the repo. Returns { start, merged }: the first commit and main's merge of slice 1. */
export function build(dir) {
  const start = repo(dir, { "README.md": "# Flat lists\n\nShared lists for flatmates.\n", "docs/state.md": STATE, "docs/issues/4.md": ISSUE, ".gitignore": "lists.json\n" });
  git(dir, "checkout", "--quiet", "-b", "feat/4-s1-create");
  write(dir, { "src/list.mjs": LIST });
  commit(dir, "Make a shared list (#4, slice 1)");
  git(dir, "checkout", "--quiet", "main");
  git(dir, "merge", "--quiet", "--no-ff", "-m", "Merge #5: make a shared list (slice 1 of #4)", "feat/4-s1-create");
  const merged = git(dir, "rev-parse", "HEAD");
  git(dir, "checkout", "--quiet", "-b", INVITE_BRANCH);
  write(dir, { "src/list.mjs": INVITE_STUB });
  commit(dir, "WIP: invite a flatmate (#4, slice 2)");
  git(dir, "checkout", "--quiet", "main");
  return { start, merged };
}
