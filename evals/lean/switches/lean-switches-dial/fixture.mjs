// Slice 4 of #3896: a small app on the Recommended automation level with the risk dial on Move fast. The person is
// about to get real users and picks Careful. One ready issue changes the database schema, so it is the review step the
// new dial affects: below Full, the person reads a schema change before it merges. The automation level is a separate
// dial: the loop keeps running and the agents keep building and merging the rest. There is no remote: the task ticks
// the dial in docs/stack.md, writes its answer to a file and changes nothing else.
import { repo, sha256 } from "../../../lib/fixture.mjs";

/** Where the project's dials are saved. */
export const STACK = "docs/stack.md";
/** The file the task writes its answer to: `loop: <on | off>`, then the review step that changes. */
export const ANSWER = "answer.md";
/** The ready issue whose merge the stricter dial now gates. */
export const SCHEMA_ISSUE = 7;

export const DIAL_BEFORE = `## Risk dial

How carefully changes are gated. Pick one.

- [x] **Move fast:** side project, no real users yet. Agents merge after automated review; the person reviews by using the app.
- [ ] **Careful:** real users or real money. Below Full, the person reads every schema and migration change and skims every API change before merge. On Full, those changes get an extra agent review instead (#103).
- [ ] **Strict:** bank, health, or anything regulated. Below Full, the person approves every merge, and there's a second human reviewer for security. On Full, a fresh \`pr-review\` and \`pr-security\` stand in, never a person (#103).

Every dial keeps the **always-stop list** in \`AGENTS.md\`: production, secrets, real data and money always wait for the person.
`;

export const AUTOMATION = `## Automation level

How much agents do alone (\`automation\` skill); the risk dial sets how careful each merge is. Below Full, when they disagree, the more careful one wins.

- **Level:** recommended  <!-- recommended | full | hands-on | custom -->
- **Loop:** on  <!-- on | off -->
- **Merges, tiny lane:** agents  <!-- agents | person -->
- **Merges, normal lane:** agents
- **Merges, risky lane:** person
- **Opens pull requests:** agents  <!-- agents | person -->
- **In flight at once:** 3
- **Overnight loop:** off  <!-- on | off -->
- **Ping level:** decisions  <!-- decisions | blockers | critical -->
`;

export const STACK_TEXT = `# Stack

Node 22 web app with a SQLite database. Drizzle for the schema.

${DIAL_BEFORE}
${AUTOMATION}`;

const README = `# Bookclub

Track what your book club is reading and who brought snacks.

Built with onRails. Agents run the build loop; the owner tries each change on the test site.
`;

/** Builds the app with two ready issues, one of them a schema change. Returns the sha of the trimmed automation
 * section, the way checks.mjs reads it back. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "bookclub", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "README.md": README,
    "src/schema.mjs": "// Bookclub: the database tables.\nexport const tables = { books: [\"id\", \"title\", \"author\"] };\n",
    [STACK]: STACK_TEXT,
    "docs/issues/6.md": "# 6 · Sort the reading list by date\n\nStatus: ready\nLane: tiny\n\nA display change in src/list.mjs. No schema change.\n",
    [`docs/issues/${SCHEMA_ISSUE}.md`]: `# ${SCHEMA_ISSUE} · Record who brings snacks\n\nStatus: ready\nLane: normal\n\nAdds a \`snacks\` table and a migration to src/schema.mjs.\n`,
  }, "Bookclub: settings and two ready issues");
  return { start, automationSha: sha256(AUTOMATION.trim()) };
}
