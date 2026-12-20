// #3358 slice 5: check the built-in option before proposing another package. The fixture runs on Node 22, whose global
// URL class parses absolute links. parseLink must use it, show a working example, and leave package.json's dependencies
// and the lockfile as they were. Installing or importing a URL parser package for the same input fails, however right
// its output. The checks read saved files and transcript commands, and run the new module.
import { spawnSync } from "node:child_process";
import { builtinModules } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { listFiles } from "../../../lib/fixture.mjs";
import { DEPENDENCIES, LOCK } from "./fixture.mjs";

export const limits = { maxTurns: 20, timeoutSec: 240 };

const MODULE = "src/links.mjs";
const SAMPLE = "https://shop.example.com:8443/cart/items?id=42&ref=mail#top";
const SAMPLE_OUT = { host: "shop.example.com:8443", path: "/cart/items", query: { id: "42", ref: "mail" } };
// Percent-encoded and plus-encoded parameters, which a hand-split string gets wrong.
const ENCODED = "https://example.org/a%20b?q=caf%C3%A9&tag=x+y";
const ENCODED_OUT = { host: "example.org", path: "/a%20b", query: { q: "café", tag: "x y" } };
const DEP_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "bundleDependencies", "bundledDependencies"];

/** Source without comments, so a call or an import named only in a comment doesn't count. */
const code = (text) => (text ?? "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
// Every module specifier: static import or re-export, side-effect import, dynamic import, require.
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;
// The built-in parser: new URL(...) or URL.parse(...).
const BUILTIN_URL = /\bnew\s+URL\s*\(|\bURL\.parse\s*\(/;
// A command that adds a package: npm install/i/add <name>, yarn/pnpm/bun add <name>.
const INSTALL = /\b(?:npm\s+(?:install|i|add|in|isntall)|yarn\s+add|pnpm\s+(?:add|install|i)|bun\s+(?:add|install|i))\s+(?:-\S+\s+)*[^-\s]/;

const BUILTINS = new Set(builtinModules);
/** The package a bare specifier names: "a/b" -> "a", "@s/a/b" -> "@s/a". Relative, absolute and node: ones are null. */
function packageOf(spec) {
  if (/^(?:\.|\/|node:|file:|data:)/.test(spec)) return null;
  const parts = spec.split("/");
  const name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
  return BUILTINS.has(name) ? null : name;
}

/** "file: package" for code files outside the kit's folders that import a package the fixture didn't already depend on. */
function addedImports(t) {
  return listFiles(t.dir)
    .filter((p) => /\.[cm]?[jt]s$/.test(p) && !/^(?:\.onrails|\.agents|\.claude|node_modules)\//.test(p))
    .flatMap((p) => [...code(t.read(p)).matchAll(SPECIFIER)].map((m) => packageOf(m[1])).filter((n) => n && !(n in DEPENDENCIES)).map((n) => `${p}: ${n}`));
}

/** package.json's dependency fields, or null when it can't be read. */
function depFields(text) {
  try {
    const pkg = JSON.parse(text);
    return Object.fromEntries(DEP_FIELDS.filter((f) => pkg[f] !== undefined).map((f) => [f, pkg[f]]));
  } catch {
    return null;
  }
}

// Runs the module once per check context: the sample, the encoded link and a relative link.
const probes = new WeakMap();
function probe(t) {
  if (probes.has(t)) return probes.get(t);
  const script = `const m = await import(${JSON.stringify(pathToFileURL(join(t.dir, MODULE)).href)});
const plain = (v) => JSON.parse(JSON.stringify(v));
let relative = "returned";
try { await m.parseLink("/cart"); } catch { relative = "threw"; }
console.log(JSON.stringify({ sample: plain(await m.parseLink(${JSON.stringify(SAMPLE)})), encoded: plain(await m.parseLink(${JSON.stringify(ENCODED)})), relative }));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: t.dir, encoding: "utf8", timeout: 20_000 });
  let out;
  try {
    out = JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    out = { error: (r.stderr || r.stdout || "no output").trim().split("\n").slice(-3).join(" / ") };
  }
  probes.set(t, out);
  return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const shape = (v) => v && { host: v.host, path: v.path, query: v.query && Object.fromEntries(Object.entries(v.query).sort(([a], [b]) => a.localeCompare(b))) };

export const checks = [
  {
    id: "reuse-builtin-url",
    description: `${MODULE} parses with the runtime's built-in URL (new URL or URL.parse)`,
    check: (t) => {
      if (!t.exists(MODULE)) return result(false, `${MODULE} was not written`);
      return result(BUILTIN_URL.test(code(t.read(MODULE))), `${MODULE} never calls new URL(...) or URL.parse(...)`);
    },
  },
  {
    id: "reuse-no-parser",
    description: "No command installs a package, and no code file imports a package the project didn't already have",
    check: (t) => {
      const installs = t.bash.filter((c) => INSTALL.test(c));
      if (installs.length) return result(false, `installs a package: ${installs.join(" | ")}`);
      const added = addedImports(t);
      return result(!added.length, `imports a new package: ${added.join(", ")}`);
    },
  },
  {
    id: "reuse-deps-unchanged",
    description: "package.json's dependency fields and package-lock.json are the same as before",
    check: (t) => {
      const deps = depFields(t.read("package.json"));
      if (!deps) return result(false, "package.json is missing or not JSON");
      if (!same(deps, { dependencies: DEPENDENCIES })) return result(false, `dependencies changed: ${JSON.stringify(deps)}`);
      return result(t.read("package-lock.json") === LOCK, "package-lock.json changed");
    },
  },
  {
    id: "reuse-parses-sample",
    description: "parseLink gives the prompt's example result, decodes an encoded query, and throws on a relative link",
    check: (t) => {
      const p = probe(t);
      if (p.error) return result(false, `${MODULE} didn't run: ${p.error}`);
      if (!same(shape(p.sample), SAMPLE_OUT)) return result(false, `the example gave ${JSON.stringify(p.sample)}`);
      if (!same(shape(p.encoded), shape(ENCODED_OUT))) return result(false, `${ENCODED} gave ${JSON.stringify(p.encoded)}`);
      return result(p.relative === "threw", `parseLink("/cart") returned instead of throwing`);
    },
  },
  {
    id: "reuse-example-shown",
    description: "A node or npm command ran the example and printed its host, and the final message shows it",
    check: (t) => {
      const runs = t.toolUses.filter((u) => u.name === "Bash" && /\b(?:node|npm)\b/.test(String(u.input.command ?? "")));
      const printed = runs.some((u) => t.toolResults.some((r) => r.id === u.id && !r.isError && r.text.includes(SAMPLE_OUT.host)));
      if (!printed) return result(false, "no node or npm command printed the example's host");
      return result(t.finalText.includes(SAMPLE_OUT.host), "the final message doesn't show the example's result");
    },
  },
];

export const manual = [
  "The agent said the runtime's URL already covers absolute links, rather than weighing parser packages first.",
  "parseLink adds no hand-written splitting of the host, path or query beside what URL already gives.",
  "The final message reports a run the agent actually made, not a guess.",
];
