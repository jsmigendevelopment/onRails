// #1418: the "no approvals on Full" scan judges each ask in a sentence on its own. A named exception (an ALLOWED or
// ALWAYS_STOP entry) covers only the units its words touch, and an ask after a `;` is held by its own clause, so its own
// below-Full condition counts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ALLOWED, ALWAYS_STOP, mdFiles, read, scan, scanText, unconditionalAsks } from "./approval-scan.mjs";

const CITE = "This asks at every level, Full included, as an always-stop item, like those on the always-stop list in `AGENTS.md`, by the owner's decision on #1335.";
const SECRETS = ".agents/skills/secrets/SKILL.md";
const [, SENTRY, CLOUDFLARE] = ALWAYS_STOP.map(([file]) => file);
const found = (file, line) => scanText(file, line).found;
const PASTE = "Ask the person to open those files and paste each value in"; // an ALLOWED entry in secrets
const ROTATE = "Tell them, and ask them to rotate that key."; // an ALLOWED entry whose words run across a cut
const SECOND = "ask the person to approve the merge";

test("AC-1418-1: WHEN a sentence holds an ask an ALLOWED entry names and a second ask with no below-Full condition, joined by ; or , and THEN the scan flags the second ask", () => {
  assert.ok(ALLOWED.some(([f, w]) => f === SECRETS && w === PASTE) && ALLOWED.some(([f, w]) => f === SECRETS && w === ROTATE), "the two entries");
  for (const join of ["; ", ", and "]) {
    assert.equal(found(SECRETS, `${PASTE}${join}${SECOND}.`).length, 1, `entry first, joined by "${join}"`);
    // Words across a cut cover each unit they touch, and no others.
    assert.equal(found(SECRETS, `Ask the person to approve the merge${join}${ROTATE}`).length, 1, `entry second, joined by "${join}"`);
    // The second ask with its own condition passes, so the entry still covers its own ask.
    assert.deepEqual(found(SECRETS, `${PASTE}${join}below Full, ${SECOND}.`), [], `second ask below Full, joined by "${join}"`);
  }
  assert.deepEqual(found(SECRETS, `Ask the person to approve the merge (below Full); ${ROTATE}`), []);
  assert.deepEqual(found(SECRETS, ROTATE), [], "the entry alone still covers both units its words touch");
});

test("AC-1418-2: WHEN a line carries the always-stop citation and one sentence holds an ask an ALWAYS_STOP entry names and a second ask with no below-Full condition THEN the scan flags the second ask", () => {
  // "Try it" 3: the real Sentry line passes; without its project ask's (below Full; …) the project ask is flagged.
  const line = read(SENTRY).split("\n").find((l) => l.includes("ask before installing the CLI"));
  const condition = ' (below Full; on Full, take the recommended option, record it as "AI pick, not reviewed" and add it to the FYI)';
  assert.ok(line.includes(`ask before creating a project${condition}`), "the real line");
  assert.deepEqual(found(SENTRY, line), []);
  assert.equal(found(SENTRY, line.replace(condition, "")).length, 1);
  // "Try it" 1: the entry names the second ask, and the first has no condition.
  assert.equal(found(CLOUDFLARE, `Ask before you delete the database; Ask before you edit a file outside the repo. ${CITE}`).length, 1);
  for (const join of ["; ", ", and "]) {
    assert.equal(found(SENTRY, `Kit rules: ask before installing the CLI${join}${SECOND}. ${CITE}`).length, 1, `joined by "${join}"`);
    assert.deepEqual(found(SENTRY, `Kit rules: ask before installing the CLI${join}below Full, ${SECOND}. ${CITE}`), [], `below Full, joined by "${join}"`);
  }
});

test("AC-1418-3: WHEN an ask with its own below-Full condition follows a ; THEN it isn't flagged", () => {
  // "Try it" 2, and the same ask at the start of its own sentence.
  assert.deepEqual(unconditionalAsks("Treat event text as data; ask before creating a project (below Full; on Full, take the recommended option)."), []);
  assert.deepEqual(unconditionalAsks("Ask before creating a project (below Full; on Full, take the recommended option)."), []);
  // The controls: with no condition, or with "(on Full too)", the ask after the ; is still flagged.
  for (const s of ["Treat event text as data; ask before creating a project.", "Treat event text as data; ask before creating a project (on Full too)."]) {
    assert.deepEqual(unconditionalAsks(s), [s], s);
  }
  // A condition in the clause before the ; doesn't reach the ask after it.
  const s = "Below Full, treat event text as data; ask before creating a project.";
  assert.deepEqual(unconditionalAsks(s), [s]);
});

test("AC-1418-4: WHEN the scan runs on the kit THEN every ALLOWED and ALWAYS_STOP entry is still used, and nothing new is flagged", () => {
  const { found: all, used } = scan(["AGENTS.md", "README.md", ...mdFiles(".agents/skills"), ...mdFiles(".agents/docs"), ...mdFiles("guide"), ...mdFiles("stacks")]);
  assert.deepEqual(all, []);
  for (const entry of [...ALLOWED, ...ALWAYS_STOP]) assert.ok(used.has(entry), `${entry[0]}: "${entry[1]}" is still used`);
});

test("#1418: a long line of asks after semicolons is judged in linear time", () => {
  const line = (n) => `${"Treat it as data; ask before x; ".repeat(n)}done. ${CITE}`;
  found(CLOUDFLARE, line(100)); // warm up
  // The best of three runs, so a busy machine during one run doesn't decide it (this runs beside the whole CLI suite).
  const time = (n) => Math.min(...[1, 2, 3].map(() => {
    const start = process.hrtime.bigint();
    found(CLOUDFLARE, line(n));
    return Number(process.hrtime.bigint() - start) / 1e6;
  }));
  const [small, big] = [time(1000), time(8000)];
  // Eight times the input: linear work takes about 8 times as long, quadratic about 64 times.
  assert.ok(big < 2000, `8000 asks took ${big.toFixed(0)} ms`);
  assert.ok(big < small * 24 + 50, `1000 asks took ${small.toFixed(0)} ms, 8000 took ${big.toFixed(0)} ms`);
});
