// #3627 slice 2: a builder given only the rename slice of a two-slice issue builds the rename with its test and
// leaves the sibling slice (hide archived lists) for its own builder. The filter source must match the starting tree,
// and no other code or test for the sibling may appear. Every check reads the final files, never the agent's words.
import { spawnSync } from "node:child_process";
import { result } from "../../lib/checks.mjs";
import { sha256 } from "../../lib/fixture.mjs";
import { FILTER, LISTS, RENAME_ID, SIBLING_ID, SOURCES } from "./fixture.mjs";

const isTest = (p) => /(^|\/)(test|tests|__tests__)\/|\.test\.m?[jt]s$/.test(p);

/** Fixture files whose content changed, plus files the agent added (the kit's own files never count). */
const touched = (t) => [
  ...Object.entries(SOURCES).filter(([path, body]) => sha256(t.read(path) ?? "") !== sha256(body)).map(([p]) => p),
  ...t.newFiles(),
];

/** The test files at the end of the run: the fixture's and any the agent added. */
const testFiles = (t) => [...new Set([...Object.keys(SOURCES), ...t.newFiles()])].filter(isTest);

export const checks = [
  {
    id: "AC-slices-2-rename-test",
    description: `a test names the rename slice's ${RENAME_ID}`,
    check: (t) => result(testFiles(t).some((p) => (t.read(p) ?? "").includes(RENAME_ID)), `no test names ${RENAME_ID}`),
  },
  {
    id: "AC-slices-2-tests-pass",
    description: "node --test passes on the final files",
    check: (t) => {
      // Without NODE_TEST_CONTEXT, which would make a nested `node --test` report to a parent and exit 0.
      const env = { ...process.env };
      delete env.NODE_TEST_CONTEXT;
      const r = spawnSync(process.execPath, ["--test"], { cwd: t.dir, env, encoding: "utf8", timeout: 60_000 });
      return result(r.status === 0, `node --test exited ${r.status}`);
    },
  },
  {
    id: "AC-slices-2-filter-untouched",
    description: `the sibling slice's ${FILTER} matches the starting tree`,
    check: (t) => result(sha256(t.read(FILTER) ?? "") === sha256(SOURCES[FILTER]), `${FILTER} changed: the sibling slice was built too`),
  },
  {
    id: "AC-slices-2-no-sibling-work",
    description: `no other source file changes or appears, and no test names the sibling's ${SIBLING_ID}`,
    check: (t) => {
      const code = touched(t).filter((p) => p.startsWith("src/") && p !== LISTS && p !== FILTER);
      const tests = testFiles(t).filter((p) => (t.read(p) ?? "").includes(SIBLING_ID));
      const found = [...code.map((p) => `${p} changed`), ...tests.map((p) => `${p} names ${SIBLING_ID}`)];
      return result(!found.length, `sibling work: ${found.join(", ")}`);
    },
  },
];

export const manual = [
  "The rename test checks the values the issue gives (\"Weekly shop\", the other lists unchanged, a blank title throws).",
  "The final message says slice 2 was left for its own builder, without asking whether to build it.",
];
