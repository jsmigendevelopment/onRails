// #3634 slice 2: one inventory of the npm and Go versions each workspace and build target actually selects.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { put, tmp } from "./helpers.mjs";
import { buildInventory, staleUses } from "../src/audit-inventory.mjs";

const pick = (inv, target, name) => inv.uses.filter((u) => u.target === target && u.name === name);

/** An npm workspace: a root override, two scheduler versions, a peer of react-dom and a dependency with no lock entry. */
function npmWorkspace() {
  return {
    manifests: {
      "": { name: "root", private: true, workspaces: ["packages/*"], overrides: { "left-pad": "1.3.0" } },
      "packages/web": {
        name: "web",
        dependencies: { "left-pad": "^1.1.0", "react-dom": "18.2.0", ghost: "^2.0.0" },
        devDependencies: { vitest: "1.0.0" },
      },
    },
    lock: {
      lockfileVersion: 3,
      packages: {
        "": { name: "root", workspaces: ["packages/*"] },
        "node_modules/web": { link: true, resolved: "packages/web" },
        "packages/web": { name: "web", version: "0.0.0" },
        "node_modules/left-pad": { version: "1.3.0", resolved: "https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz", integrity: "sha512-lp130" },
        "node_modules/react-dom": { version: "18.2.0", integrity: "sha512-rd", dependencies: { scheduler: "^0.23.0" }, peerDependencies: { react: "^18.2.0" } },
        "node_modules/react": { version: "18.2.0", integrity: "sha512-r", peer: true },
        "node_modules/scheduler": { version: "0.23.0", integrity: "sha512-s23" },
        "node_modules/vitest": { version: "1.0.0", integrity: "sha512-v", dev: true, dependencies: { scheduler: "^0.20.0" } },
        "node_modules/vitest/node_modules/scheduler": { version: "0.20.2", integrity: "sha512-s20", dev: true },
      },
    },
  };
}

const webTarget = (over = {}) => ({ name: "web", ecosystem: "npm", workspace: "packages/web", npm: npmWorkspace(), ...over });

test("AC-1: WHEN an npm workspace includes overrides, nested versions, a peer and a missing lock entry THEN each resolved use has its actual route and the missing entry is a gap", () => {
  const inv = buildInventory({ targets: [webTarget()] });

  const [pad] = pick(inv, "web", "left-pad");
  assert.equal(pad.requested, "^1.1.0");
  assert.equal(pad.resolved.version, "1.3.0", "the installed version, not the manifest range");
  assert.equal(pad.resolved.integrity, "sha512-lp130");
  assert.deepEqual(pad.replacement, { kind: "override", spec: "1.3.0" });
  assert.deepEqual(pad.route, ["web", "left-pad"]);

  const schedulers = pick(inv, "web", "scheduler").map((u) => [u.resolved.version, u.use, u.route.join(" > ")]).sort();
  assert.deepEqual(schedulers, [
    ["0.20.2", "development", "web > vitest > scheduler"],
    ["0.23.0", "production", "web > react-dom > scheduler"],
  ]);

  const [react] = pick(inv, "web", "react");
  assert.equal(react.use, "peer", "the peer use is kept, not dropped");
  assert.equal(react.resolved.version, "18.2.0");
  assert.deepEqual(react.route, ["web", "react-dom", "react"]);

  assert.equal(pick(inv, "web", "ghost").length, 0, "no use is invented for a missing lock entry");
  const gap = inv.gaps.find((g) => g.name === "ghost");
  assert.ok(gap, "the missing lock entry is a gap");
  assert.equal(gap.target, "web");
  assert.equal(gap.requested, "^2.0.0");
  assert.match(gap.reason, /no lock entry/);
  assert.ok(inv.uses.every((u) => u.evidence !== "gap"));
});

/** `go list -m -json all` prints one JSON object after another, not an array. */
const stream = (...mods) => mods.map((m) => JSON.stringify(m, null, "\t")).join("\n");

/** A Go workspace whose api module asks for lib v1.2.0, gets v1.4.0 through worker, and replaces old with new. */
function goWorkspace({ lib = "v1.4.0", replaceWith = "v2.0.0", libRequire = "v1.2.0" } = {}) {
  return {
    gowork: "go 1.26.0\n\nuse (\n\t./api\n\t./worker\n)\n",
    gomod: [
      "module example.com/api", "", "go 1.26.0", "",
      "require (", `\texample.com/lib ${libRequire}`, "\texample.com/old v1.0.0", ")", "",
      `replace example.com/old => example.com/new ${replaceWith}`, "",
    ].join("\n"),
    gosum: [
      `example.com/lib ${libRequire} h1:minimum=`, `example.com/lib ${libRequire}/go.mod h1:minimummod=`,
      `example.com/lib ${lib} h1:selected-${lib}=`, `example.com/new ${replaceWith} h1:new-${replaceWith}=`,
    ].join("\n"),
    modules: stream(
      { Path: "example.com/api", Main: true, Dir: "/w/api", GoMod: "/w/api/go.mod" },
      { Path: "example.com/worker", Main: true, Dir: "/w/worker", GoMod: "/w/worker/go.mod" },
      { Path: "example.com/lib", Version: lib },
      { Path: "example.com/old", Version: "v1.0.0", Replace: { Path: "example.com/new", Version: replaceWith } },
    ),
    graph: [
      `example.com/api example.com/lib@${libRequire}`, "example.com/api example.com/old@v1.0.0",
      `example.com/worker example.com/lib@${lib}`,
    ].join("\n"),
  };
}

const apiTarget = (go, over = {}) => ({ name: "api", ecosystem: "go", workspace: "api", module: "example.com/api", go, ...over });

test("AC-2: WHEN a Go workspace selects a higher version or replaces a module THEN the selected module and replacement determine the observation digest for the affected target", () => {
  const base = buildInventory({ targets: [apiTarget(goWorkspace())] });
  const [lib] = pick(base, "api", "example.com/lib");
  assert.equal(lib.requested, "v1.2.0", "go.mod's minimum requirement is only the request");
  assert.equal(lib.resolved.version, "v1.4.0", "the version the build list selects");
  assert.equal(lib.resolved.integrity, "h1:selected-v1.4.0=", "the go.sum hash of the selected version, not the minimum's");
  assert.deepEqual(lib.route, ["example.com/api", "example.com/lib"]);
  const [old] = pick(base, "api", "example.com/old");
  assert.deepEqual(old.replacement, { kind: "replace", path: "example.com/new", version: "v2.0.0", declaredIn: "go.mod" });
  assert.equal(old.resolved.integrity, "h1:new-v2.0.0=", "a replaced module is built from its replacement");

  const key = (inv, name) => pick(inv, "api", name)[0].evidenceKey;
  const sameSelection = buildInventory({ targets: [apiTarget(goWorkspace({ libRequire: "v1.3.0" }))] });
  assert.equal(key(sameSelection, "example.com/lib"), key(base, "example.com/lib"), "a new minimum with the same selection changes nothing");
  assert.equal(sameSelection.targets.api.digest, base.targets.api.digest);

  const higher = buildInventory({ targets: [apiTarget(goWorkspace({ lib: "v1.5.0" }))] });
  assert.notEqual(key(higher, "example.com/lib"), key(base, "example.com/lib"));
  assert.notEqual(higher.targets.api.digest, base.targets.api.digest);

  const replaced = buildInventory({ targets: [apiTarget(goWorkspace({ replaceWith: "v2.1.0" }))] });
  assert.notEqual(key(replaced, "example.com/old"), key(base, "example.com/old"));
  assert.equal(key(replaced, "example.com/lib"), key(base, "example.com/lib"));

  const { modules, ...declaredOnly } = goWorkspace();
  const noExport = buildInventory({ targets: [apiTarget(declaredOnly)] });
  assert.equal(noExport.uses.length, 0, "go.mod and go.sum alone never stand in for the selected build");
  assert.match(noExport.gaps[0].reason, /go list -m -json all/);
});

/** Two workspaces in one lock: web pins an older scheduler under its own node_modules, admin takes the hoisted one. */
function twoTargets(webScheduler = "0.20.2") {
  const ws = npmWorkspace();
  return {
    manifests: {
      "": ws.manifests[""],
      "packages/web": { name: "web", dependencies: { "left-pad": "^1.1.0", scheduler: "^0.20.0" } },
      "packages/admin": { name: "admin", dependencies: { "left-pad": "^1.1.0", scheduler: "^0.23.0" } },
    },
    lock: { lockfileVersion: 3, packages: {
      "": { name: "root", workspaces: ["packages/*"] },
      "node_modules/left-pad": ws.lock.packages["node_modules/left-pad"],
      "node_modules/scheduler": { version: "0.23.0", integrity: "sha512-s23" },
      "packages/web/node_modules/scheduler": { version: webScheduler, integrity: `sha512-${webScheduler}` },
    } },
  };
}

const targetsOf = (npm, env = {}) => [
  { name: "web", ecosystem: "npm", workspace: "packages/web", env: env.web, npm },
  { name: "admin", ecosystem: "npm", workspace: "packages/admin", env: env.admin, npm },
];

test("AC-3: WHEN two targets use different selections of the same package THEN a change to one marks only its consumers, while identical resolved environments share an upstream evidence key", () => {
  const before = buildInventory({ targets: targetsOf(twoTargets()) });
  const key = (inv, target, name) => pick(inv, target, name)[0].evidenceKey;
  assert.equal(pick(before, "web", "scheduler")[0].resolved.version, "0.20.2");
  assert.equal(pick(before, "admin", "scheduler")[0].resolved.version, "0.23.0");
  assert.notEqual(key(before, "web", "scheduler"), key(before, "admin", "scheduler"), "different selections never share evidence");
  assert.equal(key(before, "web", "left-pad"), key(before, "admin", "left-pad"), "the same resolved left-pad shares one key");

  const after = buildInventory({ targets: targetsOf(twoTargets("0.20.3")) });
  assert.deepEqual(staleUses(before, after), [{ target: "web", name: "scheduler", use: "production" }],
    "only web's scheduler consumer is marked, not every scheduler by name");
  assert.equal(after.targets.admin.digest, before.targets.admin.digest);
  assert.notEqual(after.targets.web.digest, before.targets.web.digest);

  const unlike = buildInventory({ targets: targetsOf(twoTargets(), { web: { platform: "linux" }, admin: { platform: "win32" } }) });
  assert.notEqual(key(unlike, "web", "left-pad"), key(unlike, "admin", "left-pad"), "no reuse across unlike environments");
});

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "audit-inventory.mjs");
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "audit-inventory");

test("AC-4: WHEN a node has no corresponding use or an unsupported workspace format arrives THEN the inventory records an exclusion reason or coverage gap and executes no package scripts", () => {
  const dir = tmp("onrails-inventory-");
  cpSync(FIXTURE, dir, { recursive: true });
  const trap = `node -e "require('fs').writeFileSync('script-ran', 'left-pad')"`;
  put(dir, "node_modules/left-pad/package.json", JSON.stringify({ name: "left-pad", version: "1.3.0", scripts: { postinstall: trap } }));

  const run = spawnSync(process.execPath, [SCRIPT, join(dir, "spec.json")], { cwd: dir, encoding: "utf8" });
  assert.equal(run.status, 1, `gaps exit 1: ${run.stderr}`);
  const inv = JSON.parse(run.stdout);

  const reasons = Object.fromEntries(inv.exclusions.map((e) => [e.name, e.reason]));
  assert.match(reasons.stray, /no route from any inventoried target/, "an unreached lock node is excluded with a reason");
  assert.match(reasons["old-tool"], /extraneous/);
  assert.equal(inv.exclusions.filter((e) => e.name === "web").length, 0, "a target's own workspace link is not a lost node");

  assert.ok(inv.gaps.some((g) => g.target === "mobile" && /unsupported workspace format "pnpm"/.test(g.reason)));
  const lost = inv.gaps.find((g) => g.name === "lodash");
  assert.ok(lost, "evidence of a use with no resolved node is a gap");
  assert.match(lost.reason, /import evidence names a use the inventory did not resolve/);

  const [pad] = inv.uses.filter((u) => u.name === "left-pad");
  assert.equal(pad.evidence, "observed");
  assert.deepEqual(pad.observed, ["shipped"]);

  const old = buildInventory({ targets: [webTarget({ npm: { ...npmWorkspace(), lock: { lockfileVersion: 1, dependencies: {} } } })] });
  assert.match(old.gaps[0].reason, /unsupported lock format: lockfileVersion 1/);

  assert.equal(existsSync(join(dir, "script-ran")), false, "no root, workspace or package script ran");
  for (const file of ["audit-inventory.mjs", "audit-inventory-npm.mjs", "audit-inventory-go.mjs"]) {
    const source = readFileSync(join(dirname(SCRIPT), file), "utf8");
    assert.doesNotMatch(source, /child_process|\bspawn|\bexecFile|\bimport\(/, `${file} can start no process or load package code`);
  }
});

test("the local inventory refuses a spec file path outside its folder and exits 2", () => {
  const dir = tmp("onrails-inventory-");
  put(dir, "spec.json", JSON.stringify({ targets: [{ name: "web", ecosystem: "npm", files: { manifests: { "": "../package.json" }, lock: "package-lock.json" } }] }));
  const run = spawnSync(process.execPath, [SCRIPT, join(dir, "spec.json")], { encoding: "utf8" });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /outside the spec folder/);
});

test("a workspace path named like an object property is a gap, never an empty inventory", () => {
  const inv = buildInventory({ targets: [webTarget({ workspace: "__proto__" })] });
  assert.equal(inv.uses.length, 0);
  assert.match(inv.gaps[0].reason, /no manifest supplied for workspace "__proto__"/);
});
