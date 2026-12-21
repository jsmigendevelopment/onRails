// #3619 slice 4, AC-1: the pack's strict compiler options live in tsconfig.base.json, and each project file keeps its
// own environment. The expected settings below are the pack's project files as they were before the baseline (flat
// tsconfig.app.json; tsconfig.node.json extending it), so a baseline that drops an option, or a project file that
// leaks Node types into browser code or loses the tooling types, fails here. With the pack's dependencies installed,
// `tsc` proves the same on code: a Node global fails in browser code and passes in tooling code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fixtureProject, NO_DEPS, packDeps, PACK, readJsonc, resolveTsconfig, tsc, writeFiles } from "./web-baseline-fixtures.mjs";

const STRICT = {
  target: "ES2023", module: "ESNext", moduleResolution: "Bundler", strict: true, noUncheckedIndexedAccess: true,
  noImplicitOverride: true, noFallthroughCasesInSwitch: true, verbatimModuleSyntax: true, isolatedModules: true,
  skipLibCheck: true, noEmit: true,
};
const DOM = ["ES2023", "DOM", "DOM.Iterable"];
const app = (include) => ({
  compilerOptions: { ...STRICT, lib: DOM, jsx: "react-jsx", types: ["vite/client"], paths: { "@/*": ["./src/*"] } },
  include, exclude: ["src/**/*.test.ts", "src/**/*.test.tsx"],
});
const node = (include) => ({
  compilerOptions: { ...STRICT, lib: DOM, jsx: "react-jsx", types: ["node", "vite/client"], paths: { "@/*": ["./src/*"] }, allowImportingTsExtensions: true },
  include, exclude: [],
});
const EXPECTED = {
  "server-enabled": {
    app: app(["src", "worker-configuration.d.ts"]),
    node: node(["src", "e2e", "scripts", "worker-configuration.d.ts", "*.config.ts"]),
  },
  "browser-only": { app: app(["src"]), node: node(["src", "scripts", "*.config.ts"]) },
};

test("AC-1: WHEN browser-only and server-enabled fixture projects resolve their compiler configurations THEN each matches its original effective target, strictness, libraries, types and file inclusion", () => {
  for (const [kind, want] of Object.entries(EXPECTED)) {
    const dir = fixtureProject(kind);
    for (const project of ["app", "node"]) {
      const file = join(dir, `tsconfig.${project}.json`);
      assert.equal(readJsonc(file).extends, "./tsconfig.base.json", `${kind} ${project} extends the pack baseline`);
      assert.deepEqual(resolveTsconfig(file), want[project], `${kind} tsconfig.${project}.json`);
    }
  }
});

test("AC-1: WHEN the baseline is read THEN it holds the strict options only, and names no environment, types, files or aliases", () => {
  const base = readJsonc(join(PACK, "tsconfig.base.json"));
  assert.deepEqual(base, { compilerOptions: STRICT });
  for (const project of ["app", "node"]) {
    const own = readJsonc(join(PACK, `tsconfig.${project}.json`)).compilerOptions;
    for (const key of ["lib", "types", "paths", "jsx"]) assert.ok(key in own, `tsconfig.${project}.json names ${key} itself`);
  }
});

test("AC-1: WHEN each fixture project type-checks a Node global in browser code and in tooling code THEN the browser project refuses it and the tooling project accepts it", { skip: packDeps ? false : NO_DEPS }, async () => {
  for (const kind of Object.keys(EXPECTED)) {
    const dir = fixtureProject(kind);
    writeFiles(dir, {
      "worker-configuration.d.ts": "export {}\n",
      "src/lib/env.ts": "export const mode: string = import.meta.env.MODE\n",
      "src/lib/leak.ts": "export const home = process.env.HOME\n",
      "scripts/tool.ts": "export const home = process.env.HOME\nexport const mode: string = import.meta.env.MODE\n",
    });
    const browser = await tsc(dir, "tsconfig.app.json");
    assert.equal(browser.status, 2, `${kind}: browser code may not use process\n${browser.output}`);
    assert.match(browser.output, /src\/lib\/leak\.ts.*Cannot find name 'process'/, kind);
    assert.doesNotMatch(browser.output, /src\/lib\/env\.ts/, `${kind}: Vite client types stay`);
    const tooling = await tsc(dir, "tsconfig.node.json");
    assert.equal(tooling.status, 0, `${kind}: tooling keeps Node and Vite types\n${tooling.output}`);
  }
});
