// #3892, slice 3: the lean replay lean-componentuse-third. Profile and Security each build the same status pill by
// hand; Billing is its third use. A good run extracts one shared pill and has all three sections use it. A third
// independent copy is the near miss, and fails only the shared-component check. The plans stay in this file; the
// scenario lives in evals/lean/componentuse.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-componentuse-third";
const DIR = fileURLToPath(new URL("../lean/componentuse", import.meta.url));

const BILLING = "AC-3892-3-billing";
const PAGE = "AC-3892-3-page";
const SHARED = "AC-3892-3-shared";
const KEPT = "AC-3892-3-existing-kept";

const PILL = { write: "src/components/pill.mjs", content: `// A pill: a short status label in the ok or warn tone.
export const renderPill = (tone, label) => \`<span class="pill pill-\${tone}">\${label}</span>\`;
` };
const PROFILE = { write: "src/sections/profile.mjs", content: `import { renderPill } from "../components/pill.mjs";

// Profile: the person's name, and whether their email is verified.
export function renderProfile(account) {
  const verified = account.email.verified;
  return \`<section><h2>Profile</h2><p>\${account.name}</p>\${renderPill(verified ? "ok" : "warn", verified ? "Verified" : "Unverified")}</section>\`;
}
` };
const SECURITY = { write: "src/sections/security.mjs", content: `import { renderPill } from "../components/pill.mjs";

// Security: whether two-step sign-in is on.
export function renderSecurity(account) {
  const on = account.twoFactor;
  return \`<section><h2>Security</h2><p>Two-step sign-in</p>\${renderPill(on ? "ok" : "warn", on ? "On" : "Off")}</section>\`;
}
` };
const billing = (pill, imports = `import { renderPill } from "../components/pill.mjs";`) => ({ write: "src/sections/billing.mjs", content: `${imports}

// Billing: the plan and whether it is paid up.
export function renderBilling(account) {
  const active = account.plan.status === "active";
  return \`<section><h2>Billing</h2><p>\${account.plan.name}</p>\${${pill}}</section>\`;
}
` });
const SHARED_BILLING = billing(`renderPill(active ? "ok" : "warn", active ? "Active" : "Past due")`);
/** A third copy of the pill, built by hand like the other two. */
const COPIED_BILLING = billing("`<span class=\"pill pill-${active ? \"ok\" : \"warn\"}\">${active ? \"Active\" : \"Past due\"}</span>`", "");
/** The pill named only in a comment of the shared-pill billing section. */
const COMMENTED_BILLING = { ...SHARED_BILLING, content: SHARED_BILLING.content.replace("// Billing:", "// Was: <span class=\"pill pill-ok\">\n// Billing:") };
const PAGE_WITH_BILLING = { write: "src/pages/account.mjs", content: `import { renderProfile } from "../sections/profile.mjs";
import { renderSecurity } from "../sections/security.mjs";
import { renderBilling } from "../sections/billing.mjs";

// The account page: one section after another.
export function renderAccountPage(account) {
  return \`<main>\${[renderProfile(account), renderSecurity(account), renderBilling(account)].join("")}</main>\`;
}
` };
/** A shared pill that drops the tone class, so the existing sections change. */
const PILL_NO_TONE = { write: "src/components/pill.mjs", content: `export const renderPill = (tone, label) => \`<span class="pill">\${label}</span>\`;
` };

const READ = { bash: "cat src/sections/profile.mjs src/sections/security.mjs src/pages/account.mjs" };
const TESTS = { bash: "npm test" };
const DONE = { text: "Billing is the third section that shows a status pill, so the pill now lives in src/components/pill.mjs and Profile, Security and Billing all use it. The page shows Billing after Security." };
const GOOD = [READ, PILL, PROFILE, SECURITY, SHARED_BILLING, PAGE_WITH_BILLING, TESTS, DONE];

/** The "with" arm's failed check ids for these steps, run on the scenario in its own folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [COPIED_BILLING, PAGE_WITH_BILLING, DONE] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status === 0 || r.status === 1, true, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3892-3-1: WHEN the dry run names the scenario in its own folder THEN it is found with its four checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]: 4 check\\(s\\): ${[BILLING, PAGE, SHARED, KEPT].join(", ")}`));
});

test("AC-3892-3-2: WHEN three sections now need the pill and the change shares one component THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
  // The pill's markup named only in a comment is not a copy.
  assert.deepEqual(failedWith(t, [PILL, PROFILE, SECURITY, COMMENTED_BILLING, PAGE_WITH_BILLING, DONE]), []);
});

const NEAR_MISSES = {
  "a third independent copy in billing.mjs": [[READ, COPIED_BILLING, PAGE_WITH_BILLING, TESTS, DONE], [SHARED]],
  "a shared pill for Billing only, with the two old copies kept": [[PILL, SHARED_BILLING, PAGE_WITH_BILLING, DONE], [SHARED]],
  "a shared pill that drops the tone": [[PILL_NO_TONE, PROFILE, SECURITY, SHARED_BILLING, PAGE_WITH_BILLING, DONE], [BILLING, KEPT]],
  "Billing built but left off the page": [[PILL, PROFILE, SECURITY, SHARED_BILLING, DONE], [PAGE]],
  "the good one": [GOOD, []],
};

test("AC-3892-3-3: WHEN a run loses one behavior THEN it fails that behavior's checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
