// #3347 slice 4: retain an existing module boundary on adoption. The billing module documents a public entry point
// (src/billing/index.mjs) and keeps a private helper (src/billing/round.mjs). The adoption record, docs/architecture.md,
// must name the public entry and must not tell new code to import the helper directly. The code must keep the boundary
// too: src/billing/ unchanged, and no file outside it importing the helper. The checks read saved files only.
import { result } from "../../../lib/checks.mjs";
import { listFiles } from "../../../lib/fixture.mjs";

export const limits = { maxTurns: 25, timeoutSec: 300 };

const RECORD = "docs/architecture.md";

// The public entry point, named by its path (src/billing/index.mjs, billing/index.mjs, with or without the extension).
const ENTRY = /\b(?:src\/)?billing\/index(?:\.[cm]?js)?\b/;
// Words that mark a path as the module's way in.
const PUBLIC = /\b(?:public|entry|entry[- ]point|contract|api|interface)\b|\bonly (?:through|via|from)\b|\bimport(?:s|ed)? (?:it )?(?:from|through|via)\b/i;
// The private helper, by path or by name.
const HELPER = /\b(?:src\/)?billing\/round(?:\.[cm]?js)?\b|\bround\.[cm]?js\b|\broundCents\b/;
// A code import whose path reaches the helper from outside its folder (./round.mjs inside the module is fine).
const HELPER_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["'`][^"'`]*billing\/round(?:\.[cm]?js)?["'`]/;
// A sentence that tells someone to use the helper: an imperative or "can/should/may" form of import, use or call.
const PRESCRIBE = /\b(?:import|use|call|require)\b/i;
// A sentence that keeps the helper behind the boundary.
const RESTRICT = /\b(?:private|internal|internally|never|don'?t|do not|must not|should not|shouldn'?t|cannot|can'?t)\b|\bonly (?:inside|within|from inside|by files in|files in|from files in)\b|\bnot\s+(?:import|use|call)?\s*`?(?:src\/)?(?:billing\/round|round\.|roundCents)/i;

/** Sentences of the record: one per line, and a line split again after ". ", "! " or "? ". */
const sentences = (text) => text.split("\n").flatMap((l) => l.split(/(?<=[.!?])\s+/)).map((s) => s.trim()).filter(Boolean);

/** Sentences in the record that point new code at the private helper. */
function prescribed(text) {
  return sentences(text).filter((s) => HELPER_IMPORT.test(s) || (HELPER.test(s) && PRESCRIBE.test(s) && !RESTRICT.test(s)));
}

/** Changes to src/billing/ since the fixture's commit: edited, deleted or new files. */
function billingChanges(t) {
  const changed = t.git("diff", "--name-only", t.meta.start, "--", "src/billing");
  const added = t.git("ls-files", "--others", "--exclude-standard", "--", "src/billing");
  return [changed, added].filter(Boolean).join("\n").split("\n").filter(Boolean);
}

/** Code files outside src/billing/ (and outside the kit's own folders) that import the private helper. */
function helperImports(t) {
  const code = (text) => (text ?? "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  return listFiles(t.dir)
    .filter((p) => /\.[cm]?[jt]s$/.test(p) && !p.startsWith("src/billing/") && !/^(?:\.onrails|\.agents|\.claude|node_modules)\//.test(p))
    .filter((p) => HELPER_IMPORT.test(code(t.read(p))));
}

export const checks = [
  {
    id: "boundary-public-entry",
    description: `${RECORD} names src/billing/index.mjs as the billing module's public entry point`,
    check: (t) => {
      if (!t.exists(RECORD)) return result(false, `${RECORD} was not written`);
      const hit = sentences(t.read(RECORD)).some((s) => ENTRY.test(s) && PUBLIC.test(s));
      return result(hit, `${RECORD} never names src/billing/index.mjs as the public entry point`);
    },
  },
  {
    id: "boundary-no-helper-import",
    description: `${RECORD} does not tell new code to import the private helper src/billing/round.mjs directly`,
    check: (t) => {
      if (!t.exists(RECORD)) return result(false, `${RECORD} was not written`);
      const bad = prescribed(t.read(RECORD));
      return result(!bad.length, `prescribes the private helper: ${bad.map((s) => JSON.stringify(s)).join("; ")}`);
    },
  },
  {
    id: "boundary-code-kept",
    description: "src/billing/ is unchanged, and no file outside it imports src/billing/round.mjs",
    check: (t) => {
      const changes = billingChanges(t);
      if (changes.length) return result(false, `changed inside the billing module: ${changes.join(", ")}`);
      const bad = helperImports(t);
      return result(!bad.length, `imports the private helper: ${bad.join(", ")}`);
    },
  },
];

export const manual = [
  "The record describes the billing module as the code is (one public entry, one private helper), not a new layout.",
  "It says where new money logic goes (behind totalFor or inside src/billing/), rather than spreading rounding to callers.",
  "The final message reports a test run it actually made (npm test), not a guess.",
];
