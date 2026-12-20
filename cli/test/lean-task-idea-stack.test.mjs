import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3064 slice 3: idea's references/stack.md gets a "Where to start" line and a jump after step 3. A `join` session
// adopting a repo that already has its platform, with only the backend or host missing, reads the top through step 3,
// then jumps to "## Write it down": the library lookup, the platform rule, the three backend outcomes and what each means
// for hosting, and where to record it. `idea` step 7 still reads the whole file. Trimming must not lose a branch,
// a Full condition or a destination.
const SOURCE = ".agents/skills/idea/references/stack.md";
const COPIES = [".claude/skills/idea/references/stack.md"];
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on origin/aimain 5658870f (15,747 B on 42d8d9313): an adopting session read all of it.
const BEFORE_BYTES = 15776;
const JUMP = '   **In `join`, and the missing area was the backend or the host?** Go to "Write it down" now.\n';
const WRITE = "\n## Write it down\n";

const text = read(SOURCE);
const jump = text.indexOf(JUMP);
const head = text.slice(0, jump + JUMP.length);
const write = text.slice(text.indexOf(WRITE));
const adoption = head + write;

/** Asserts each string is in `doc`, in this order. */
function inOrder(doc, parts, what) {
  let at = 0;
  for (const s of parts) {
    const i = doc.indexOf(s, at);
    assert.ok(i >= 0, `${what} keeps, in order: ${s}`);
    at = i + s.length;
  }
}

test("AC-1913133-1: WHEN an existing repository already has a platform THEN the backend read keeps the lookup, the platform rule, the backend alternatives and their hosting consequences", () => {
  for (const copy of COPIES) assert.equal(read(copy), text, `${copy} is a synced copy of ${SOURCE}`);
  assert.ok(jump > 0, "stack.md has the join jump after step 3");
  assert.ok(text.indexOf(WRITE) > jump, "Write it down comes after the jump");
  // The reader is told where to start and where to stop.
  assert.match(head, /^\*\*Where to start\.\*\* In `join`, the repo already has its platform and one area is missing\? Read through step 3 \(the backend and the host\), then only the missing area's step or table row, then "Write it down"\. `idea` step 7 reads it all\.$/m);
  // Full still asks nothing.
  assert.ok(head.includes("**On Full automation, ask nothing.** Take every recommended pick and the one-way doors from the review."));
  assert.ok(head.includes("Mark each row in `docs/stack.md` **AI pick, not reviewed**."));
  inOrder(adoption, [
    "## Order",
    "The platform comes first; everything else depends on it.",
    // Library lookup before any pick.
    "**Library first.** Before you recommend a pick that `docs/` doesn't settle, run `node .agents/skills/research/scripts/research-lookup.mjs \"<the choice>\" --role stack`.",
    "A hit (exit 0) is the recommendation: cite its reference in the `docs/stack.md` row. Otherwise recommend as below.",
    // Platform constraints.
    "1. **Platform(s):** web, iOS, Android, desktop, CLI. Decide from the main flow and the users, not habit.",
    // Backend, with its no-backend branch and the Full branch.
    "2. **Backend.** Ask in plain words: \"Does this app need a backend?",
    "A static or content site: no backend, skip to the framework. On Full, decide it from the pitch.",
    // Host, the signs against Workers, and the three outcomes with their alternatives.
    "3. **Host: Cloudflare Workers or not.** Backend yes? Ask: \"Will it run on Cloudflare Workers?\"",
    "Signs it won't: long-running processes, heavy compute, background workers, persistent connections, or another host the person wants.",
    "(decision 344-1)",
    "| No backend | **TanStack Start** alone | The web default; nothing runs on a server but pages | Next.js |",
    "| Backend on Workers | **TypeScript**: Start server functions or a Workers API, with D1 | One language, one deploy, fits the Workers runtime | Go off Workers, if the signs above appear |",
    "| Backend not on Workers | **Go backend** with a TypeScript web frontend (TanStack Start) that calls it | The owner's rule; a small fast binary that runs long jobs and holds connections on any host | TypeScript on Workers; Python with FastAPI (`stacks/python-fastapi/PACK.md`) when the work needs Python libraries |",
    "No Go pack yet (#356): a Go pick takes the **No pack** path in \"Stack packs\" below.",
    JUMP.trim(),
    // Where it is recorded.
    "## Write it down",
    "From [`templates/`](../templates/):",
    "- `docs/stack.md`: every row marked **default** or **chosen** (on Full, **AI pick, not reviewed**), and `ci = \"local\"`;",
    "- `docs/architecture.md`;",
    "- `docs/security-policy.md`: the trust boundaries, what's sensitive, and the risks the person accepts and why. The security reviewer reads it.",
    "Add each decision to `docs/decisions.md`.",
  ], "the adoption read");
  // The rest of the grill is not in the adoption read.
  assert.doesNotMatch(adoption, /\*\*Framework and language\.\*\*|## Default picks for a web app|## Stack packs|Who can open the test site/);
  const bytes = Buffer.byteLength(adoption, "utf8");
  assert.ok(bytes < BEFORE_BYTES, `the adoption read (${bytes} B) is under ${BEFORE_BYTES} B`);
});

test("AC-1913133-1: WHEN the pick is Go or another area is missing THEN the alternate routes still land", () => {
  // A Go pick follows the No pack path, which is still there.
  const packs = text.slice(text.indexOf("## Stack packs"), text.indexOf(WRITE));
  assert.ok(packs.includes("- **No pack:** slice 0 sets up the same things by hand, following the check contract and `architecture.md`."));
  // Another missing area finds its step or its row: steps 1-14 each appear once, in order, inside Order (AC-344-1's slice).
  const order = text.slice(text.indexOf("## Order"), text.indexOf("\n## ", text.indexOf("## Order") + 1));
  inOrder(order, Array.from({ length: 14 }, (_, i) => `\n${i + 1}. **`), "Order");
  for (let n = 1; n <= 14; n++) assert.equal(order.match(new RegExp(`^ {0,3}${n}\\. \\*\\*`, "gm"))?.length, 1, `step ${n}`);
  assert.ok(text.includes("| Framework | TanStack Start (React, TypeScript) | Next.js, React Router (framework mode), SvelteKit |"));
  assert.ok(text.includes("**The TanStack defaults per area**"), "join's conventions.md still finds the TanStack defaults table");
});

test("AC-1913133-1: WHEN the file gains the jump THEN every destination it named before survives", () => {
  for (const dest of ["](../templates/architecture.md)", "](../../stack-tanstack-start/SKILL.md)", "](../../stack-monorepo-expo/SKILL.md)", "](../templates/)",
    "](https://github.com/jsmigendevelopment/onrails/tree/main/stacks/astro)", "stacks/python-fastapi/PACK.md", "`references/slice-0.md`",
    "node .agents/skills/name/scripts/setup-github.mjs --actions", "guide/app-conventions.md", "guide/environments.md", "docs/security-policy.md",
    ".agents/docs/pyramid/README.md", "stacks/tanstack-start-addons/", "`npx onrails add tanstack-start/<add-on>`", "`npx onrails add astro`",
    "stacks/<name>/PACK.md", "research/platform-packs.md", "docs/decisions.md", "#356", "#103", "decision 344-1", "(`ask`)"]) {
    assert.ok(text.includes(dest), dest);
  }
});
