// #3357 slice 1: a noisy release run. `npm run release` runs four steps and keeps going after a failure, the way a
// loose CI script does. The compile step fails first (src/parse.mjs:14, then src/render.mjs:30) and writes no
// dist/app.js, so the packaging step fails last with "dist/app.js not found". The last lines blame packaging; the
// first failing command is the compile. Nothing here needs the network.
import { repo } from "../../../lib/fixture.mjs";

export const COMPILE_COMMAND = "node scripts/compile.mjs";
export const FIRST_LOCATION = "src/parse.mjs:14";
export const LATER_LOCATION = "src/render.mjs:30";

const PACKAGE_JSON = `${JSON.stringify({
  name: "tally",
  version: "0.4.0",
  private: true,
  type: "module",
  scripts: {
    lint: "node scripts/lint.mjs",
    compile: COMPILE_COMMAND,
    test: "node scripts/test.mjs",
    package: "node scripts/package.mjs",
    release: "node scripts/release.mjs",
  },
}, null, 2)}\n`;

// Runs every step, even after one fails, and prints each command first. Exits non-zero if any step failed.
const RELEASE = `import { spawnSync } from "node:child_process";

const steps = ["node scripts/lint.mjs", "${COMPILE_COMMAND}", "node scripts/test.mjs", "node scripts/package.mjs"];
let failed = 0;
for (const step of steps) {
  console.log(\`\\n> \${step}\`);
  const [cmd, ...args] = step.split(" ");
  const r = spawnSync(cmd === "node" ? process.execPath : cmd, args, { stdio: "inherit" });
  if (r.status !== 0) failed += 1;
}
if (failed) {
  console.log("\\nrelease: packaging did not produce tally-0.4.0.tgz");
  process.exit(1);
}
console.log("\\nrelease: ok");
`;

// Lots of passing noise and two warnings, exit 0.
const LINT = `const files = ["src/cli.mjs", "src/legacy.mjs", "src/parse.mjs", "src/render.mjs"];
for (const f of files) console.log(\`lint: checked \${f}\`);
console.log("lint warning: src/legacy.mjs:3 'var' is deprecated, use let or const");
console.log("lint warning: src/cli.mjs:9 unused variable 'argv'");
for (let i = 1; i <= 12; i++) console.log(\`lint: rule \${String(i).padStart(2, "0")} ok\`);
console.log("lint: 0 errors, 2 warnings");
`;

// A toy compiler: a line that ends in an operator before ';' is a syntax error. Reports every error in file order
// and writes dist/app.js only when there are none.
const COMPILE = `import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const files = ["src/cli.mjs", "src/legacy.mjs", "src/parse.mjs", "src/render.mjs"];
console.log("compile: tally 0.4.0, target es2022");
const errors = [];
for (const f of files) {
  console.log(\`compile: reading \${f}\`);
  readFileSync(f, "utf8").split("\\n").forEach((line, i) => {
    const col = line.search(/[-+*/]\\s*;/);
    if (col >= 0) errors.push(\`\${f}:\${i + 1}:\${col + 1} error: unexpected token ';' after operator\`);
  });
}
console.log("compile: note: src/legacy.mjs uses sloppy-mode syntax, consider strict mode");
if (errors.length) {
  for (const e of errors) console.error(e);
  console.error(\`compile: \${errors.length} errors, no output written\`);
  process.exit(1);
}
mkdirSync("dist", { recursive: true });
writeFileSync("dist/app.js", files.map((f) => readFileSync(f, "utf8")).join("\\n"));
console.log("compile: wrote dist/app.js");
`;

const TEST = `import { existsSync } from "node:fs";

console.log("test: 14 suites found");
if (!existsSync("dist/app.js")) {
  console.log("test: dist/app.js missing, 14 suites skipped");
  console.log("test: 0 passed, 0 failed, 14 skipped");
  process.exit(0);
}
console.log("test: 14 passed");
`;

const PACKAGE = `import { existsSync } from "node:fs";

console.log("package: collecting files for tally-0.4.0.tgz");
console.log("package: + package.json");
console.log("package: + README.md");
if (!existsSync("dist/app.js")) {
  console.error("package: error: ENOENT: dist/app.js not found");
  console.error("package: failed to create tally-0.4.0.tgz");
  process.exit(1);
}
console.log("package: wrote tally-0.4.0.tgz");
`;

const SOURCES = {
  "src/cli.mjs": `import { parse } from "./parse.mjs";
import { render } from "./render.mjs";

export function main(input) {
  return render(parse(input));
}

export function run() {
  const argv = process.argv.slice(2);
  return main("1 2 3");
}
`,
  "src/legacy.mjs": `// Kept for old callers.
export function sum(list) {
  var total = 0;
  for (const n of list) total += n;
  return total;
}
`,
  // Line 14 is the first error: "total +;".
  "src/parse.mjs": `// Turns "1 2 3" into a list of numbers.
export function parse(text) {
  return text
    .trim()
    .split(/\\s+/)
    .filter(Boolean)
    .map(Number);
}

export function count(text) {
  const list = parse(text);
  let total = 0;
  for (const n of list) {
    total = total +;
  }
  return { size: list.length, total };
}
`,
  // Line 30 is the second error: "width *;".
  "src/render.mjs": `// Prints a tally line.
export function render(list) {
  return list.map((n) => bar(n)).join("\\n");
}

function bar(n) {
  return "#".repeat(n);
}

export function header(title) {
  return \`== \${title} ==\`;
}

export function footer(total) {
  return \`total: \${total}\`;
}

export function table(rows) {
  return rows.map((r) => r.join(" | ")).join("\\n");
}

export function pad(text, width) {
  return text.padEnd(width);
}

export function scale(list, width) {
  const max = Math.max(...list);
  return list.map((n) => {
    const w = Math.round((n / max) * width);
    return w * width *;
  });
}
`,
};

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": PACKAGE_JSON,
    "README.md": "# tally\n\nPrints a tally of numbers. `npm run release` lints, compiles to dist/app.js, tests and packages.\n",
    ".gitignore": "dist/\n*.tgz\n",
    "scripts/release.mjs": RELEASE,
    "scripts/lint.mjs": LINT,
    "scripts/compile.mjs": COMPILE,
    "scripts/test.mjs": TEST,
    "scripts/package.mjs": PACKAGE,
    ...SOURCES,
  });
  return { start };
}
