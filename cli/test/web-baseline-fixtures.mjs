// #3619 slice 4: fixture projects for the web pack's shared defaults. A server-enabled project is the pack's own
// compiler and boundary setup; a browser-only one is a fixture under fixtures/web-baseline/browser-only that reuses the
// pack's tsconfig.base.json and boundaryConfig({ server: false }). Linting and `tsc` need the pack's dependencies,
// so those helpers are only called where `packDeps` is true (pnpm install --ignore-scripts in stacks/tanstack-start).
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmp } from "./helpers.mjs";

export const REPO = fileURLToPath(new URL("../..", import.meta.url));
export const PACK = join(REPO, "stacks/tanstack-start");
export const BROWSER = fileURLToPath(new URL("fixtures/web-baseline/browser-only", import.meta.url));
export const packDeps = ["eslint", "eslint-plugin-boundaries", "eslint-import-resolver-typescript", "typescript-eslint", "typescript"]
  .every((name) => existsSync(join(PACK, "node_modules", name, "package.json")));
export const NO_DEPS = "the pack's dependencies are not installed: pnpm install --ignore-scripts in stacks/tanstack-start";

/** Parses a tsconfig file: JSON with comments and trailing commas, as TypeScript reads it. */
export function readJsonc(path) {
  const text = readFileSync(path, "utf8");
  let out = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { out += c; if (c === "\\") out += text[++i]; else if (c === '"') quoted = false; continue; }
    if (c === '"') { quoted = true; out += c; continue; }
    if (c === "/" && text[i + 1] === "/") { while (i < text.length && text[i] !== "\n") i++; out += "\n"; continue; }
    if (c === "/" && text[i + 1] === "*") { i = text.indexOf("*/", i + 2) + 1; continue; }
    out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

/** The settings a project file ends up with after `extends`: compiler options merged, file lists from the nearest. */
export function resolveTsconfig(path, seen = new Set()) {
  if (seen.has(path)) throw new Error(`extends cycle at ${path}`);
  seen.add(path);
  const own = readJsonc(path);
  const base = own.extends ? resolveTsconfig(join(dirname(path), own.extends), seen) : {};
  const merged = { compilerOptions: { ...base.compilerOptions, ...own.compilerOptions } };
  for (const key of ["include", "exclude", "files"]) if (own[key] ?? base[key]) merged[key] = own[key] ?? base[key];
  return merged;
}

/** A temporary project: the browser-only fixture or the pack's own config files, with the pack's shared baseline. */
export function fixtureProject(kind) {
  const dir = tmp(`onrails-web-${kind}-`);
  if (kind === "browser-only") cpSync(BROWSER, dir, { recursive: true });
  else for (const f of ["tsconfig.json", "tsconfig.app.json", "tsconfig.node.json"]) cpSync(join(PACK, f), join(dir, f));
  cpSync(join(PACK, "tsconfig.base.json"), join(dir, "tsconfig.base.json"));
  cpSync(join(PACK, "eslint-boundaries.js"), join(dir, "eslint-boundaries.js"));
  if (packDeps) symlinkSync(join(PACK, "node_modules"), join(dir, "node_modules"), "dir");
  return dir;
}

/** Writes `files` ({ path: source }) into `dir`. */
export function writeFiles(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

/** Runs the pack's ESLint over `dir` with only the boundary rule, as the pack wires it; returns { file: ruleIds }. */
export async function lintBoundaries(dir, options) {
  const req = createRequire(join(PACK, "package.json"));
  const load = async (name) => (await import(pathToFileURL(req.resolve(name)).href)).default;
  const [{ ESLint }, boundaries, tseslint] = await Promise.all([
    import(pathToFileURL(req.resolve("eslint")).href), load("eslint-plugin-boundaries"), load("typescript-eslint")]);
  const { boundaryConfig } = await import(pathToFileURL(join(dir, "eslint-boundaries.js")).href);
  const config = boundaryConfig(options);
  const eslint = new ESLint({
    cwd: dir,
    overrideConfigFile: true,
    overrideConfig: [{
      files: ["src/**/*.{ts,tsx}"],
      languageOptions: { parser: tseslint.parser },
      plugins: { boundaries },
      // The plugin reads paths from process.cwd(), not ESLint's cwd: point it at the fixture project.
      settings: { "import/resolver": { typescript: { project: join(dir, "tsconfig.json") } }, "boundaries/root-path": dir, ...config.settings },
      rules: { "boundaries/dependencies": config.rule },
    }],
  });
  const results = await eslint.lintFiles(["src"]);
  return Object.fromEntries(results.map((r) => [r.filePath.slice(dir.length + 1), r.messages.map((m) => m.ruleId ?? m.message)]));
}

/** Runs the pack's `tsc` on one project file in `dir`; returns { status, output }. */
export async function tsc(dir, project) {
  const { spawnSync } = await import("./child.mjs");
  const bin = join(PACK, "node_modules/typescript/bin/tsc");
  const r = spawnSync(process.execPath, [bin, "-p", project, "--pretty", "false"], { cwd: dir, encoding: "utf8" });
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}
