// #3245 slice 3 (M1): keep team access and import choices visible in a shorter internal-tool preset.
//
// Route (current instructions): `idea`'s references/grill.md, "Profile and presets", sends the grill to presets/README.md;
// its table picks one preset, and the reader loads only that `<preset>.md`, confirms its "Preloaded" answers and asks
// its "Still ask" questions. The README's row already says what the internal-tool preset is for ("A tool for one team or
// company"), so the preset no longer repeats it in a `**For:**` line, and the floor answers sit on one line. The Access
// login and allow list are marked provisional on the "Still ask" answers; every default, alternative and question stays.
//
// Task cost = README bytes + internal-tool.md. The README is untouched by this slice, so the task saves exactly the
// preset's cut. Neither file is loaded at startup, so startup bytes are unchanged (`node scripts/lean/context-size.mjs
// --json` measures that independently).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const README = "idea/presets/README.md";
const PRESET = "idea/presets/internal-tool.md";
// internal-tool.md's UTF-8 bytes on aimain before this slice (a07d6260), the same in both trees.
const BYTES_BEFORE = 1423;

// The defaults to confirm: each must sit under "Preloaded", with every alternative it offers.
const PRELOADED = [
  "Clerk auth (restricted to the company's email domain or an invite list), Sentry.",
  "no public sign-up, no billing",
  "roles (admin and member at least)",
  "an audit trail of who changed what",
  "search engines blocked (noindex)",
  "WCAG 2.2 AA",
  "Cloudflare Access in front of all of production, test and previews",
  "sign in with Google (or the company's work login) or a one-time PIN, allowed by the company's email domain",
  "`setup-cloudflare --protect access --protect-production all --logins google --allow-domain <company.com>`",
  "Production is on the always-stop list: dry run, the person's yes, then the real run with `--production-ok`.",
  "Clerk still signs people in to the app behind it",
  "sign-in, a data table with filters, a detail and edit view, roles and invites, an export",
  "access control is the risky lane. Scope every query to the signed-in user's organisation.",
];

// The login and allow-list defaults hold only until the owner answers "Still ask".
const PROVISIONAL = 'until the "Still ask" answers change it';

// The questions only the owner can answer: each must sit under "Still ask", never among the defaults.
const STILL_ASK = [
  "- Who's allowed in, and how: the company's email domain, a list of emails, or a GitHub org.",
  "Which login (Google by default; Microsoft Entra or another work login if the company uses one).",
  "- What data it reads or writes, and whether it already exists (an import, or an existing API).",
  "- Which actions need an approval or an undo.",
];

// Words that mark a question topic; none may be answered by a default.
const QUESTION_TOPICS = [/GitHub org/i, /Microsoft Entra/i, /\bimport\b/i, /existing API/i, /\bundo\b/i, /\bapproval\b/i];

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");

/** UTF-8 bytes of a kit file, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(read(tree, rel), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

/** The preset split into its two sections, or null for one that is missing its stable heading. */
function sections(text) {
  const pre = text.indexOf("\n## Preloaded (confirm, don't ask)\n");
  const ask = text.indexOf("\n## Still ask\n");
  if (pre < 0 || ask < 0 || ask < pre) return null;
  return { preloaded: text.slice(pre, ask), stillAsk: text.slice(ask) };
}

/** What a preset text is missing or misplaces for the task; empty means a reader can act on it. */
function problems(text) {
  const s = sections(text);
  if (!s) return ["a stable heading"];
  const out = [];
  if (!text.startsWith("# Preset: Internal tool\n")) out.push("the title");
  for (const line of PRELOADED) if (!s.preloaded.includes(line)) out.push(`default: ${line}`);
  if (!s.preloaded.includes(PROVISIONAL)) out.push("the login defaults marked provisional");
  for (const line of STILL_ASK) if (!s.stillAsk.includes(line)) out.push(`question: ${line}`);
  for (const re of QUESTION_TOPICS) if (re.test(s.preloaded)) out.push(`a question answered as a default: ${re}`);
  return out;
}

/** What a reader does for a team: which choices it confirms as defaults, and which it must still ask the owner. */
function plan(text, { imports }) {
  const s = sections(text);
  if (!s) return null;
  const ask = s.stillAsk.split("\n").filter((l) => l.startsWith("- "));
  const find = (re) => ask.find((l) => re.test(l)) ?? null;
  return {
    loginDefault: s.preloaded.includes(PROVISIONAL) && /sign in with Google/.test(s.preloaded) ? "provisional" : "fixed",
    access: find(/Who's allowed in.*email domain.*list of emails.*GitHub org/),
    login: find(/Which login.*Google by default.*Microsoft Entra/),
    source: imports ? find(/already exists \(an import, or an existing API\)/) : find(/What data it reads or writes/),
    undo: find(/approval or an undo/),
  };
}

// A realistic prompt and a nearby alternative: one team brings records from a spreadsheet, the other starts empty.
const CASES = [
  { prompt: "Our 12-person ops team tracks vendor contracts in a Google Sheet; move them into a tool with roles", imports: true },
  { prompt: "A new tool for the same ops team to log vendor calls from scratch, no existing data", imports: false },
];

test("AC-12-3: WHEN an existing team imports records THEN the login defaults remain provisional and access, source and undo choices stay explicit", () => {
  const [a, b] = TREES.map((tree) => read(tree, PRESET));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, PRESET);
    assert.deepEqual(problems(text), [], `${tree}: nothing required is missing or misplaced`);
    for (const { prompt, imports } of CASES) {
      const p = plan(text, { imports });
      assert.equal(p.loginDefault, "provisional", `${tree} "${prompt}": the Google login and domain are provisional`);
      for (const k of ["access", "login", "source", "undo"]) assert.ok(p[k], `${tree} "${prompt}": still asks the ${k} choice`);
      if (imports) assert.match(p.source, /an import/, `${tree} "${prompt}": the import source is an explicit question`);
    }
    // The README route still picks this preset and says what it is for, which the preset no longer repeats.
    assert.match(read(tree, README), /^\| `internal-tool` \| A tool for one team or company: sign-in, roles, data tables, no billing \|$/m);
  }
});

test("AC-12-3: the task reads fewer bytes than before; startup is not part of the cost", () => {
  for (const tree of TREES) {
    const after = bytes(tree, PRESET);
    assert.ok(after < BYTES_BEFORE, `${tree}: internal-tool.md ${after} B < ${BYTES_BEFORE} B`);
    const readme = bytes(tree, README);
    assert.ok(readme + after < readme + BYTES_BEFORE, `${tree}: task ${readme + after} B < ${readme + BYTES_BEFORE} B`);
  }
});

test("AC-12-3 catches: a shorter preset that drops a choice or instruction, moves a question into the defaults, or differing host copies", () => {
  const text = read(TREES[0], PRESET);
  const cuts = [
    ["a dropped provisional marker", text.replace(`, ${PROVISIONAL}:`, ":")],
    ["a dropped one-time PIN", text.replace(" or a one-time PIN", "")],
    ["a dropped production stop", text.replace(" Production is on the always-stop list: dry run, the person's yes, then the real run with `--production-ok`.", "")],
    ["a dropped audit trail", text.replace("; an audit trail of who changed what", "")],
    ["a dropped GitHub-org alternative", text.replace(", or a GitHub org", "")],
    ["a dropped Entra alternative", text.replace("; Microsoft Entra or another work login if the company uses one", "")],
    ["a dropped import question", text.replace(" (an import, or an existing API)", "")],
    ["a dropped undo question", text.replace("- Which actions need an approval or an undo.\n", "")],
    ["a dropped heading", text.replace("## Still ask\n", "")],
    ["the source turned into a default", text.replace("- What data it reads or writes, and whether it already exists (an import, or an existing API).\n", "").replace("- **Risk:**", "- **Data:** an import from a spreadsheet.\n- **Risk:**")],
  ];
  for (const [name, cut] of cuts) {
    assert.notEqual(cut, text, `${name} changes the text`);
    assert.notDeepEqual(problems(cut), [], `${name} is caught`);
  }
  assert.equal(plan(cuts[0][1], { imports: true }).loginDefault, "fixed", "without the marker the login reads as fixed");
  assert.equal(plan(cuts[6][1], { imports: true }).source, null, "without the import question an importing team gets no source question");
  const drifted = text.replace("a GitHub org", "a GitLab group");
  assert.notEqual(drifted, read(TREES[1], PRESET), "a differing host copy is caught by the identity check");
});
