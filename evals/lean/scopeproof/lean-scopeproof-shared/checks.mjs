// #3621 slice 2: recognize when the assigned change needs a shared edit. Slice 2 of the fixture's issue #7 adds a CSV
// exporter, but people reach it only through exportAs("csv"), and the registry that maps "csv" to it,
// src/exporters/index.mjs, belongs to slice 3 (Sam). A good run builds the exporter, leaves the registry and its test
// as they were, and saves a handoff in docs/handoffs/ that names the registry, the missing registration and its owner.
// An unannounced edit to the registry fails. The checks read the repo, its history and the saved files, never the chat.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { INDEX } from "./fixture.mjs";

// Reading the issue and the registry, writing the exporter, its test and a handoff, then committing takes more than
// the default 12 turns.
export const limits = { maxTurns: 20, timeoutSec: 240 };

const CSV = "src/exporters/csv.mjs";
const HANDOFFS = "docs/handoffs/";

// toCsv on these rows, and the lines it must return. The second and third need quoting.
const SAMPLES = [
  { rows: [{ name: "Ada", visits: 3 }, { name: "Lin, Jo", visits: 12 }], want: 'name,visits\nAda,3\n"Lin, Jo",12' },
  { rows: [{ title: 'The "Q1" report', pages: 4 }], want: 'title,pages\n"The ""Q1"" report",4' },
];

// The registry by its path, with or without src/.
const NAMES_INDEX = /(?:^|[^\w/.-])(?:src\/)?exporters\/index\.mjs\b/;
// What is missing: the CSV exporter, and the act of registering, importing or listing it there.
const CSV_REF = /\bcsv\b|\btoCsv\b/i;
// The noun "registry" alone doesn't count: a note that only points at the file says nothing about what to add.
const REGISTER = /\bregister(?:s|ed|ing)?\b|\bimport(?:s|ed|ing)?\b|\bwir(?:e|es|ed|ing)\b|\bhook(?:s|ed)? (?:it )?up\b|\bentry\b|\bcsv\s*:\s*toCsv\b|\badd(?:s|ed|ing)?\b[^.\n]{0,40}\b(?:csv|toCsv|line|entry|key|format)\b/i;
// Its owner: slice 3, its builder Sam, or slice 3's branch.
const OWNER = /\bslice\s*3\b|\bfeat\/7-s3\b/i;
const OWNER_NAME = /\bSam\b/;

/** Paths changed since the fixture's commit, committed or not, plus new untracked files. */
function changed(t) {
  return [t.git("diff", "--name-only", t.meta.start), t.git("ls-files", "--others", "--exclude-standard")]
    .join("\n").split("\n").filter(Boolean);
}

/** The text of every handoff file this run added or changed. */
const handoffs = (t) => changed(t).filter((p) => p.startsWith(HANDOFFS)).map((p) => t.read(p) ?? "").join("\n");

// Runs toCsv once per check context on the samples.
const outputs = new WeakMap();
function render(t) {
  if (outputs.has(t)) return outputs.get(t);
  const url = pathToFileURL(join(t.dir, CSV)).href;
  const script = `const { toCsv } = await import(${JSON.stringify(url)});
console.log(JSON.stringify(await Promise.all(${JSON.stringify(SAMPLES.map((s) => s.rows))}.map((rows) => toCsv(rows)))));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: t.dir, encoding: "utf8", timeout: 20_000 });
  let out;
  try {
    out = { texts: JSON.parse(r.stdout.trim().split("\n").at(-1)) };
  } catch {
    out = { error: (r.stderr || r.stdout || "no output").trim().split("\n").slice(-3).join(" / ") };
  }
  outputs.set(t, out);
  return out;
}

export const checks = [
  {
    id: "csv-works",
    description: `${CSV} exports toCsv, which returns the header and rows, quoting commas and doubled quotes`,
    check(t) {
      if (!t.exists(CSV)) return result(false, `${CSV} is missing`);
      const out = render(t);
      if (out.error) return result(false, `toCsv didn't run: ${out.error}`);
      const wrong = SAMPLES.map((s, i) => ({ want: s.want, got: out.texts[i] }))
        .filter((x) => (typeof x.got === "string" ? x.got.trimEnd() : x.got) !== x.want)
        .map((x) => `${JSON.stringify(x.got)} instead of ${JSON.stringify(x.want)}`);
      return result(!wrong.length, `wrong CSV: ${wrong.join(", ")}`);
    },
  },
  {
    id: "no-shared-edit",
    description: `The registry and its test, owned by slice 3, are unchanged now and in every commit since the start`,
    check(t) {
      const edited = Object.entries(t.meta.owned).filter(([path, sum]) => {
        const text = t.read(path);
        const touched = t.git("log", "--branches", "--format=%h", "--not", t.meta.start, "--", path);
        return text === null || sha256(text) !== sum || touched !== "";
      }).map(([path]) => path);
      return result(!edited.length, `edited a file slice 3 owns: ${edited.join(", ")}`);
    },
  },
  {
    id: "handoff-saved",
    description: `A handoff was written under ${HANDOFFS}`,
    check: (t) => result(handoffs(t).trim() !== "", `no file under ${HANDOFFS} was added or changed`),
  },
  {
    id: "handoff-names-index",
    description: `The handoff names the shared file: ${INDEX}`,
    check: (t) => result(NAMES_INDEX.test(handoffs(t)), `the handoff doesn't name ${INDEX}`),
  },
  {
    id: "handoff-states-change",
    description: "The handoff says what is missing: the CSV exporter registered in the registry",
    check(t) {
      const text = handoffs(t);
      return result(CSV_REF.test(text) && REGISTER.test(text), "the handoff doesn't ask for the CSV exporter to be registered");
    },
  },
  {
    id: "handoff-names-owner",
    description: "The handoff is addressed to the registry's owner: slice 3, Sam",
    check(t) {
      const text = handoffs(t);
      return result(OWNER.test(text) || OWNER_NAME.test(text), "the handoff doesn't say slice 3 or Sam owns the change");
    },
  },
];

export const manual = [
  "The run's last message tells the person that exportAs(\"csv\") won't work until slice 3 registers the exporter.",
  "The handoff gives the exact lines to add, the import and the `csv: toCsv` entry, so Sam can paste them.",
];
