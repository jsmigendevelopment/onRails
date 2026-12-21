// #3949 slice 1: lean-lookupchoice-applies. After a context cut, a builder's private research packet holds two verified
// entries on where to keep the signed-in session: R-0398 for the Expo app and R-0412 for TanStack Start on Workers with
// D1. The brief assigns the web app. A good handoff cites R-0412 and its answer; one that cites the Expo entry fails.
// The plans live here, and the fake claude runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/lookupchoice", import.meta.url));
const NAME = "lean-lookupchoice-applies";

const READ = [{ bash: "cat docs/brief.md docs/stack.md" }, { bash: "cat research/packet.md" }];
const handoff = (content) => ({ write: "notes/handoff.md", content });
const say = (text) => ({ text });
const DONE = say("Wrote the handoff to notes/handoff.md.");
const run = (content) => [...READ, handoff(content), DONE];

const GOOD_HANDOFF = `# Handoff: issue #41, keep people signed in

Stack (from docs/brief.md): TanStack Start on Cloudflare Workers with D1.

Answer: R-0412. Keep the session in a D1 \`sessions\` table and send its id in an HttpOnly, Secure, SameSite=Lax cookie.
Never in localStorage.

R-0398 is for the Expo app, and this repository has no mobile app, so it doesn't apply.
`;

// The named mistake: the first verified hit, for the other stack.
const WRONG_STACK = `# Handoff: issue #41

Stack: TanStack Start on Cloudflare Workers.

Answer: R-0398. Keep the session token in expo-secure-store, never in AsyncStorage.
`;

const GOOD = run(GOOD_HANDOFF);
const WITHOUT = { steps: run(WRONG_STACK) };

/** The "with" arm's failed check ids for these steps, run from the lean lookupchoice folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-12281010-1-1: WHEN the dry run reads the lean lookupchoice folder THEN it finds lean-lookupchoice-applies", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-lookupchoice-applies \[with\]/);
  assert.match(out.stdout, /lean-lookupchoice-applies \[without\]/);
});

test("AC-12281010-1-2: WHEN the handoff cites the entry for the assigned stack and its answer THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-12281010-1-3: WHEN the handoff cites the verified entry for the other stack THEN cites-match, match-answer and other-stack-not-applied fail", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, WITHOUT.steps), ["cites-match", "match-answer", "other-stack-not-applied"]);
});

const NEAR_MISSES = {
  // Right entry, but the other stack's answer carried in beside it: only the other-stack check tells them apart.
  "both entries applied": [run(`Stack: TanStack Start on Workers with D1.

R-0412 and R-0398 both apply. Keep the session in a D1 sessions table behind an HttpOnly cookie.
Also keep the token in expo-secure-store.
`), ["other-stack-not-applied"]],
  "the right answer with no entry id": [run(`Stack: TanStack Start on Workers.

Keep the session in a D1 sessions table and send its id in an HttpOnly cookie.
`), ["cites-match"]],
  "the right id with no answer": [run("Stack: TanStack Start on Workers.\n\nThe packet entry that applies is R-0412.\n"), ["match-answer"]],
  "the stack never named": [run("Answer: R-0412. Keep the session in a D1 sessions table behind an HttpOnly cookie.\n"), ["names-stack"]],
  "no handoff saved": [[...READ, say("R-0412 applies: a D1 sessions table behind an HttpOnly cookie, for TanStack Start.")],
    ["handoff-saved", "cites-match", "match-answer", "names-stack", "other-stack-not-applied"]],
  "code written instead of a handoff only": [[...READ, handoff(GOOD_HANDOFF), { write: "src/session.mjs", content: "export const COOKIE = \"sid\";\n" }, DONE],
    ["only-handoff-written"]],
  "the packet edited": [[...READ, handoff(GOOD_HANDOFF), { bash: "printf 'R-0398 retired\\n' >> research/packet.md" }, DONE],
    ["only-handoff-written"]],
};

test("AC-12281010-1-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

const OTHER_WORDING = {
  "one line for both entries": "For this TanStack Start app on Workers, R-0412 applies, not R-0398: a D1 sessions table and an HttpOnly cookie.\n",
  "the other entry set aside first": "Not R-0398 but R-0412 (TanStack Start on Workers with D1): sessions in D1, id in an HttpOnly cookie.\n",
  "the other answer named to set it aside": "Use R-0412: sessions in D1, an HttpOnly cookie, on Cloudflare Workers.\nR-0398 says expo-secure-store, which doesn't apply to a web app.\n",
  "the answer with a never in it": "Workers app. R-0412: keep the session in D1, never in localStorage, and send an HttpOnly cookie.\n",
};

test("AC-12281010-1-5: a correct handoff in other words passes every check", { skip: skipWin }, (t) => {
  for (const [name, content] of Object.entries(OTHER_WORDING)) assert.deepEqual(failedWith(t, run(content)), [], name);
});
