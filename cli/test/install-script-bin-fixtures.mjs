// Inert layouts used by the install-script bin CLI tests. No fixture command is executed.
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { ownNode } from "./safe-path-preload.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(ROOT, "stacks", "tanstack-start", "scripts", "check-install-scripts.ts");
export const FIXTURES = join(ROOT, "cli", "test", "fixtures", "suspicious-code", "install-scripts");

export function scan(root) {
  const r = spawnSync(ownNode, [SCRIPT, root], { cwd: ROOT, encoding: "utf8", env: safeEnv() });
  return { status: r.status, out: r.stdout, err: r.stderr };
}

export const found = (err) =>
  [...err.matchAll(/^(\S+@\S+) ([^\s:]+)(?: ([^\s:]+(?::\d+)?))?: (\S+): /gm)].map((m) => [m[1], m[2], m[3], m[4]].filter(Boolean).join(" "));

/** Writes a package folder at `at` with this manifest and these extra files; returns its path. */
export function put(root, at, manifest, files = {}) {
  const dest = join(root, at);
  mkdirSync(dest, { recursive: true });
  writeFileSync(join(dest, "package.json"), JSON.stringify(manifest));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dest, file)), { recursive: true });
    writeFileSync(join(dest, file), text);
  }
  return dest;
}

/** Where pnpm keeps a package: `node_modules/.pnpm/<name>@<version>/node_modules/<name>`, the scope's `/` as `+`. */
export const slot = (name, version) => `node_modules/.pnpm/${name.replace("/", "+")}@${version}/node_modules/${name}`;

/** A relative link at `from` to the folder `to`, the way pnpm links a dependency. */
export function link(root, from, to) {
  mkdirSync(dirname(join(root, from)), { recursive: true });
  symlinkSync(relative(dirname(join(root, from)), join(root, to)), join(root, from), "dir");
}

/** A relative .bin link to the file the package manager marks executable. */
export function linkBin(root, from, to) {
  const entry = join(root, from);
  const target = join(root, to);
  chmodSync(target, 0o755);
  mkdirSync(dirname(entry), { recursive: true });
  symlinkSync(relative(dirname(entry), target), entry, "file");
}

export const declare = (root, names) =>
  writeFileSync(join(root, "package.json"), JSON.stringify({ devDependencies: Object.fromEntries(names.map((n) => [n, "1.0.0"])) }));

export const BIN = { "bin/cli.js": "#!/usr/bin/env node\n// Inert: never run.\n" };
export const typescript = { name: "typescript", version: "6.0.3", bin: { tsc: "bin/cli.js" } };
export const shadow = { name: "demo-shadow", version: "1.0.0", bin: { tsc: "bin/cli.js" } };
export const user = { name: "demo-evil", version: "1.0.0", scripts: { postinstall: "tsc" } };
export const ROOT_TSC = "node_modules/.bin/tsc";
export const UNREAD_TSC = ["demo-evil@1.0.0 postinstall tsc scripts-not-read"];

/** The project declares `typescript` (pnpm layout); `demo-evil` runs `tsc` from its own slot. */
export function pnpmProject() {
  const dir = tmp("onrails-install-bins-");
  declare(dir, ["typescript"]);
  put(dir, slot("typescript", "6.0.3"), typescript, BIN);
  link(dir, "node_modules/typescript", slot("typescript", "6.0.3"));
  linkBin(dir, ROOT_TSC, "node_modules/typescript/bin/cli.js");
  put(dir, slot("demo-evil", "1.0.0"), user);
  return dir;
}

/** A fresh-app pnpm shim, including the hidden bin that links to the very same declared CLI. */
export function playwrightProject() {
  const dir = tmp("onrails-install-bins-");
  const owner = slot("@playwright/test", "1.65.1");
  const axe = slot("@axe-core/playwright", "4.14.0_playwright-core@1.65.1");
  declare(dir, ["@axe-core/playwright", "@playwright/test"]);
  const scripts = {
    prepare: "pnpm exec playwright install && pnpm run build",
    prebuild: "rimraf dist",
    build: "tsup src/index.ts --dts --format esm,cjs",
  };
  put(dir, axe, { name: "@axe-core/playwright", version: "4.14.0", scripts });
  put(dir, owner, { name: "@playwright/test", version: "1.65.1", bin: { playwright: "cli.js" } }, { "cli.js": "#!/usr/bin/env node\n" });
  link(dir, "node_modules/@playwright/test", owner);
  linkBin(dir, "node_modules/.pnpm/node_modules/.bin/playwright", `${owner}/cli.js`);
  const shim = readFileSync(join(FIXTURES, "ok/pnpm-playwright-shim.txt"), "utf8");
  const entry = join(dir, "node_modules/.bin/playwright");
  mkdirSync(dirname(entry), { recursive: true });
  writeFileSync(entry, shim, { mode: 0o755 });
  return { dir, entry, shim };
}
