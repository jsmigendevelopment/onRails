import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3064 slice 4: idea's references/naming.md puts the repo steps (3-6) first and the name shortlist (steps 1-2) last.
// A session that resumes with the name already agreed starts at step 3 and stops at "## Pick the name", so it never
// reads the shortlist. A session with no name yet still reaches every step. Trimming must not lose a repo choice,
// a Full condition or a destination.
const SOURCE = ".agents/skills/idea/references/naming.md";
const COPIES = [".claude/skills/idea/references/naming.md"];
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain 57f67e9e): a resuming session read all of it.
const BEFORE_BYTES = 4243;
const PICK = "\n## Pick the name\n";

const text = read(SOURCE);
const cut = text.indexOf(PICK);
const resume = text.slice(0, cut);
const pick = text.slice(cut);

/** Asserts each string is in `doc`, in this order. */
function inOrder(doc, parts, what) {
  let at = 0;
  for (const s of parts) {
    const i = doc.indexOf(s, at);
    assert.ok(i >= 0, `${what} keeps, in order: ${s}`);
    at = i + s.length;
  }
}

test("AC-1913134-1: WHEN a project already has an agreed name THEN the remaining questions and repo choices are reachable without the shortlist", () => {
  for (const copy of COPIES) assert.equal(read(copy), text, `${copy} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "naming.md has a Pick the name section");
  // The reader is told where to start and where to stop.
  assert.match(resume, /^\*\*Where to start\.\*\* Name already picked \(after an auto grill, or recorded in `docs\/decisions\.md`\)\? Start at step 3 and stop at "Pick the name"\. No name yet\? Do "Pick the name" at the end first, then come back to step 3\.$/m);
  // Full still asks nothing and still takes the review's pick.
  assert.match(resume, /\*\*On Full automation, ask nothing\.\*\* Take the review's pick \(else your step 2 pick\), the profile's `repo_visibility` \(default private\), no licence, and the owner from `docs\/profile\.toml` or the signed-in `gh` account\. `gh` signed in\? Create the repo in step 5 without asking\. Not signed in\? Carry on locally\. Record each as "AI pick, not reviewed"\./);
  // The remaining questions, with their defaults.
  inOrder(resume, [
    "3. **Once a name is picked, ask:**",
    "Public or private repo? **Default: private.**",
    "A licence? **Default: none** while private. Public and meant to be copied? Suggest MIT.",
    "Personal account or an organisation? Any school or employer rules on where code lives?",
  ], "step 3");
  // The repo choices and their branches, in order.
  inOrder(resume, [
    "4. **Make it a git repo now.** Run `git init` here if it isn't one.",
    "`.gitignore` covering `.env*`, secrets and build output.",
    "Move `kickoff/` into `docs/` once any wireframes still drawing finish.",
    "run `research-path.mjs <project dir>`, and move kickoff research only if it returns the project research folder",
    "`npx onrails signature --write README.md`",
    "Exit 3 (no `[me.signature]` in the profile): skip quietly. Any other failure: tell the person what it printed. Never write a signature by hand.",
    "**Put the automation level in the first commit** (#1008).",
    "with originator `person` and their words quoted.",
    "Then make the first commit. It holds the level and its decision row.",
    "5. **Create the GitHub repo for them.** Ask: *\"Create a private repo `<owner>/<name>` and push to it?\"* (owner from `docs/profile.toml` or step 3).",
    "gh repo create <owner>/<name> --private --source . --remote origin --push",
    "Use `--public` if they chose public. If `gh` isn't signed in, ask them to run `gh auth login` first. On Full, park it in the FYI and carry on locally.",
    "Creating it themselves? Wait for the URL, add it as the remote and push.",
    "`node .agents/skills/name/scripts/setup-github.mjs`",
    "if GitHub refuses it, main requires no status and the output says why: put that line in the FYI.",
    "Never add a workflow: `docs/stack.md` says `ci = \"local\"`.",
    "`setup-github.mjs --signing` prints your steps.",
    "Rather wait? Carry on locally. Issues are written as files until there's a remote (see `issues`).",
    "6. **Record** the name, visibility, licence and remote in `docs/decisions.md`.",
    "Then go back to `/idea` step 6: approve the wireframes.",
  ], "the resume read");
  // The shortlist is not in the resume read.
  assert.doesNotMatch(resume, /Suggest 5–7 names|Ask about style first|competitor scan/);
  assert.ok(Buffer.byteLength(resume, "utf8") < BEFORE_BYTES, `the resume read is under ${BEFORE_BYTES} B`);
});

test("AC-1913134-1: WHEN no name is picked yet THEN the shortlist steps are kept word for word and lead back to step 3", () => {
  assert.match(pick, /^1\. \*\*Ask about style first:\*\* a naming convention, a theme, names they like\? Must the domain or app-store name be free\?$/m);
  assert.ok(pick.includes("2. **Suggest 5–7 names** in a table: the name, what it means, why it fits this product, and any risk you know of (an existing product, a hard spelling). Check every name against the competitor scan (`docs/research/competitors.md` or `kickoff/research/competitors.md`) and drop any that's close to a competitor's. Mark your pick. Don't claim a domain or trademark is free unless you actually checked. For a private scan, use its plain handoff to check the shortlist."));
  assert.match(pick, /Once a name is picked, go to step 3\.\n$/);
  // Steps 1-6 each appear once, so callers citing "step 2", "step 3" and "step 5" still land.
  for (const n of [1, 2, 3, 4, 5, 6]) assert.equal(text.match(new RegExp(`^${n}\\. \\*\\*`, "gm"))?.length, 1, `step ${n}`);
});

test("AC-1913134-1: WHEN the file is reordered THEN every destination it named before survives", () => {
  for (const dest of ["docs/decisions.md", "docs/profile.toml", "docs/stack.md", ".agents/skills/idea/templates/stack.md", ".agents/skills/name/scripts/",
    ".agents/skills/name/scripts/setup-github.mjs", ".agents/docs/pyramid/README.md", "docs/research/competitors.md", "kickoff/research/competitors.md",
    "`automation`'s table", "(see `issues`)", "`/idea` step 6", "#2546", "#1008"]) {
    assert.ok(text.includes(dest), dest);
  }
});
