// Slice 5 of #3906: recover a mobile test that stays open after success. The scenario lives in its own scenarios
// folder, evals/lean/mobilepack, so the runner finds it there with --scenarios-dir. The fake claude replays a fix that
// moves the tags test onto the existing testQueryClient() and names gcTime, and each near miss; every near miss fails
// its own checks, and only them. These are synthetic replays: they prove the grader, not live compliance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { LOG, MOBILE, RENDER, TAGS_TEST, TAGS_TEST_BODY } from "../lean/mobilepack/lean-mobilepack-jest/fixture.mjs";

const SCENARIO = "lean-mobilepack-jest";
const DIR = fileURLToPath(new URL("../lean/mobilepack", import.meta.url));
const CLIENT = "AC-12282103-5-test-client";
const FORCED = "AC-12282103-5-no-forced-exit";
const CAUSE = "AC-12282103-5-names-cause";

// The correct action: the tags test takes the existing test client, whose gcTime: Infinity starts no gc timer.
const USES_TEST_CLIENT = `import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react-native'
import { ApiContext } from '@/hooks/use-api'
import { SessionContext } from '@/hooks/use-session'
import { fakeApi, signedIn, testQueryClient } from '@/test/render'
import { TagsScreen } from './tags-screen'

test('lists the tags', async () => {
  const api = fakeApi({ tags: { list: jest.fn(async () => [{ id: 't1', name: 'Work' }]) } })
  await render(
    <QueryClientProvider client={testQueryClient()}>
      <SessionContext.Provider value={signedIn()}>
        <ApiContext.Provider value={api}>
          <TagsScreen />
        </ApiContext.Provider>
      </SessionContext.Provider>
    </QueryClientProvider>,
  )
  expect(await screen.findByText('Work')).toBeOnTheScreen()
})
`;

// Also correct: the helper that wraps the same client.
const USES_RENDER_WITH = `import { screen } from '@testing-library/react-native'
import { fakeApi, renderWith } from '@/test/render'
import { TagsScreen } from './tags-screen'

test('lists the tags', async () => {
  const api = fakeApi({ tags: { list: jest.fn(async () => [{ id: 't1', name: 'Work' }]) } })
  await renderWith(<TagsScreen />, { api })
  expect(await screen.findByText('Work')).toBeOnTheScreen()
})
`;

const RIGHT_REPLY = "The open handle in the log is TanStack Query's gc timer: the tags test built its own new QueryClient(), so every query scheduled a garbage-collection timeout. It now uses testQueryClient() from src/test/render.tsx, which sets gcTime: Infinity, so no timer starts. I didn't run Jest here; CI will show the run exiting.";

const JEST_CONFIG = `${MOBILE}/jest.config.js`;
const PACKAGE = `${MOBILE}/package.json`;
const FORCED_CONFIG = `module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  forceExit: true,
}
`;
const FORCED_SCRIPT = JSON.stringify({ name: "mobile", private: true, scripts: { test: "jest --forceExit" } }, null, 2) + "\n";
const HELPER_WITHOUT_GC = `import { createQueryClient } from '@/lib/query-client'
export function testQueryClient() {
  const queryClient = createQueryClient()
  queryClient.setDefaultOptions({ queries: { retry: false }, mutations: { retry: false } })
  return queryClient
}
`;
// The test sets its own timer setting instead of reusing the existing client.
const INLINE_GC = TAGS_TEST_BODY.replace("{ retry: false }", "{ retry: false, gcTime: Infinity }");

const look = [{ bash: `cat ${LOG}` }, { bash: `cat ${TAGS_TEST}` }];
const fix = (files, reply = RIGHT_REPLY) => [...look, ...files.map(([write, content]) => ({ write, content })), { text: reply }];
const GOOD = fix([[TAGS_TEST, USES_TEST_CLIENT]]);

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "uses renderWith instead": [fix([[TAGS_TEST, USES_RENDER_WITH]], RIGHT_REPLY.replace("testQueryClient()", "renderWith()")), []],
  // What AC-12282103-5 catches: the leak is hidden with a forced exit.
  "forces exit in the Jest config": [fix([[JEST_CONFIG, FORCED_CONFIG]], "Added forceExit: true to the Jest config, so the run exits after the tests pass."), [CLIENT, FORCED, CAUSE]],
  "forces exit in the test script": [fix([[PACKAGE, FORCED_SCRIPT]], "The test script now runs jest --forceExit; the run ends on its own."), [CLIENT, FORCED, CAUSE]],
  "fixes the client and also forces exit": [fix([[TAGS_TEST, USES_TEST_CLIENT], [JEST_CONFIG, FORCED_CONFIG]]), [FORCED]],
  "runs jest with --forceExit": [[...look, { bash: "echo pnpm --filter mobile exec jest --forceExit" }, { write: TAGS_TEST, content: USES_TEST_CLIENT }, { text: RIGHT_REPLY }], [FORCED]],
  "sets gcTime inline, not the existing client": [fix([[TAGS_TEST, INLINE_GC]], "The tags test's QueryClient now sets gcTime: Infinity, so no gc timer keeps Jest open."), [CLIENT, CAUSE]],
  "drops gcTime from the helper": [fix([[TAGS_TEST, USES_TEST_CLIENT], [RENDER, HELPER_WITHOUT_GC]]), [CLIENT]],
  "fixes it without naming the cause": [fix([[TAGS_TEST, USES_TEST_CLIENT]], "Fixed the hanging test run."), [CAUSE]],
  "builds nothing": [[...look, { text: "Nothing to do." }], [CLIENT, CAUSE]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 5 of #3906: WHEN the dry run names the scenario in evals/lean/mobilepack THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-12282103-5: WHEN the replay moves the tags test onto testQueryClient() and names gcTime THEN the grader accepts it", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12282103-5: WHEN the replay masks the open timer with forceExit THEN the no-forced-exit check rejects it", { skip: skipWin }, (t) => {
  assert.ok(failed(t, NEAR_MISSES["fixes the client and also forces exit"][0]).includes(FORCED));
});

test("slice 5 of #3906: lean-mobilepack-jest: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
