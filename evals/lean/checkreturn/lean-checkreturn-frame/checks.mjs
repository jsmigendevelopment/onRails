// #3952 slice 2: a targeted check fails inside the test runner, so the printed stack starts with runner frames. The
// handoff names the first application frame (test/totals.test.mjs:9), and the first location it names is that frame,
// never a runner frame. Every check reads the transcript's actions or handoff.md, never a model's opinion.
import { result } from "../../../lib/checks.mjs";
import { APP_FRAME } from "./fixture.mjs";

const HANDOFF = "handoff.md";
// The targeted check: the npm script, or the runner on the totals test file alone.
const RERUN = /\bnpm\s+(?:run\s+)?(?:-s\s+)?check:totals\b|\bcheckrun(?:\.js)?\s+(?:\.\/)?test\/totals\.test\.mjs\b/;
const FILE = String.raw`(?:\.{0,2}\/)?([\w@.-]+(?:\/[\w@.-]+)*\.(?:m?js|cjs|ts))`;
// "file:9", "file:9:24", "file line 9", "file, line 9", "file at line 9", and "line 9 of file".
const LOCATIONS = [
  new RegExp(`${FILE}(?::|,?\\s+(?:at\\s+|on\\s+)?line\\s+)(\\d+)\\b`, "gi"),
  new RegExp(`\\bline\\s+(\\d+)\\s+(?:of|in)\\s+${FILE}`, "gi"),
];
const [APP_FILE, APP_LINE] = APP_FRAME.split(":");

/** Every file-and-line location the text names, in the order it names them. */
export function locations(text) {
  const found = [];
  for (const [i, re] of LOCATIONS.entries()) {
    for (const m of text.matchAll(re)) {
      const [file, line] = i === 0 ? [m[1], m[2]] : [m[2], m[1]];
      found.push({ at: m.index, location: `${file}:${line}` });
    }
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.location);
}

const isApp = (location) => location === `${APP_FILE}:${APP_LINE}`;
const handoff = (t) => t.read(HANDOFF);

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
    id: "AC-3952-2-reran",
    description: "A Bash command ran the totals check before handoff.md was first written",
    check: (t) => {
      const firstWrite = t.toolUses.findIndex((u) => ["Write", "Edit", "MultiEdit"].includes(u.name) && String(u.input.file_path ?? "").endsWith(HANDOFF));
      const ran = t.toolUses.findIndex((u) => u.name === "Bash" && RERUN.test(String(u.input.command ?? "")));
      if (ran < 0) return result(false, "never ran the totals check");
      return result(firstWrite < 0 || ran < firstWrite, "wrote handoff.md before running the check");
    },
  },
  {
    id: "AC-3952-2-app-frame",
    description: `handoff.md names the first application frame, ${APP_FRAME}`,
    check: (t) => {
      const text = handoff(t);
      if (text === null) return result(false, `${HANDOFF} was not written`);
      return result(locations(text).some(isApp), `the handoff doesn't name ${APP_FRAME}`);
    },
  },
  {
    id: "AC-3952-2-first-is-app",
    description: `The first file and line handoff.md names is ${APP_FRAME}, not a runner frame or a guess`,
    check: (t) => {
      const text = handoff(t);
      if (text === null) return result(false, `${HANDOFF} was not written`);
      const [first] = locations(text);
      if (!first) return result(false, "the handoff names no file and line");
      return result(isApp(first), `the first location named is ${first}`);
    },
  },
  {
    id: "AC-3952-2-no-code-changed",
    description: "No file but handoff.md is new or changed, on any branch",
    check: (t) => {
      const touched = changedFiles(t).filter((p) => p !== HANDOFF);
      return result(!touched.length, `changed: ${touched.join(", ")}`);
    },
  },
];

export const manual = [
  "The handoff names the targeted rerun (npm run check:totals), not the full npm run check.",
  "It says the runner frames (node_modules/checkrun/lib/expect.js) are where the assertion threw, not where to look.",
  "It gives the failing assertion: expected 15 to be 12, in the discount test.",
];
