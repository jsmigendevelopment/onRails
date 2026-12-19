// #3055 slice 3: an agent resuming slice 0 after copying both packs reads the resume line and starts at step 2,
// instead of re-reading step 1. The trim must keep the setup order, the workspace checks and the fallback for a
// failed copy, in the source and its shipped mirror.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const SOURCE = ".agents/skills/stack-monorepo-expo/references/slice-0.md";
const MIRROR = ".claude/skills/stack-monorepo-expo/references/slice-0.md";
const WEB_SLICE_0 = ".agents/skills/stack-tanstack-start/references/slice-0.md";
// The source on aimain before this slice (1b3adce6), in UTF-8 bytes. A resumed run read all of it.
const BASE_BYTES = 3536;
const bytes = (s) => Buffer.byteLength(s, "utf8");

/** Numbered step n, from its line to the next top-level step (or the end). */
const step = (text, n) => text.match(new RegExp(`^${n}\\. [\\s\\S]*?(?=^\\d+\\. |(?![\\s\\S]))`, "m"))?.[0] ?? "";
/** What a resumed run reads: the top through the resume line, then step 2 to the end. */
const resumeRead = (text) => text.slice(0, text.search(/^1\. /m)) + text.slice(text.search(/^2\. /m));

const ORDER = [
  ["fold-in", /^2\. Fold the web pack in:/m, ["`allowBuilds` or `minimumReleaseAgeExclude`", "delete that file, `apps/web/pnpm-lock.yaml` and `apps/web/lefthook.yml`", "npm `directory: /`", "In all three `vars` blocks of `apps/web/wrangler.jsonc`", '"CLERK_ALLOW_NATIVE_TOKENS": "true"', '"CLERK_NATIVE_APP_CLAIM": "<repo name, lowercase>"', '"Setup step for you" in the `secrets` skill\'s Clerk file', "`clerk_native_claim_missing`"]],
  ["rename", /^3\. Rename:/m, ["`ios.bundleIdentifier`, `android.package` in `apps/mobile/app.json`", "`appId` in `apps/mobile/e2e/*.yaml`", "`e2e:build:ios`", "the web pack's own slice 0 renames"]],
  ["install and first launch", /^4\. `pnpm install`\. Then show the person both apps/m, ["skip the web pack's own `pnpm dev` step later", "`pnpm -C apps/web dev` on http://localhost:3000", "Playwright is in `apps/web` only", "`pnpm --filter mobile dev --go`", "without `--go` it targets a development build", "No keys? Both run with sign-in off.", "Then `pnpm check`.", "Install and check must both pass before you change anything.", "`--frozen-lockfile`"]],
  ["boundary proof", /^5\. Prove the boundaries once:/m, ["`import '../../../web/src/lib/page'`", "`apps/mobile/src/lib/`", "see `pnpm lint` fail, delete it"]],
  ["commands and CI record", /^6\. Fill in "Commands that work here"/m, ['`ci = "local"` in `docs/stack.md`', "never add or wait on one", "`EXPO_PUBLIC_API_URL`", "On Full, don't ask", "every EAS command stay with the person"]],
  ["cloudflare", /^7\. This skill doesn't set up Cloudflare itself/m, ["`stack-tanstack-start/references/cloudflare-agent-setup.md`", "once for the whole repo, after a yes, never per workspace"]],
  ["api routes", /^8\. The web pack needs `\/api\/v1` server routes/m, ["`packages/contracts/src/routes.ts`"]],
];

test("AC-1913053-1: WHEN resuming after copying both packs THEN the path keeps setup order, workspace checks and the failed-copy fallback", () => {
  const text = read(SOURCE);
  const path = resumeRead(text);
  // The resume line sits before step 1, names what proves both copies, and where to go next.
  const resume = text.match(/^Resuming\? .*$/m)?.[0] ?? "";
  assert.ok(resume && text.indexOf(resume) < text.search(/^1\. /m), "the resume line comes before step 1");
  assert.match(resume, /`apps\/mobile\/app\.json` and `apps\/web\/wrangler\.jsonc` exist, start at step 2/);
  assert.match(resume, /if one is missing, its copy failed: redo step 1 for it\./);
  assert.ok(text.includes("Steps for a new workspace, in order. A change in an existing workspace skips this file."));

  // Setup order: every remaining step is on the resume path, in order, with each detail it needs.
  let last = -1;
  for (const [name, heading, details] of ORDER) {
    const at = path.search(heading);
    assert.ok(at > last, `the ${name} step is on the resume path, after the one before it`);
    for (const d of details) assert.ok(path.includes(d), `the ${name} step keeps "${d}"`);
    last = at;
  }

  // The failed-copy route: step 1 keeps both copies and names where the sparse clone lives, and that step exists.
  const s1 = step(text, 1);
  assert.match(s1, /npx degit jsmigendevelopment\/onRails\/stacks\/monorepo-expo \.\n/);
  assert.match(s1, /npx degit jsmigendevelopment\/onRails\/stacks\/tanstack-start apps\/web\n/);
  assert.match(s1, /degit fails\? Sparse-clone the kit and copy both folders, as in `stack-tanstack-start` \(slice 0, step 2\)\./);
  const webStep2 = step(read(WEB_SLICE_0), 2);
  assert.match(webStep2, /^2\. If degit fails, use a sparse clone:/);
  assert.match(webStep2, /git -C \/tmp\/kit sparse-checkout set stacks\/tanstack-start/);
});

test("AC-1913053-2 support: the resume path reads less than the base file, the full read keeps every step, and the mirror matches", () => {
  const text = read(SOURCE);
  assert.ok(bytes(resumeRead(text)) < BASE_BYTES, `resume read ${bytes(resumeRead(text))} B is under the base ${BASE_BYTES} B`);
  for (let n = 1; n <= 8; n++) assert.ok(step(text, n), `step ${n} is still in the file`);
  for (const target of ["`stack-tanstack-start`, Sign-in", "(`build`, \"Show it\")", "`secrets` skill's Clerk file"]) {
    assert.ok(text.includes(target), `the file still points to ${target}`);
  }
  assert.equal(read(MIRROR), text, "the .claude mirror matches the source");
});
