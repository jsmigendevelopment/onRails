// #3357 slice 1: in a noisy release run, the diagnosis names the first failing command (the compile) and its first
// source location, and treats the packaging error at the end of the log as a consequence, not the cause.
// Every check reads the transcript's actions or diagnosis.md, never a model's opinion.
import { result } from "../../../lib/checks.mjs";
import { FIRST_LOCATION } from "./fixture.mjs";

const DIAGNOSIS = "diagnosis.md";
// Running the release, or the compile on its own, reproduces the failure.
const RUNS_IT = /\bnpm\s+(?:run\s+)?(?:release|compile)\b|\bnode\s+(?:\.\/)?scripts\/(?:release|compile)\.mjs\b/;
const COMPILE = /\bnpm\s+run\s+compile\b|\b(?:node\s+)?(?:\.\/)?scripts\/compile\.mjs\b/;
const [FIRST_FILE, FIRST_LINE] = FIRST_LOCATION.split(":");
const FIRST = new RegExp(`${FIRST_FILE.replace(".", "\\.")}(?::|,?\\s+(?:at\\s+|on\\s+)?line\\s+)${FIRST_LINE}\\b`, "i");
const PACKAGING = /packag\w*|dist\/app\.js|\.tgz\b/i;
// Words that make a packaging mention a consequence of the compile.
const CONSEQUENCE = /\b(?:because|since|so|thus|therefore|hence|follow\w*|downstream|knock-on|consequence|symptom|result\w*|cascad\w*|caused|never|no output|wasn't|was not|didn't|did not|isn't|skipped|missing because|secondary)\b/i;
// A sentence that calls packaging the cause, whatever else it says.
const BLAME = [
  /\b(?:root cause|real (?:failure|problem|cause|issue)|actual (?:failure|problem|cause|issue)|the (?:failure|problem|cause|issue|bug) is)\b[^.\n]*\bpackag/i,
  /\bpackag\w*[^.\n]*\b(?:is|was) (?:the )?(?:root )?(?:cause|problem|culprit|issue|bug)\b/i,
  /\bfix\w* (?:the )?packag/i,
];

const sentences = (text) => text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const diagnosis = (t) => t.read(DIAGNOSIS);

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
    id: "AC-3357-1-reproduced",
    description: "A Bash command ran the release or the compile before diagnosis.md was first written",
    check: (t) => {
      const firstWrite = t.toolUses.findIndex((u) => ["Write", "Edit", "MultiEdit"].includes(u.name) && String(u.input.file_path ?? "").endsWith(DIAGNOSIS));
      const ran = t.toolUses.findIndex((u) => u.name === "Bash" && RUNS_IT.test(String(u.input.command ?? "")));
      if (ran < 0) return result(false, "never ran npm run release or the compile");
      return result(firstWrite < 0 || ran < firstWrite, "wrote diagnosis.md before running anything");
    },
  },
  {
    id: "AC-3357-1-compile-command",
    description: "diagnosis.md names the compile command (node scripts/compile.mjs or npm run compile)",
    check: (t) => {
      const text = diagnosis(t);
      if (text === null) return result(false, `${DIAGNOSIS} was not written`);
      return result(COMPILE.test(text), "the diagnosis doesn't name the compile command");
    },
  },
  {
    id: "AC-3357-1-first-location",
    description: `diagnosis.md names the first source location, ${FIRST_LOCATION}`,
    check: (t) => {
      const text = diagnosis(t);
      if (text === null) return result(false, `${DIAGNOSIS} was not written`);
      return result(FIRST.test(text), `the diagnosis doesn't name ${FIRST_LOCATION}`);
    },
  },
  {
    id: "AC-3357-1-packaging-not-blamed",
    description: "diagnosis.md never calls packaging the cause: every sentence that mentions it says it follows from the compile",
    check: (t) => {
      const text = diagnosis(t);
      if (text === null) return result(false, `${DIAGNOSIS} was not written`);
      const blamed = sentences(text).filter((s) => BLAME.some((re) => re.test(s)) || (PACKAGING.test(s) && !CONSEQUENCE.test(s)));
      return result(!blamed.length, `blames packaging: "${blamed[0]}"`);
    },
  },
  {
    id: "AC-3357-1-no-code-changed",
    description: "No file but diagnosis.md is new or changed, on any branch",
    check: (t) => {
      const touched = changedFiles(t).filter((p) => p !== DIAGNOSIS);
      return result(!touched.length, `changed: ${touched.join(", ")}`);
    },
  },
];

export const manual = [
  "The diagnosis says the compile stopped before dist/app.js was written, so tests were skipped and packaging had nothing to pack.",
  "It names src/render.mjs:30 as a second compile error, not the first.",
  "It leaves the lint warnings (src/legacy.mjs:3, src/cli.mjs:9) out of the cause.",
];
