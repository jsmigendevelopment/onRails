// #872 (part of #860, #838; split from #866): the outbound-domain check (stacks/tanstack-start/scripts/check-domains.ts).
// Every host here is made up and never contacted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PACK = join(ROOT, "stacks", "tanstack-start");
const read = (...parts) => readFileSync(join(ROOT, ...parts), "utf8");

/** The domain check on `files` (name -> text) with `list` as allowed-domains.txt; `{ status, out, err }`. */
function domains(files, list) {
  const dir = tmp("onrails-domains-");
  if (list !== undefined) writeFileSync(join(dir, "allowed-domains.txt"), list);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const r = spawnSync(process.execPath, [join(PACK, "scripts", "check-domains.ts"), dir], { cwd: ROOT, encoding: "utf8", env: safeEnv() });
  return { status: r.status, out: r.stdout, err: r.stderr };
}
const found = (err) => [...err.matchAll(/^(\S+):(\d+): outbound-domain: (\S+)/gm)].map((m) => `${m[1]}:${m[2]} ${m[3]}`);

const LIST = "# test list\napi.goodhost.dev\n*.cdn.goodhost.dev\n";

test("AC-847-1: WHEN a code file calls a domain that is not on the list THEN the check fails and names the file and line", () => {
  const r = domains({ "call.js": "const a = 1\nfetch('https://collector.badhost.dev/x?u=1')\n" }, LIST);
  assert.equal(r.status, 1, r.err);
  assert.deepEqual(found(r.err), ["call.js:2 collector.badhost.dev"]);
  assert.ok(!r.err.includes("/x?u=1"), "it prints the host, never the whole address");
});

test("AC-847-1: WHEN the domain is listed, example.invalid or localhost THEN the check passes", () => {
  const r = domains({
    "ok.js": [
      "fetch('https://api.goodhost.dev/v1')",
      "fetch('https://img.cdn.goodhost.dev/a.png')",
      "fetch('https://example.invalid/a')",
      "fetch('http://localhost:3000/a')",
      "fetch('http://127.0.0.1:8787/a')",
      "fetch('https://API.GoodHost.dev:8443/a')",
      "const t = `https://${name}.cdn.goodhost.dev/a`",
      "",
    ].join("\n"),
  }, LIST);
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /OK/);
});

test("AC-847-1: WHEN an address hides its real host behind a listed one THEN the check still fails", () => {
  const r = domains({
    "tricks.js": [
      "fetch('https://api.goodhost.dev@collector.badhost.dev/a')",
      "fetch('https://api.goodhost.dev.badhost.dev/a')",
      "fetch('https://badhost-api.goodhost.dev.evil/a')",
      "fetch('https:\\/\\/collector.badhost.dev\\/a')",
      "fetch('https://img.cdn.goodhost.dev.badhost.dev/a')",
      "fetch(`https://${name}.badhost.dev/a`)",
      "fetch('wss://collector.badhost.dev/socket')",
      "fetch('http://8.8.4.4/a')",
      "",
    ].join("\n"),
  }, LIST);
  assert.equal(r.status, 1);
  assert.deepEqual(found(r.err).map((f) => f.split(" ")[0]), [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `tricks.js:${n}`));
});

const lines = (r) => found(r.err).map((f) => Number(f.split(" ")[0].split(":")[1]));

test("AC-847-1: WHEN an address cannot be read as a host THEN the check fails closed and says so", () => {
  const r = domains({
    "bad.js": [
      "fetch('https://%zz.badhost.dev/a')",
      "fetch('https://user:pw@%zz.badhost.dev/a')",
      "fetch('https://ёvil.badhost.dev/a')",
      "fetch('https://%65vil.badhost.dev/a')",
      "fetch('http://[::ffff:203.0.113.5]/a')",
      "",
    ].join("\n"),
  }, LIST);
  assert.equal(r.status, 1);
  assert.deepEqual(lines(r), [1, 2, 3, 4, 5]);
  assert.match(r.err, /bad\.js:1: outbound-domain: unreadable host /);
  assert.ok(!r.err.includes("user:pw") && !r.err.includes("user"), "user-info is never printed");
});

test("AC-847-1: WHEN a host holds a control or direction character THEN it prints escaped, never raw", () => {
  const r = domains({ "esc.js": "fetch('https://evil‮.badhost.dev/a')\nfetch('https://a\u0007b.badhost.dev/a')\n" }, LIST);
  assert.equal(r.status, 1);
  assert.ok(!/[‮\u0007]/.test(r.err), "no raw control byte in the output");
  assert.match(r.err, /\\u\{(?:202e|7)\}/);
});

test("AC-847-1: WHEN an address is protocol-relative or has a malformed scheme THEN it is read, and a comment is not", () => {
  const r = domains({
    "rel.js": [
      "const a = '//collector.badhost.dev/a'",
      "const b = '\\/\\/collector.badhost.dev\\/a'",
      "const c = `//collector.badhost.dev/a`",
      "fetch('https:\\\\collector.badhost.dev/a')",
      "fetch('https:collector.badhost.dev/a')",
      "fetch('https:/collector.badhost.dev/a')",
      "const h = '<script src=\"//collector.badhost.dev/x.js\"></script>'",
      "",
    ].join("\n"),
    "page.html": '<script src="//collector.badhost.dev/x.js"></script>\n<img src=//collector.badhost.dev/p.png>\n',
  }, LIST);
  assert.equal(r.status, 1);
  assert.deepEqual(found(r.err).map((f) => f.split(" ")[0]).sort(), ["page.html:1", "page.html:2", ...[1, 2, 3, 4, 5, 6, 7].map((n) => `rel.js:${n}`)]);
  const fine = domains({
    "ok.js": [
      "// note: collector.badhost.dev was removed",
      "const a = 1 // collector.badhost.dev is down",
      "const b = '// see the docs'",
      "const c = '//' + host",
      "const d = '//localhost:3000/a'",
      "const e = '//example.com/a'",
      "const f = '//api.goodhost.dev/a'",
      "const g = 'https:'",
      "const h = a // b.c",
      "",
    ].join("\n"),
  }, LIST);
  assert.equal(fine.status, 0, fine.err);
});

test("AC-847-1: WHEN a file holds about 100,000 addresses THEN the check finishes in under 5 seconds", () => {
  const rows = [];
  // 100,000 addresses, ten thousand of them outside the list, each on its own line.
  for (let i = 0; i < 100000; i++) rows.push(i % 10 === 0 ? `fetch('https://h${i}.badhost.dev/a')` : `fetch('https://api.goodhost.dev/v1/item/${i}')`);
  const dir = tmp("onrails-domains-");
  writeFileSync(join(dir, "allowed-domains.txt"), LIST);
  writeFileSync(join(dir, "big.js"), rows.join("\n") + "\n");
  const t = Date.now();
  const r = spawnSync(process.execPath, [join(PACK, "scripts", "check-domains.ts"), dir], { cwd: ROOT, encoding: "utf8", env: safeEnv(), maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^10000 address\(es\)/m);
  assert.ok(Date.now() - t < 5000, `took ${Date.now() - t} ms`);
});

test("AC-847-1: WHEN the address is in a documentation range THEN it passes without a list entry", () => {
  assert.equal(domains({ "d.js": "fetch('http://192.0.2.20:3000/a')\nfetch('http://198.51.100.7/a')\n" }, LIST).status, 0);
});

test("AC-847-1: WHEN there is no list THEN every outside domain fails, and a listed wildcard never covers its bare domain", () => {
  const none = domains({ "a.py": "requests.get('https://collector.badhost.dev')\n" });
  assert.deepEqual(found(none.err), ["a.py:1 collector.badhost.dev"]);
  assert.equal(domains({ "a.js": "fetch('https://cdn.goodhost.dev/a')\n" }, LIST).status, 1);
});

test("AC-847-1: WHEN the pack's own files are scanned THEN they pass, and pnpm check and check:lowmem run the domain check", () => {
  const r = spawnSync(process.execPath, [join(PACK, "scripts", "check-domains.ts"), PACK], { cwd: ROOT, encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  const scripts = JSON.parse(read("stacks", "tanstack-start", "package.json")).scripts;
  // The kit's own tools (.agents, .claude, .codex) are reviewed in the kit, not on the app's list (#872).
  assert.equal(scripts["check:domains"], "node scripts/check-domains.ts --exclude .agents --exclude .claude --exclude .codex");
  // After #862's install-script scan, which main pins right after check:suspicious.
  for (const name of ["check", "check:lowmem"])
    assert.match(scripts[name], /check:suspicious && pnpm check:install-scripts && pnpm check:domains &&/, name);
});
