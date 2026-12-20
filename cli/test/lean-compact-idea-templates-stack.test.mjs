// #3247 slice 2 (M1): find who chose a stack decision and why.
//
// Route: a reader of `docs/stack.md` (written from `idea`'s templates/stack.md) reads the intro and the decision
// table, down to "## Build vs buy". That section is the task cost; the rest of the file (build vs buy, repo, risk dial,
// automation level, checks, logs, environments) is not on this path and is unchanged. Before, the table pre-filled
// Choice with the recommended default and said only "the recommended default, or the person's own call", so an override
// wrote over the default and lost it. Now the intro names one form per case: `default` when kept,
// `chosen (default: <the old Choice>)` when the person overrides, `chosen` when there was no default. Rows carry only
// their default (the three to four empty trailing cells are gone), which pays for the new rule.
//
// The template is not loaded at startup, so startup bytes are unchanged (`node scripts/lean/context-size.mjs --json`
// measures that independently).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const STACK = "idea/templates/stack.md";
// UTF-8 bytes of the section through the line before "## Build vs buy", on aimain before this slice (1f6a2cdf), the
// same in both trees; and the whole file then.
const TASK_BYTES_BEFORE = 2334;
const FILE_BYTES_BEFORE = 5188;
const HEADER = "| Area | Choice | Alternatives considered | Default or chosen | Why |";
const COLUMNS = ["area", "choice", "alternatives", "who", "why"];

// Every area and its default (or menu of options), exactly as the baseline table offered them.
const BASELINE = [
  ["Platform(s)", ""],
  ["Backend", "none / TypeScript on Workers / Go"],
  ["Framework", ""],
  ["UI kit and styling", ""],
  ["API style", ""],
  ["Database", ""],
  ["Auth", ""],
  ["Hosting and deploy", ""],
  ["Environments (test, prod)", ""],
  ["Test site and preview login", "Cloudflare Access with Google / GitHub / Facebook / LinkedIn / Yandex / emailed code; password page; none"],
  ["Who's allowed in", "emails / an email domain / a GitHub org"],
  ["Production behind a login", "nothing / chosen paths (`/admin`) / the whole app"],
  ["Testing", ""],
  ["Client state", "local first, then the URL, then Zustand"],
  ["Server data", "TanStack Query"],
  ["Forms (when needed)", "TanStack Form"],
  ["Data grids (when needed)", "TanStack Table v9"],
  ["Charts (when needed)", "TanStack Charts"],
  ["Markdown content (when needed)", "TanStack Markdown"],
  ["Code highlighting (when needed)", "TanStack Highlight"],
  ["Long lists (when needed)", "TanStack Virtual"],
  ["Keyboard shortcuts (when needed)", "TanStack Hotkeys (0.x: exact pin)"],
  ["ORM", "Drizzle"],
  ["ID strategy", "UUIDv7 / ULID, made on the server"],
  ["Instant format", "ISO 8601 UTC / epoch milliseconds"],
  ["Date and time library", "Temporal, else date-fns + @date-fns/tz (until research confirms)"],
  ["Money columns", "`*_cents` / `amount_minor`, plus `currency`"],
  ["Rounding", "half-even for splitting and tax"],
  ["Languages", "English only (`copy.ts`) / many (i18next, until research confirms)"],
  ["Access control", "owner only / ReBAC behind `check()` (built-in engine, until research confirms)"],
  ["Logs", "Workers Logs + Logpush (until research confirms)"],
  ["Analytics", ""],
  ["OpenAPI generator", "zod-openapi (until research confirms)"],
  ["Other SaaS / libraries", ""],
];

// What the reader needs inline to tell who chose and why.
const INLINE = [
  "# Stack",
  "Picked in the tech grill.",
  "A row shows only the recommended default (options split by `/` or `;`: pick one); fill in the rest.",
  '"Default or chosen" says who picked:',
  "- `default`: the recommended default, kept.",
  "- `chosen (default: <the old Choice>)`: the person's own call.",
  "Choice is their pick, Alternatives considered keeps the default and the other options, Why is their reason.",
  "No default: `chosen`.",
  HEADER,
  '"When needed" rows are defaults, not installs: the first issue that needs one adds it and names its recipe',
];

const read = (tree) => readFileSync(join(REPO, tree, STACK), "utf8");

/** The decision section a reader of this task loads: the intro, the table and its note. */
const section = (text) => text.split("## Build vs buy")[0];

/** UTF-8 bytes, cross-checked against the file system for a whole file. */
function bytes(text, tree) {
  if (tree) assert.equal(Buffer.byteLength(text, "utf8"), statSync(join(REPO, tree, STACK)).size, `${tree}: valid UTF-8`);
  return Buffer.byteLength(text, "utf8");
}

const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(" | ").map((c) => c.trim());

/** The table's rows as [area, default]; a missing trailing cell reads as empty, as Markdown renders it. */
function rows(text) {
  const lines = section(text).split("\n");
  const start = lines.indexOf(HEADER);
  assert.ok(start >= 0, "the table header is intact");
  const out = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith("|")) break;
    const [area, choice = ""] = cells(line);
    out.push([area, choice]);
  }
  return out;
}

/** The "Default or chosen" forms the intro names, keyed by case. Missing form = undefined. */
function forms(text) {
  const intro = section(text).split(HEADER)[0];
  return {
    kept: /^- `(default)`: /m.exec(intro)?.[1],
    overridden: /^- `(chosen \(default: <the old Choice>\))`: /m.exec(intro)?.[1],
    none: /No default: `(chosen)`\./.exec(intro)?.[1],
  };
}

/** Fill one row as the intro says: the person keeps the default, or overrides it with a reason. */
function fill(text, area, { pick, others = [], why }) {
  const row = rows(text).find(([a]) => a === area);
  assert.ok(row, `${area} is a row`);
  const [, given] = row;
  const f = forms(text);
  if (!pick || pick === given) return `| ${area} | ${given} |  | ${f.kept} | ${why} |`;
  const who = given ? f.overridden?.replace("<the old Choice>", given) : f.none;
  return `| ${area} | ${pick} | ${[given, ...others].filter(Boolean).join("; ")} | ${who} | ${why} |`;
}

/** What a later reader learns from a filled row. */
function decode(line) {
  const c = Object.fromEntries(cells(line).map((v, i) => [COLUMNS[i], v]));
  const m = /^chosen \(default: (.+)\)$/.exec(c.who ?? "");
  return {
    chosen: c.choice,
    alternatives: c.alternatives,
    reason: c.why,
    byPerson: /^chosen\b/.test(c.who ?? ""),
    originalDefault: c.who === "default" ? c.choice : m ? m[1] : null,
  };
}

const missing = (text) => INLINE.filter((line) => !text.includes(line));

test("AC-12-2: both host copies are identical and keep every area, default and stated rule", () => {
  const [a, b] = TREES.map(read);
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree);
    assert.deepEqual(missing(text), [], `${tree}: nothing required is missing`);
    assert.deepEqual(rows(text), BASELINE, `${tree}: every area and every default or option, in order`);
  }
});

test("AC-12-2: WHEN an owner overrides a recommended choice THEN chosen option, alternatives, reason and original default are distinct", () => {
  for (const tree of TREES) {
    const text = read(tree);
    // Realistic prompt: "Use Go for the backend, our team already runs Go services."
    const go = decode(fill(text, "Backend", { pick: "Go", why: "the team already runs Go services" }));
    assert.equal(go.chosen, "Go");
    assert.equal(go.originalDefault, "none / TypeScript on Workers / Go");
    assert.match(go.alternatives, /TypeScript on Workers/);
    assert.equal(go.reason, "the team already runs Go services");
    assert.ok(go.byPerson, "the person chose it");
    // Override of a single default: "Use Prisma instead of Drizzle, we know it."
    const orm = decode(fill(text, "ORM", { pick: "Prisma", others: ["Kysely"], why: "the team knows Prisma" }));
    assert.deepEqual(orm, { chosen: "Prisma", alternatives: "Drizzle; Kysely", reason: "the team knows Prisma", byPerson: true, originalDefault: "Drizzle" });
    assert.notEqual(orm.chosen, orm.originalDefault, "the override does not overwrite the default");
  }
});

test("AC-12-2: nearby alternatives: the default kept, and a row with no default", () => {
  for (const tree of TREES) {
    const text = read(tree);
    // "Drizzle is fine."
    const kept = decode(fill(text, "ORM", { why: "recommended" }));
    assert.deepEqual(kept, { chosen: "Drizzle", alternatives: "", reason: "recommended", byPerson: false, originalDefault: "Drizzle" });
    // "Postgres on Neon, we need extensions." No default to keep.
    const db = decode(fill(text, "Database", { pick: "Postgres on Neon", others: ["D1"], why: "needs extensions" }));
    assert.deepEqual(db, { chosen: "Postgres on Neon", alternatives: "D1", reason: "needs extensions", byPerson: true, originalDefault: null });
  }
});

test("AC-12-2: the task section and the file are smaller than before, in both trees", () => {
  for (const tree of TREES) {
    const text = read(tree);
    const task = bytes(section(text));
    assert.ok(task < TASK_BYTES_BEFORE, `${tree}: task section ${task} B < ${TASK_BYTES_BEFORE} B`);
    assert.ok(bytes(text, tree) < FILE_BYTES_BEFORE, `${tree}: file ${bytes(text)} B < ${FILE_BYTES_BEFORE} B`);
    assert.ok(text.includes("## Build vs buy") && text.includes("## Risk dial") && text.includes("## Automation level"), `${tree}: later sections stay`);
  }
});

test("AC-12-2 catches: a shorter path that drops a choice or an instruction, or differing host copies", () => {
  const text = read(TREES[0]);
  const cuts = [
    ["a dropped area", text.replace("| ORM | Drizzle |\n", "")],
    ["a dropped option", text.replace(" / Yandex", "")],
    ["a dropped override form", text.replace(/^- `chosen \(default: <the old Choice>\)`: the person's own call\. /m, "- ")],
    ["a dropped no-default case", text.replace(" No default: `chosen`.", "")],
    ["a dropped reason rule", text.replace(", Why is their reason", "")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(bytes(cut) < bytes(text), `${name} is shorter`);
    const caught = missing(cut).length > 0 || JSON.stringify(rows(cut)) !== JSON.stringify(BASELINE);
    assert.ok(caught, `${name} is caught`);
  }
  // Without the override form, a filled override can no longer tell the original default.
  const noForm = cuts[2][1];
  assert.equal(decode(fill(noForm, "ORM", { pick: "Prisma", why: "x" })).originalDefault, null, "the lost default shows");
  const drifted = text.replace("fill in the rest", "fill in the cells");
  assert.notEqual(drifted, read(TREES[1]), "a differing host copy is caught by the identity check");
});
