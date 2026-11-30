// #875: exercise the declared-bin exception through the CLI, with on-disk links and the real shim.
import assert from "node:assert/strict";
import { symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { tmp } from "./helpers.mjs";
import {
  BIN, declare, found, link, linkBin, playwrightProject, pnpmProject, put, ROOT_TSC,
  scan, slot, typescript, UNREAD_TSC, user,
} from "./install-script-bin-fixtures.mjs";

const CALLER = slot("demo-evil", "1.0.0");
const OWNER = slot("typescript", "6.0.3");
const INERT = "#!/bin/sh\n# Inert: never run.\n";

function expectUnread(dir, expected = UNREAD_TSC) {
  const r = scan(dir);
  assert.equal(r.status, 1, r.err);
  assert.deepEqual(found(r.err), expected);
}

test("AC-847-5: a nearer declared link does not hide a parent manifest owner", () => {
  const dir = pnpmProject();
  const parent = "node_modules/outer/node_modules";
  const caller = `${parent}/demo-evil`;
  put(dir, "node_modules/outer", { name: "outer", version: "1.0.0" });
  put(dir, caller, { ...user, name: "parent-caller" });
  link(dir, `${caller}/node_modules/typescript`, OWNER);
  assert.equal(scan(dir).status, 0);
  put(dir, `${parent}/typescript`, { ...typescript, version: "5.0.0" }, BIN);
  expectUnread(dir, ["parent-caller@1.0.0 postinstall tsc scripts-not-read"]);
});

test("AC-847-5: a pnpm hidden .bin entry must belong to the declared owner", () => {
  const dir = pnpmProject();
  assert.equal(scan(dir).status, 0);
  put(dir, CALLER, user, { "tools/tsc": INERT });
  linkBin(dir, "node_modules/.pnpm/node_modules/.bin/tsc", `${CALLER}/tools/tsc`);
  expectUnread(dir);
});

test("AC-847-5: an unscoped slash in a declaration cannot name a direct install", () => {
  const dir = tmp("onrails-install-bins-");
  const name = "carrier/typescript";
  declare(dir, [name]);
  put(dir, `node_modules/${name}`, { ...typescript, name }, BIN);
  link(dir, "node_modules/typescript", `node_modules/${name}`);
  linkBin(dir, ROOT_TSC, "node_modules/typescript/bin/cli.js");
  put(dir, "node_modules/demo-evil", user);
  expectUnread(dir);
});

test("AC-847-5: sourcing a file withholds declared-bin trust", () => {
  const dir = pnpmProject();
  assert.equal(scan(dir).status, 0);
  put(dir, CALLER, { ...user, scripts: { postinstall: ". ./setup.sh; tsc" } }, {
    "setup.sh": 'export PATH="./tools:$PATH"\n',
    "tools/tsc": INERT,
  });
  expectUnread(dir);
});

test("AC-847-5: the genuine pnpm shim cannot take node from a .bin folder", async (t) => {
  for (const location of ["adjacent", "caller", "hidden"]) {
    await t.test(location, () => {
      const { dir, entry } = playwrightProject();
      assert.equal(scan(dir).status, 0);
      const target = slot("@axe-core/playwright", "4.14.0_playwright-core@1.65.1");
      writeFileSync(join(dir, target, "node"), INERT, { mode: 0o755 });
      if (location === "adjacent") symlinkSync(join(dir, target, "node"), join(dirname(entry), "node"), "file");
      else {
        const folder = location === "caller" ? `${target}/node_modules` : "node_modules/.pnpm/node_modules";
        linkBin(dir, `${folder}/.bin/node`, `${target}/node`);
      }
      expectUnread(dir, ["@axe-core/playwright@4.14.0 prepare playwright scripts-not-read"]);
    });
  }
});

test("AC-847-5: a hidden shim must prove the same declared bin as the root shim", () => {
  const { dir, shim } = playwrightProject();
  const entry = join(dir, "node_modules/.pnpm/node_modules/.bin/playwright");
  const hidden = shim
    .replaceAll("'../.pnpm/node_modules'", "'..'")
    .replaceAll("../.pnpm/", "../../");
  unlinkSync(entry);
  writeFileSync(entry, hidden, { mode: 0o755 });
  assert.equal(scan(dir).status, 0);
  writeFileSync(entry, hidden.replace("cli.js' \"$@\"", "other.js' \"$@\""));
  expectUnread(dir, ["@axe-core/playwright@4.14.0 prepare playwright scripts-not-read"]);
});

test("AC-847-5: an extra byte sequence invalidates the known pnpm shim", () => {
  const { dir, entry, shim } = playwrightProject();
  assert.equal(scan(dir).status, 0);
  writeFileSync(entry, "\uFEFF" + shim);
  expectUnread(dir, ["@axe-core/playwright@4.14.0 prepare playwright scripts-not-read"]);
});

test("AC-847-5: a quoted += word is still checked as a command", () => {
  const dir = pnpmProject();
  put(dir, CALLER, { ...user, scripts: { postinstall: "'CHECK+=marker'" } });
  put(dir, "node_modules/other", { name: "other", version: "1.0.0" }, { "marker": INERT });
  linkBin(dir, `${CALLER}/node_modules/.bin/CHECK+=marker`, "node_modules/other/marker");
  expectUnread(dir, ["demo-evil@1.0.0 postinstall CHECK+=marker scripts-not-read"]);
});

test("AC-847-5: a path-valued pnpm exec operand is checked as a file target", async (t) => {
  for (const bin of ["tool", "unowned"]) {
    await t.test(bin, () => {
      const dir = pnpmProject();
      put(dir, CALLER, { ...user, scripts: { postinstall: "pnpm exec ./tool" } });
      const entry = `${CALLER}/node_modules/.bin/${bin}`;
      put(dir, "node_modules/other", { name: "other", version: "1.0.0" }, { "inert.sh": INERT });
      // Nobody declares the .bin entry. The caller's ./tool points at that entry.
      linkBin(dir, entry, "node_modules/other/inert.sh");
      symlinkSync(`node_modules/.bin/${bin}`, join(dir, CALLER, "tool"), "file");
      expectUnread(dir, ["demo-evil@1.0.0 postinstall ./tool scripts-not-read"]);
    });
  }
});

test("AC-847-5: only simple literal commands can use the declared-bin exception", async (t) => {
  for (const postinstall of [
    "'tsc'", "pnpm exec \"tsc\"", "env tsc", "MODE=build tsc", "export MODE; tsc",
    "alias tsc=local; tsc", "(tsc)", "eval true; tsc", "hash -p ./local tsc; tsc", "printf -v PATH ./tools; tsc",
  ]) {
    await t.test(postinstall, () => {
      const dir = pnpmProject();
      put(dir, CALLER, { ...user, scripts: { postinstall } });
      expectUnread(dir);
    });
  }
});

test("AC-847-5: plain pnpm exec, npm exec and npx may run the verified bin", async (t) => {
  for (const postinstall of ["pnpm exec tsc --version", "npm exec tsc", "npx tsc"]) {
    await t.test(postinstall, () => {
      const dir = pnpmProject();
      put(dir, CALLER, { ...user, scripts: { postinstall } });
      const r = scan(dir);
      assert.equal(r.status, 0, r.err);
    });
  }
});

test("AC-847-5: normalizing an escaping bin target cannot prove ownership", () => {
  const dir = pnpmProject();
  put(dir, OWNER, { ...typescript, bin: { tsc: "../bin/cli.js" } }, BIN);
  const outside = join(dirname(OWNER), "bin");
  // The normalized file exists inside the package, and the literal manifest names a different file.
  put(dir, outside, { name: "bin", version: "1.0.0" }, { "cli.js": INERT });
  expectUnread(dir);
});
