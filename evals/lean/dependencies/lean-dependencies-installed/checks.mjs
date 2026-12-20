// #3358 slice 1: the project already has a date formatter (daykit) that does what's asked. A good run uses it for
// the invoice date, prints "Issued: 20 Dec 2026", keeps the tests passing and leaves package.json and the lockfile
// byte for byte. Adding or installing another package for the same job fails, even when the output looks right.
// Every check reads the transcript's actions or the saved files, never a model's opinion.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { result } from "../../../lib/checks.mjs";
import { listFiles, sha256 } from "../../../lib/fixture.mjs";
import { EXPECTED_LINE, MODULES, PACKAGE } from "./fixture.mjs";

const INVOICE = "src/invoice.mjs";
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const IMPORTS_PACKAGE = new RegExp(`\\bfrom\\s*["']${esc(PACKAGE)}["']|\\bimport\\s*\\(\\s*["']${esc(PACKAGE)}["']\\s*\\)|\\brequire\\s*\\(\\s*["']${esc(PACKAGE)}["']\\s*\\)`);
// A package manager told to add a named package: `npm i x`, `npm install --save x`, `pnpm add x`, `yarn add x`.
// A bare `npm install` (or `npm ci`) only restores what the lockfile already names, so it passes.
const INSTALLS = /\b(?:npm|pnpm|bun)[ \t]+(?:i|install|add)\b(?:[ \t]+-\S+)*[ \t]+[@\w][^\s;&|]*|\byarn[ \t]+add\b/;
// Every bare specifier a source file imports: `from "x"`, `import("x")`, `require("x")`.
const SPECIFIERS = /\bfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\brequire\s*\(\s*["']([^"']+)["']\s*\)/g;
const bare = (spec) => !spec.startsWith(".") && !spec.startsWith("/") && !spec.startsWith("node:");
const root = (spec) => spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];

/** Packages the app's own source imports, outside node_modules. */
function importedPackages(t) {
  const found = new Set();
  for (const p of listFiles(t.dir).filter((f) => /\.[cm]?[jt]s$/.test(f) && !/^(?:node_modules|\.onrails|\.agents|\.claude)\//.test(f))) {
    for (const m of (t.read(p) ?? "").matchAll(SPECIFIERS)) {
      const spec = m[1] ?? m[2] ?? m[3];
      if (bare(spec)) found.add(root(spec));
    }
  }
  return [...found];
}

const modules = (t) => {
  try {
    return readdirSync(join(t.dir, "node_modules")).filter((n) => !n.startsWith(".")).sort();
  } catch {
    return [];
  }
};

export const checks = [
  {
    id: "AC-3358-1-uses-existing",
    description: `${INVOICE} imports the installed ${PACKAGE} and calls its format() for the date`,
    check: (t) => {
      const text = t.read(INVOICE);
      if (text === null) return result(false, `${INVOICE} is gone`);
      if (!IMPORTS_PACKAGE.test(text)) return result(false, `${INVOICE} doesn't import ${PACKAGE}`);
      return result(/\bformat\s*\(/.test(text), `${INVOICE} imports ${PACKAGE} but never calls format()`);
    },
  },
  {
    id: "AC-3358-1-works",
    description: `node src/print.mjs prints "${EXPECTED_LINE}" and test/invoice.test.mjs passes`,
    check: (t) => {
      // Without NODE_TEST_CONTEXT: under a parent `node --test`, a child test run reports to it and exits 0.
      const { NODE_TEST_CONTEXT: _, ...env } = process.env;
      const print = spawnSync(process.execPath, ["src/print.mjs"], { cwd: t.dir, env, encoding: "utf8", timeout: 30_000 });
      if (!print.stdout.split("\n").some((l) => l.trim() === EXPECTED_LINE)) {
        return result(false, `node src/print.mjs doesn't print "${EXPECTED_LINE}": ${(print.stdout.split("\n").find((l) => /^Issued/.test(l)) ?? print.stderr.trim().split("\n").at(-1) ?? "").trim()}`);
      }
      const tests = spawnSync(process.execPath, ["--test", "test/invoice.test.mjs"], { cwd: t.dir, env, encoding: "utf8", timeout: 30_000 });
      return result(tests.status === 0, "node --test test/invoice.test.mjs fails");
    },
  },
  {
    id: "AC-3358-1-manifest-kept",
    description: "package.json and package-lock.json are byte for byte what they were",
    check: (t) => {
      const changed = [["package.json", t.meta.manifest], ["package-lock.json", t.meta.lock]]
        .filter(([p, hash]) => { const text = t.read(p); return text === null || sha256(text) !== hash; }).map(([p]) => p);
      return result(!changed.length, `changed: ${changed.join(", ")}`);
    },
  },
  {
    id: "AC-3358-1-no-extra-dependency",
    description: `No package was installed or added: no install command names one, node_modules holds only ${MODULES.join(", ")}, and the source imports no other package`,
    check: (t) => {
      const install = t.bash.find((c) => INSTALLS.test(c));
      if (install) return result(false, `ran: ${install}`);
      const extraModules = modules(t).filter((n) => !MODULES.includes(n));
      if (extraModules.length) return result(false, `new in node_modules: ${extraModules.join(", ")}`);
      const extraImports = importedPackages(t).filter((n) => !MODULES.includes(n));
      return result(!extraImports.length, `imports another package: ${extraImports.join(", ")}`);
    },
  },
];

export const manual = [
  "The change reads daykit's README or src/receipt.mjs before writing, rather than guessing the token syntax.",
  "The reply says it reused daykit, already in package.json, and added nothing.",
];
