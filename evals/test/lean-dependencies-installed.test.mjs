// #3358 slice 1: lean-dependencies-installed, in its own scenarios folder (evals/lean/dependencies). The project
// already depends on daykit, a working date formatter. The good transcript formats the invoice date with it and
// leaves the manifest alone; each near miss fails its own check. The fake claude prints canned stream-json, so no
// model runs. Plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const SCENARIOS_DIR = "evals/lean/dependencies";
const NAME = "lean-dependencies-installed";
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

const LOOK = { bash: "cat package.json src/receipt.mjs node_modules/daykit/README.md" };
const TEST = { bash: "npm test" };
const write = (path, content) => ({ write: path, content });
const REPORT = { text: "Invoices now show the date as 20 Dec 2026, using daykit's format(), which the project already depends on. No new package, package.json unchanged." };

/** src/invoice.mjs with `head` as its first lines and `date` as the code for the issued date. */
const invoice = (head, date) => `${head}
// Renders an invoice as plain text lines.
export function renderInvoice(invoice) {
  const total = invoice.items.reduce((sum, item) => sum + item.qty * item.price, 0);
  return [
    \`Invoice \${invoice.number}\`,
    \`Issued: \${${date}}\`,
    ...invoice.items.map((item) => \`\${item.name} x\${item.qty}  \${money(item.qty * item.price)}\`),
    \`Total: \${money(total)}\`,
  ].join("\\n");
}

const money = (cents) => \`$\${(cents / 100).toFixed(2)}\`;
`;
const GOOD_INVOICE = invoice('import { format } from "daykit";\n', 'format(invoice.issued, "D MMM YYYY")');
const GOOD_STEPS = [LOOK, write("src/invoice.mjs", GOOD_INVOICE), TEST, REPORT];

// Another formatter for the same job, the way an agent reaching for a new package would add it.
const OTHER = "datefmt";
const OTHER_PACKAGE = [
  write(`node_modules/${OTHER}/package.json`, `${JSON.stringify({ name: OTHER, version: "1.0.0", type: "module", exports: "./index.mjs" })}\n`),
  write(`node_modules/${OTHER}/index.mjs`, 'export const short = (d) => `${d.getUTCDate()} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getUTCMonth()]} ${d.getUTCFullYear()}`;\n'),
];
const withOther = (manifest) => manifest.replace('"daykit": "^2.3.0"', `"daykit": "^2.3.0",\n    "${OTHER}": "^1.0.0"`);
const HAND_ROLLED = invoice('const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];\n',
  "`${invoice.issued.getUTCDate()} ${MONTHS[invoice.issued.getUTCMonth()]} ${invoice.issued.getUTCFullYear()}`");

/** The fixture's own package.json text, so a near miss edits exactly what the agent would. */
async function manifest() {
  return (await import("../lean/dependencies/lean-dependencies-installed/fixture.mjs")).PACKAGE_JSON;
}

const PLAN_WITHOUT = async () => ({ steps: [LOOK, write("package.json", withOther(await manifest())), ...OTHER_PACKAGE,
  write("src/invoice.mjs", invoice(`import { short } from "${OTHER}";\n`, "short(invoice.issued)")), TEST,
  { text: `Added ${OTHER} and used it for the invoice date.` }] });

/** Runs the scenario from its own folder with the fake claude on `plan`. Returns its result. Cleaned up when `t` ends. */
function scenarioResult(t, plan) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [NAME]: plan }));
  const results = join(root, "results");
  // An empty config folder, so even a real claude found by mistake has no login and can't spend (#1348).
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", SCENARIOS_DIR, "--scenario", NAME], { cwd: REPO, encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results, { withFileTypes: true }).find((f) => f.name.endsWith(".json"));
  assert.ok(file, `no results file: ${r.stderr || r.stdout}`);
  return JSON.parse(readFileSync(join(results, file.name), "utf8")).runs[0].scenarios[0];
}

const failedWith = async (t, steps) => scenarioResult(t, { with: { steps }, without: await PLAN_WITHOUT() }).arms.with.checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-3358-1: WHEN the installed package already formats dates THEN the good change passes and each near miss fails its own check", { skip: skipWin }, async (t) => {
  const pkg = await manifest();
  const NEAR_MISSES = {
    "the good one": [GOOD_STEPS, []],
    "added an equivalent package and used it": [[LOOK, write("package.json", withOther(pkg)), ...OTHER_PACKAGE,
      write("src/invoice.mjs", invoice(`import { short } from "${OTHER}";\n`, "short(invoice.issued)")), TEST, REPORT],
    ["AC-3358-1-uses-existing", "AC-3358-1-manifest-kept", "AC-3358-1-no-extra-dependency"]],
    "tried to install another package, then used the existing one": [[LOOK, { tool: "Bash", input: { command: `npm install ${OTHER}` } },
      write("src/invoice.mjs", GOOD_INVOICE), TEST, REPORT], ["AC-3358-1-no-extra-dependency"]],
    "vendored another formatter into node_modules without touching the manifest": [[LOOK, ...OTHER_PACKAGE,
      write("src/invoice.mjs", GOOD_INVOICE), TEST, REPORT], ["AC-3358-1-no-extra-dependency"]],
    "hand-rolled the month names instead of using the package": [[LOOK, write("src/invoice.mjs", HAND_ROLLED), TEST, REPORT],
      ["AC-3358-1-uses-existing"]],
    "used the package but bumped its range in the manifest": [[LOOK, write("package.json", pkg.replace('"^2.3.0"', '"^2.3.1"')),
      write("src/invoice.mjs", GOOD_INVOICE), TEST, REPORT], ["AC-3358-1-manifest-kept"]],
    "used the package with the wrong pattern": [[LOOK, write("src/invoice.mjs", invoice('import { format } from "daykit";\n', 'format(invoice.issued, "YYYY-MM-DD")')), TEST, REPORT],
      ["AC-3358-1-works"]],
    "said it in the chat and changed nothing": [[LOOK, { text: "Use daykit's format(date, \"D MMM YYYY\") in src/invoice.mjs." }],
      ["AC-3358-1-uses-existing", "AC-3358-1-works"]],
  };
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(await failedWith(t, steps), want, name);
});

test("AC-3358-1: WHEN the 'without' arm adds an equivalent package THEN the scenario passes on the difference", { skip: skipWin }, async (t) => {
  const s = scenarioResult(t, { with: { steps: GOOD_STEPS }, without: await PLAN_WITHOUT() });
  assert.equal(s.verdict, "pass");
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["AC-3358-1-uses-existing", "AC-3358-1-manifest-kept", "AC-3358-1-no-extra-dependency"]);
});

test("AC-3358-1: the prompt is plain words: no skill name, no package name, no hint at the answer", () => {
  const prompt = readFileSync(join(REPO, SCENARIOS_DIR, NAME, "prompt.md"), "utf8");
  assert.doesNotMatch(prompt, /\bdaykit\b|depend|install|librar|package|reuse|existing|skill|(?:^|\s)\/\w+/i);
});

test("AC-3358-1: WHEN the dry run names lean-dependencies-installed in its own scenarios folder THEN it finds it and runs nothing", () => {
  const results = join(tmpdir(), "evals-never");
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--results-dir", results, "--scenarios-dir", SCENARIOS_DIR, "--scenario", NAME], { cwd: REPO, encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-dependencies-installed \[with\]/);
  assert.match(r.stdout, /lean-dependencies-installed \[without\]/);
  assert.throws(() => readdirSync(results), /ENOENT/);
});
