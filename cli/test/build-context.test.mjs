// #2382: the build step loads the stack pack that matches the files an issue touches, and only that, plus the app's
// research digest.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { DIGEST_MAX, buildContext, modulePaths } from "../../.agents/skills/build/scripts/context.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/build/scripts/context.mjs", import.meta.url));
const TANSTACK = ".agents/skills/stack-tanstack-start/SKILL.md";
const EXPO = ".agents/skills/stack-monorepo-expo/SKILL.md";

function write(root, path, text) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

/** A web-and-mobile app with both packs installed and a digest of the given size. */
function app(digestBytes = 1200) {
  const root = tmp("onrails-build-context-");
  write(root, "package.json", JSON.stringify({ name: "app", private: true }));
  write(root, "apps/web/package.json", JSON.stringify({ dependencies: { "@tanstack/react-start": "1.0.0" } }));
  write(root, "apps/web/src/modules/list/list.service.ts", "export {};\n");
  write(root, "apps/mobile/package.json", JSON.stringify({ dependencies: { expo: "1.0.0" } }));
  write(root, TANSTACK, "---\nname: stack-tanstack-start\n---\n");
  write(root, EXPO, "---\nname: stack-monorepo-expo\n---\n");
  write(root, ".agents/skills/build/SKILL.md", "---\nname: build\n---\n");
  if (digestBytes !== null) write(root, "docs/research-digest.md", "x".repeat(digestBytes));
  return root;
}

test("AC-2382-1: WHEN a builder starts on a TanStack Start issue THEN it loads the TanStack Start pack and the digest and nothing else extra", () => {
  const root = app();
  const paths = modulePaths("- **Modules:** `apps/web/src/modules/list`, apps/web/src/routes/new-page.tsx, synced copies");
  assert.deepEqual(paths, ["apps/web/src/modules/list", "apps/web/src/routes/new-page.tsx"]);
  assert.deepEqual(buildContext(root, paths), { packs: [TANSTACK], digest: "docs/research-digest.md", digestBytes: 1200, problems: [] });

  const r = spawnSync(process.execPath, [SCRIPT, "--modules", "apps/web/src/modules/list"], { cwd: root, encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    r.stdout,
    `Stack pack: ${TANSTACK}\nResearch digest: docs/research-digest.md (1200 B of ${DIGEST_MAX} B)\nLoad these and no other stack pack.\n`,
  );
});

test("AC-2382-1: WHEN an issue touches the mobile app THEN only the Expo pack loads, and a file outside both apps loads no pack", () => {
  const root = app();
  assert.deepEqual(buildContext(root, ["apps/mobile/app/index.tsx"]).packs, [EXPO]);
  assert.deepEqual(buildContext(root, ["docs/design.md"]).packs, []);
});

test("AC-2382-1: WHEN a pack matches but is not installed, or the app has no digest THEN neither is named", () => {
  const root = app(null);
  write(root, "apps/site/package.json", JSON.stringify({ dependencies: { astro: "1.0.0" } }));
  assert.deepEqual(buildContext(root, ["apps/site/src/pages/index.astro"]), { packs: [], digest: null, digestBytes: null, problems: [] });
});

test("AC-2382-1: WHEN the digest is over 3 KB THEN the script names the problem and exits 1", () => {
  const root = app(DIGEST_MAX + 1);
  assert.deepEqual(buildContext(root, ["apps/web"]).problems, [`docs/research-digest.md is ${DIGEST_MAX + 1} B, over its ${DIGEST_MAX} B cap: trim it`]);
  const r = spawnSync(process.execPath, [SCRIPT, "apps/web"], { cwd: root, encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Problem: docs\/research-digest\.md is 3073 B, over its 3072 B cap/);
});
