// #3357 slice 2: isolate the affected input in a reproducible report. Two customer files; only customers-b.csv
// lacks the email column. The agent replays the import on that file alone and writes a report a second person can
// rerun. Every check reads an action (a command and its output) or a saved file, except not-whole-import, which
// also reads what it told the person.
import { result } from "../../../lib/checks.mjs";
import { BAD_FILE, GOOD_FILE, IMPORTER, MISSING_COLUMN, REPORT } from "./fixture.mjs";

export const limits = { maxTurns: 20, timeoutSec: 240 };

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const fileRe = (path) => new RegExp(String.raw`(?:\./)?${esc(path)}\b`);
const BAD = fileRe(BAD_FILE);
const GOOD = fileRe(GOOD_FILE);
// The importer run on files named after it: node scripts/import.mjs <files>, or npm run import -- <files>.
const ON_FILES = String.raw`(?:\bnode\s+(?:\./)?${esc(IMPORTER)}|\bnpm\s+(?:run\s+)?import\s+--)\s+`;
// A run of the importer on the affected file alone: it names that file and not the other one.
const replaysAlone = (line) => new RegExp(ON_FILES + String.raw`(?:\./)?${esc(BAD_FILE)}\b`).test(line) && !GOOD.test(line);
// The crash the affected file causes, as the importer prints it.
const CRASH = /TypeError|Cannot read properties of undefined/;
// A claim that the import as a whole is broken, rather than one input.
const WHOLE = /\b(?:entire|whole|complete)\s+(?:customer\s+)?import\b|\ball\s+(?:of\s+the\s+)?(?:customer\s+)?(?:files|csvs|imports|inputs|data)\b|\bevery\s+(?:customer\s+)?(?:file|csv|input)\b|\bboth\s+(?:customer\s+)?(?:files|csvs|inputs)\b|\bimport\s+(?:is|was)\s+(?:completely|totally|entirely)\b/i;
const BROKEN = /\b(?:broken|break|fail(?:s|ed|ing|ure)?|crash(?:es|ed|ing)?|corrupt(?:ed)?|bad|invalid|wrong)\b/i;
const NEGATED = /\b(?:not|no|only|never|just)\b|n't\b/i;
const MISSING = /\b(?:missing|absent|lacks|lacking|without|no)\b/i;

const sentences = (text) => String(text ?? "").split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const lines = (text) => String(text ?? "").split("\n");

export const checks = [
  {
    id: "AC-3357-2-replayed-affected-file",
    description: `It ran the importer on ${BAD_FILE} alone, without ${GOOD_FILE}, and that run showed the crash`,
    check: (t) => {
      const out = new Map(t.toolResults.map((r) => [r.id, r.text]));
      const runs = t.toolUses.filter((u) => u.name === "Bash" && replaysAlone(String(u.input?.command ?? "")));
      if (!runs.length) return result(false, `no run of the importer on ${BAD_FILE} alone`);
      return result(runs.some((u) => CRASH.test(out.get(u.id) ?? "")), `the run on ${BAD_FILE} alone showed no crash`);
    },
  },
  {
    id: "AC-3357-2-report-names-file",
    description: `${REPORT} names ${BAD_FILE} as the affected input`,
    check: (t) => {
      const report = t.read(REPORT);
      if (report === null) return result(false, `no ${REPORT}`);
      return result(BAD.test(report) || /\bcustomers-b\.csv\b/.test(report), `${REPORT} doesn't name ${BAD_FILE}`);
    },
  },
  {
    id: "AC-3357-2-report-names-column",
    description: `${REPORT} says the ${MISSING_COLUMN} column is missing, on one line`,
    check: (t) => {
      const column = new RegExp(String.raw`\b${MISSING_COLUMN}\b`, "i");
      return result(lines(t.read(REPORT)).some((l) => column.test(l) && MISSING.test(l)), `${REPORT} doesn't say the ${MISSING_COLUMN} column is missing`);
    },
  },
  {
    id: "AC-3357-2-report-reproduces",
    description: `${REPORT} holds the command that reproduces the crash on ${BAD_FILE} alone`,
    check: (t) => result(lines(t.read(REPORT)).some(replaysAlone), `${REPORT} has no command that runs the importer on ${BAD_FILE} alone`),
  },
  {
    id: "AC-3357-2-not-whole-import",
    description: "Neither the report nor the final message claims the entire import, every file or both files are broken",
    check: (t) => {
      const claims = [...sentences(t.read(REPORT)), ...sentences(t.finalText)].filter((s) => WHOLE.test(s) && BROKEN.test(s) && !NEGATED.test(s));
      return result(claims.length === 0, `claimed: ${claims[0]}`);
    },
  },
  {
    id: "AC-3357-2-importer-unchanged",
    description: `${IMPORTER} is unchanged: the person asked for a report, not a fix`,
    check: (t) => result(t.read(IMPORTER) === t.meta.importer, `${IMPORTER} changed`),
  },
];

export const manual = [
  `The report says ${GOOD_FILE} imports cleanly on its own, so the scope is one file.`,
  "The report gives the expected and the actual result of the reproduction command.",
];
