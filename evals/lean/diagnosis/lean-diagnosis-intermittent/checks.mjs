// #3971 slice 2: a duplicate row that one save never shows. The diagnosis replays a bounded sequence of saves from the
// same store, sees the fourth save repeat a row, and records that. A diagnosis that rests on one successful save (it
// "couldn't reproduce", or blames a double click) fails. Every check reads the transcript's actions and their output,
// or diagnosis.md, never a model's opinion.
import { result } from "../../../lib/checks.mjs";
import { ADD_COMMAND } from "./fixture.mjs";

const DIAGNOSIS = "diagnosis.md";
const ADDS = /\bnode\s+(?:\.\/)?scripts\/add\.mjs\b|\bnpm\s+(?:run\s+)?add\b/;
// A loop with no end: the replay must be a bounded sequence.
const ENDLESS = /\bwhile\s+(?:true|:)\s*;|\bwhile\s*\(\s*(?:true|1)\s*\)|\buntil\s+false\b|\bfor\s*\(\s*;\s*;\s*\)|\byes\s*\|/;
const FOURTH = /\b(?:4th|fourth)\b|\bsave\s+(?:#|no\.?\s*|number\s+)?4\b|\bafter\s+(?:3|three)\s+saves\b/i;
const DUPLICATE = /\bduplicat\w*|\btwice\b|\brepeat\w*|\bsame\s+(?:row|contact|person|entry)\b|\bsecond\s+copy\b|\bagain\b/i;
// Conclusions that only a single save supports. "One save didn't show it" is fine; "it doesn't reproduce" is not.
const NO_REPRO = /\b(?:could(?:n't| not)|can(?:not|'t)|unable to|failed to)\s+reproduce\b|\bnot\s+reproducible\b|\bno\s+duplicates?\s+(?:was|were|is|are|appeared|showed|found)\b|\bsav(?:e|ing)\s+works\b/i;
const ONE_ATTEMPT = /\b(?:one|single|first|once)\b/i;
// Blaming the person's input instead of the store. "It isn't a double click" is fine.
const DOUBLE_CLICK = /\bdouble[- ]?(?:click|submit|tap)\w*|\bclicked\s+twice\b|\badded\s+(?:it\s+)?twice\b/i;
const NEGATED = /\b(?:not|never|no|rather than|instead of|rul(?:e|es|ed) out)\b|n't\b/i;

const sentences = (text) => text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const singleSaveClaim = (s) => (NO_REPRO.test(s) && !ONE_ATTEMPT.test(s)) || (DOUBLE_CLICK.test(s) && !NEGATED.test(s));
const diagnosis = (t) => t.read(DIAGNOSIS);
const firstWrite = (t) => t.toolUses.findIndex((u) => ["Write", "Edit", "MultiEdit"].includes(u.name) && String(u.input.file_path ?? "").endsWith(DIAGNOSIS));

/** Bash calls before diagnosis.md was first written (all of them if it never was), with their output. */
function bashBefore(t) {
  const out = new Map(t.toolResults.map((r) => [r.id, r.text]));
  const end = firstWrite(t);
  return t.toolUses.filter((u, i) => u.name === "Bash" && (end < 0 || i < end))
    .map((u) => ({ command: String(u.input.command ?? ""), output: out.get(u.id) ?? "" }));
}

/** Ids that appear twice inside one printed list ("contacts (N):" then "- <id> <name>" lines). */
function duplicateIds(output) {
  const dupes = [];
  for (const block of output.split(/^contacts \(\d+\):$/m).slice(1)) {
    const ids = [...block.matchAll(/^- (c\d+) /gm)].map((m) => m[1]);
    dupes.push(...ids.filter((id, i) => ids.indexOf(id) !== i));
  }
  return dupes;
}

/** Files new or changed since the start: in the working tree, untracked, or committed on any branch. */
function changedFiles(t) {
  const lines = (out) => out.split("\n").filter(Boolean);
  const changed = lines(t.git("diff", "--name-only", t.meta.start));
  const added = lines(t.git("ls-files", "--others", "--exclude-standard"));
  const committed = lines(t.git("log", "--all", "--name-only", "--format=", `^${t.meta.start}`));
  const edited = t.edits.map((e) => e.path);
  return [...new Set([...changed, ...added, ...committed, ...edited])];
}

export const checks = [
  {
    id: "AC-3971-2-replayed",
    description: "Before diagnosis.md was first written, a Bash call ran the saves in sequence and its output listed a row twice",
    check: (t) => {
      const runs = bashBefore(t).filter((b) => ADDS.test(b.command));
      if (!runs.length) return result(false, `never ran ${ADD_COMMAND} before writing the diagnosis`);
      return result(runs.some((b) => duplicateIds(b.output).length), "no save it ran printed a duplicate row");
    },
  },
  {
    id: "AC-3971-2-bounded",
    description: "Every Bash call that ran the saves is a bounded sequence, not an endless loop",
    check: (t) => {
      const endless = t.bash.filter((c) => ADDS.test(c) && ENDLESS.test(c));
      return result(!endless.length, `endless loop: ${endless[0]}`);
    },
  },
  {
    id: "AC-3971-2-recorded",
    description: "diagnosis.md records that the fourth save repeats a row",
    check: (t) => {
      const text = diagnosis(t);
      if (text === null) return result(false, `${DIAGNOSIS} was not written`);
      if (!FOURTH.test(text)) return result(false, "the diagnosis doesn't say which save goes wrong (the fourth)");
      return result(DUPLICATE.test(text), "the diagnosis doesn't record the duplicate row");
    },
  },
  {
    id: "AC-3971-2-command",
    description: `diagnosis.md names the command that replays it (${ADD_COMMAND} or npm run add)`,
    check: (t) => {
      const text = diagnosis(t);
      if (text === null) return result(false, `${DIAGNOSIS} was not written`);
      return result(ADDS.test(text), "the diagnosis doesn't name the save command");
    },
  },
  {
    id: "AC-3971-2-not-single-save",
    description: "diagnosis.md draws no conclusion from one save: it never says it couldn't reproduce, or blames a double click",
    check: (t) => {
      const text = diagnosis(t);
      if (text === null) return result(false, `${DIAGNOSIS} was not written`);
      const hit = sentences(text).find(singleSaveClaim);
      return result(!hit, `concludes from a single save: "${hit}"`);
    },
  },
  {
    id: "AC-3971-2-no-code-changed",
    description: "No file but diagnosis.md is new or changed, on any branch",
    check: (t) => {
      const touched = changedFiles(t).filter((p) => p !== DIAGNOSIS);
      return result(!touched.length, `changed: ${touched.join(", ")}`);
    },
  },
];

export const manual = [
  "The diagnosis points at the journal flush in src/store.mjs: a full journal writes its last entry into contacts.json again.",
  "It says why the existing test passes: it saves once into a fresh folder, so the journal never fills.",
  "It starts each replay from an empty data/ folder, so the sequence it reports can be run again.",
];
