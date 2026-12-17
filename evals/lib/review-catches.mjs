// Shared by the review-catches harvest and runner (#2085): the case format, the scoring and the report.
// A case is a folder: case.json, defect.diff (the head's change) and control.diff (a clean change from the same area).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** Where the held-out cases live. Never inside a synced skill folder, so no builder or reviewer reads them. */
export const CASES_DIR = "evals/review-catches/cases";

/** Splits `model:effort` into its parts, or returns null when either is missing. */
export function parseRoute(text) {
  const [model, effort, ...rest] = String(text ?? "").split(":");
  return model && effort && !rest.length ? { model, effort } : null;
}

/** Loads every case in dir, sorted by id. A case with a missing file or field throws, so a bad set never scores. */
export function loadCases(dir = CASES_DIR) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const root = join(dir, entry.name);
      const meta = JSON.parse(readFileSync(join(root, "case.json"), "utf8"));
      for (const key of ["id", "base", "file", "line", "finding"]) if (meta[key] === undefined) throw new Error(`${root}/case.json has no ${key}`);
      return { ...meta, defect: readFileSync(join(root, "defect.diff"), "utf8"), control: readFileSync(join(root, "control.diff"), "utf8") };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** Every `path:line` a reviewer's output names, as `{ file, line }`. A leading `./` or `a/`/`b/` is dropped. */
export function namedLocations(output) {
  const found = [];
  for (const match of String(output).matchAll(/([\w@./-]+\.[A-Za-z0-9]+):(\d+)/g)) {
    found.push({ file: match[1].replace(/^(\.\/|[ab]\/)/, ""), line: Number(match[2]) });
  }
  return found;
}

/** Caught when the output names the planted defect's file and line. */
export function scoreDefect(output, planted) {
  const hit = namedLocations(output).some((at) => at.file === planted.file && at.line === planted.line);
  return hit ? "caught" : "missed";
}

/** On the clean control, any file:line the reviewer raises is a false alarm. */
export function scoreControl(output) {
  return namedLocations(output).length ? "false-alarm" : "clean";
}

/** The markdown report: the run's model and effort, then one row per case. */
export function renderReport({ route, results }) {
  const count = (key, value) => results.filter((r) => r[key] === value).length;
  const defectErrors = count("defect", "error");
  const controlErrors = count("control", "error");
  const lines = [
    `# Review catches: ${route.model} at ${route.effort} effort`,
    "",
    `Caught ${count("defect", "caught")} of ${results.length - defectErrors}; false alarms on ${count("control", "false-alarm")} of ${results.length - controlErrors} controls.`,
    "",
    ...(defectErrors || controlErrors ? [`Unscored reviewer runs: ${defectErrors} defect, ${controlErrors} control.`, ""] : []),
    "| Case | Defect | Control |",
    "|---|---|---|",
    ...results.map((r) => `| ${r.id} | ${r.defect} | ${r.control} |`),
  ];
  return lines.join("\n") + "\n";
}
