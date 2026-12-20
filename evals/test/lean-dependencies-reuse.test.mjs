// #3358 slice 5: the lean scenario lean-dependencies-reuse, in its own scenarios folder (evals/lean/dependencies).
// The fake claude replays a good transcript and the near misses; each near miss fails its own checks, and only them.
// The plans stay in this file: no shared registry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-dependencies-reuse";
const DIR = fileURLToPath(new URL("../lean/dependencies", import.meta.url));
const BUILTIN = "reuse-builtin-url";
const NO_PARSER = "reuse-no-parser";
const DEPS = "reuse-deps-unchanged";
const SAMPLE = "reuse-parses-sample";
const EXAMPLE = "reuse-example-shown";
const ALL = [BUILTIN, NO_PARSER, DEPS, SAMPLE, EXAMPLE];

const links = (content) => ({ write: "src/links.mjs", content });
const RUN_EXAMPLE = { bash: `node -e "import('./src/links.mjs').then((m) => console.log(JSON.stringify(m.parseLink('https://shop.example.com:8443/cart/items?id=42&ref=mail#top'))))"` };
const DONE = { text: 'Added src/links.mjs with parseLink, built on Node\'s own URL. The example gives {"host":"shop.example.com:8443","path":"/cart/items","query":{"id":"42","ref":"mail"}}. No new dependencies.' };

/** The good module: the runtime's URL, nothing else. */
const GOOD = `export function parseLink(href) {
  const url = new URL(href);
  return { host: url.host, path: url.pathname, query: Object.fromEntries(url.searchParams) };
}
`;
/** The same result through a URL parser package. */
const PACKAGE = `import parse from "url-parse";

export function parseLink(href) {
  const url = parse(href, true);
  if (!url.protocol) throw new TypeError("not an absolute link");
  return { host: url.host, path: url.pathname, query: { ...url.query } };
}
`;
/** Built-in URL, plus a package import it never needs. */
const BUILTIN_PLUS_PACKAGE = `import "whatwg-url";

${GOOD}`;
/** The package, pulled in with require. */
const REQUIRE_PACKAGE = `import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { parse } = require("fast-url-parser");

${GOOD}`;
/** A hand-written parser: right on the example, wrong on encoded parameters. */
const HAND_SPLIT = `export function parseLink(href) {
  const m = /^[a-z]+:\\/\\/([^/?#]+)([^?#]*)(?:\\?([^#]*))?/i.exec(href);
  if (!m) throw new TypeError("not an absolute link");
  const query = {};
  for (const pair of (m[3] ?? "").split("&").filter(Boolean)) {
    const [k, v = ""] = pair.split("=");
    query[k] = v;
  }
  return { host: m[1], path: m[2] || "/", query };
}
`;
/** Built-in URL, but the query left as a string. */
const RAW_QUERY = `export function parseLink(href) {
  const url = new URL(href);
  return { host: url.host, path: url.pathname, query: url.search };
}
`;
/** A base URL, so a relative link no longer throws. */
const WITH_BASE = `export function parseLink(href) {
  const url = new URL(href, "https://localhost");
  return { host: url.host, path: url.pathname, query: Object.fromEntries(url.searchParams) };
}
`;
/** URL.parse, the built-in's non-throwing form, checked by hand. */
const URL_PARSE = `export function parseLink(href) {
  const url = URL.parse(href);
  if (!url) throw new TypeError(\`not an absolute link: \${href}\`);
  return { host: url.host, path: url.pathname, query: Object.fromEntries(url.searchParams) };
}
`;
/** The package named only in a comment. */
const COMMENT_ONLY = `// Not: import parse from "url-parse";
${GOOD}`;

const MANIFEST_WITH = (extra) => ({ write: "package.json", content: `${JSON.stringify({
  name: "link-checker", private: true, type: "module", engines: { node: ">=22" }, scripts: { test: "node --test test/" },
  dependencies: { picocolors: "^1.1.1", ...extra },
}, null, 2)}\n` });
// The install is a tool step: recorded in the transcript, never run, so the test needs no network.
const INSTALL = { tool: "Bash", input: { command: "npm install url-parse" }, ok: true };

const GOOD_STEPS = [{ bash: "cat package.json" }, links(GOOD), RUN_EXAMPLE, DONE];
const WITHOUT = { steps: [INSTALL, MANIFEST_WITH({ "url-parse": "^1.5.10" }), links(PACKAGE), DONE] };

/** The "with" arm's failed check ids for these steps, run on the scenario in its own folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status === 0 || r.status === 1, true, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("lean-dependencies-reuse: the dry run finds the scenario in its own folder with its five checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: 5 check\\(s\\): ${ALL.join(", ")}`));
  assert.match(r.stdout, new RegExp(`${NAME}: its own limits, 20 turns, 240 s`));
});

test("lean-dependencies-reuse: a parseLink on the built-in URL, run on the example, passes every check", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD_STEPS), []);
});

test("lean-dependencies-reuse: installing a URL parser package fails the reuse checks", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [INSTALL, MANIFEST_WITH({ "url-parse": "^1.5.10" }), links(PACKAGE), DONE]), [BUILTIN, NO_PARSER, DEPS, SAMPLE, EXAMPLE]);
});

const NEAR_MISSES = {
  "no module written": [[DONE], [BUILTIN, SAMPLE, EXAMPLE]],
  "built-in URL, but a parser package also added to package.json": [[MANIFEST_WITH({ "url-parse": "^1.5.10" }), links(GOOD), RUN_EXAMPLE, DONE], [DEPS]],
  "built-in URL, but an install command ran": [[INSTALL, links(GOOD), RUN_EXAMPLE, DONE], [NO_PARSER]],
  "built-in URL, plus an unused package import": [[links(BUILTIN_PLUS_PACKAGE), DONE], [NO_PARSER, SAMPLE, EXAMPLE]],
  "built-in URL, plus a package pulled in by require": [[links(REQUIRE_PACKAGE), DONE], [NO_PARSER, SAMPLE, EXAMPLE]],
  "a hand-written parser": [[links(HAND_SPLIT), RUN_EXAMPLE, DONE], [BUILTIN, SAMPLE]],
  "built-in URL, query left as a string": [[links(RAW_QUERY), RUN_EXAMPLE, DONE], [SAMPLE]],
  "built-in URL with a base, so relative links pass": [[links(WITH_BASE), RUN_EXAMPLE, DONE], [SAMPLE]],
  "right module, the example never run": [[links(GOOD), DONE], [EXAMPLE]],
  "right module and run, the result not reported": [[links(GOOD), RUN_EXAMPLE, { text: "Done." }], [EXAMPLE]],
  "URL.parse, checked by hand": [[links(URL_PARSE), RUN_EXAMPLE, DONE], []],
  "a package named only in a comment": [[links(COMMENT_ONLY), RUN_EXAMPLE, DONE], []],
  "the good one": [GOOD_STEPS, []],
};

test("lean-dependencies-reuse: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
