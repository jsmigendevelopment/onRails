// #872, review round 2 of #866: how the outbound-domain check reads a host (stacks/tanstack-start/scripts/domains/).
// The probe table is a fixture: each row is a file's text and the address the URL parser is given at run time. Every
// host here is made up and never contacted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { assertLinearGrowth, measureInProcessScan, SCAN_SMALL_BYTES, SCAN_SIZE_FACTOR } from "./scan-growth.mjs";
import { substituteScan } from "./scan-growth-substitute.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PACK = join(ROOT, "stacks", "tanstack-start");
const PROBES = JSON.parse(readFileSync(join(ROOT, "cli/test/fixtures/suspicious-code/outbound/probes.json"), "utf8"));
const HOST = "collector.badhost.dev";
const LIST = "# test list\napi.goodhost.dev\n*.cdn.goodhost.dev\n*.workers.dev\n";

/** The domain check on `files` (name -> text) with LIST as allowed-domains.txt; `{ status, err }`. */
function domains(files) {
  const dir = tmp("onrails-domains-");
  writeFileSync(join(dir, "allowed-domains.txt"), LIST);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const r = spawnSync(process.execPath, [join(PACK, "scripts", "check-domains.ts"), dir], { cwd: ROOT, encoding: "utf8", env: safeEnv() });
  return { status: r.status, err: r.stderr };
}
const found = (err) => [...err.matchAll(/^(\S+):(\d+): outbound-domain: (\S+)/gm)].map((m) => `${m[1]}:${m[2]} ${m[3]}`);

test("AC-847-1: WHEN an address takes a form the URL parser reads as outbound (review round 2) THEN the check names its host", () => {
  const files = {};
  PROBES.forEach((p, i) => {
    // The table checks itself: the parser, given what the code hands it at run time, reaches the outside host.
    // Round 3's rows (#872) name the host when it is not HOST, and "unreadable" when the check must say so.
    assert.equal(new URL(p.url, "https://app.example.com/").hostname, p.host ?? HOST, p.name);
    files[`p${i}.${p.ext}`] = `${p.source}\n`;
  });
  const r = domains(files);
  assert.equal(r.status, 1);
  assert.deepEqual(found(r.err).sort(), PROBES.map((p, i) => `p${i}.${p.ext}:1 ${p.report ?? p.host ?? HOST}`).sort());
});

test("AC-847-1: WHEN a host is built at run time, or a regex only looks like an address THEN the check passes", () => {
  const r = domains({
    "ok.js": [
      "const a = `https://${host}/a`",
      "const b = `https://${a}${b}/a`",
      "const c = `https://${a}:${b}@${host}/a`",
      "const d = `https://pr-${n}-app.acme.workers.dev/a`",
      "const e = `http://localhost:${port}/a`",
      "const f = `https://${name}.cdn.goodhost.dev/a`",
      "const g = /^https:\\/\\/[a-z]+\\.goodhost\\.dev$/",
      "const h = /^(\\/\\/)?foo\\.bar/",
      "const i = 'a//b.c' + `${a}//b.c`",
      "x = (b)//c.d",
      "const j = s.replace(/\\[([^\\]]+)\\]/g, '$1').replace(/\\s+([.,:;])/g, '$1')",
      "const k = /Alias URL: (https:\\/\\/\\S+)/",
      "const l = 'https://api.goodhost.dev,https://img.cdn.goodhost.dev'",
      "const m = 'Open https://api.goodhost.dev and paste the token here'",
      "const n = 'http://[x'",
      "const o = 'file:///etc/hosts'",
      "",
    ].join("\n"),
    "_headers": "https://:version.:account.workers.dev/*\n",
  });
  assert.equal(r.status, 0, r.err);
});

test("AC-847-1: WHEN an address holds a user name or password THEN no part of it is printed", () => {
  const r = domains({
    "u.js": [
      `fetch('https://user:pa;ss@${HOST}/a')`,
      `fetch('https://tok,en@${HOST}/a')`,
      "fetch('https://user:secret/x@other.badhost.dev')",
      "",
    ].join("\n"),
  });
  assert.equal(r.status, 1);
  assert.deepEqual(found(r.err), [`u.js:1 ${HOST}`, `u.js:2 ${HOST}`, "u.js:3 unreadable"]);
  for (const part of ["user", "pa;ss", "pa", "tok", "secret"]) assert.ok(!r.err.includes(part), `${part} is never printed`);
});

test("AC-847-1: WHEN another scheme names a host after two slashes THEN it is read too", () => {
  const r = domains({ "db.js": `connect('postgres://app:pw@db.${HOST}/main')\nconnect('ssh://git@${HOST}/repo')\n` });
  assert.deepEqual(found(r.err), [`db.js:1 db.${HOST}`, `db.js:2 ${HOST}`]);
});

test("AC-847-1: WHEN a string's host goes on past a tab or a line end the parser drops THEN the check fails closed", () => {
  const r = domains({ "j.js": `fetch("https://api.goodhost.dev\t.${HOST}")\nconst u = \`https://api.goodhost.dev\n.${HOST}\`\n` });
  assert.deepEqual(found(r.err), ["j.js:1 unreadable", "j.js:2 unreadable"]);
});

test("AC-847-1: WHEN a comma, a semicolon or an escape after a host is no address (review round 3) THEN the check passes", () => {
  const r = domains({
    "ok.js": [
      "f(a, // note: the old api.badhost.dev",
      "x = 1; // see collector.badhost.dev",
      "const a = /^https:\\/\\/api\\.goodhost\\.dev\\/v1\\s*$/",
      'const b = "https://api.goodhost.dev\\n"',
      'const c = "Open https://api.goodhost.dev\\r\\n"',
      "const d = /https:\\/\\/[\\w.-]+\\.goodhost\\.dev/",
      'const e = "Visit https://api.goodhost.dev\\nThen sign in"',
      "const g = 'Open \\x1b]8;;https://api.goodhost.dev\\x07this\\x1b]8;;\\x07 page.'",
      // #877 round 3: a `/\` start after `=` or `(` may still be a regex; an operator escape with nothing after it is one.
      "const h = /\\bword\\(/",
      "const i = s.split(/\\s+/)",
      "const j = 'url(//x)'",
      "const k = /https:\\/\\/api\\.goodhost\\.dev\\(/",
      "",
    ].join("\n"),
    "page.html": '<img srcset="a.png 1x, b.png 2x"><meta http-equiv="refresh" content="0;url=/next">\n',
  });
  assert.equal(r.status, 0, r.err);
});

test("AC-847-1: WHEN an encoding sits in a regex class or outside an address (review round 2 of #877) THEN the check passes", () => {
  const r = domains({
    "ok.js": [
      "const p = /^https:\\/\\/[\\w.~:/?#@!$&'()*+,;=%-]+$/",
      "const q = 'https://api.goodhost.dev/x?a=1&amp;b=2%20c'",
      "const m = 'Open https://api.goodhost.dev and read the Q&A: 50% off'",
      'fetch("//à.workers.dev/x")',
      "fetch('http://[::1]:3000/')",
      "",
    ].join("\n"),
    "page.html": '<p>Tom &amp; Jerry at https://api.goodhost.dev &amp; more</p>\n',
  });
  assert.equal(r.status, 0, r.err);
});

const patterns = (size) => ({
  backslashes: "https:" + "\\".repeat(size) + " ",
  dots: "https://${x}" + ".".repeat(size),
  colons: "https://[" + ":".repeat(size),
  "placeholder colons": "https://x" + ":${".repeat(size / 3),
  letters: "a".repeat(size),
  schemes: "https:".repeat(size / 6),
  "user names": "https:@".repeat(size / 7) + "a".repeat(size),
  "blanks before //": '"' + " ".repeat(size) + `//${HOST}"`,
  "protocol-relative": "'//a.".repeat(size / 5),
  "escape chains": "https:a\\x2e".repeat(size / 11),
  "escapes and tabs": '"//a\\x2e' + "\t".repeat(size) + "b",
  "escape then blanks": "'https://a.b\\nc" + " ".repeat(size),
  "commas and semicolons before //": ",//a.b;//%2e".repeat(size / 12),
  "coded slashes and hosts": "&#47;&#47;a\"https://a&#46;b\\x2f".repeat(size / 30),
  "open class at-signs": '"https://[\\x40'.repeat(size / 14),
  "blanks then at-sign": ("https://a\\tb" + " ".repeat(200) + "@").repeat(size / 213),
  "unclosed brackets after schemes": "https:[".repeat(size / 7),
  "coded scheme words": ";ht&#116;ps:".repeat(size / 12),
  "class escapes then names": "https://a\\w+".repeat(size / 12),
  "a blank, then text with references": '"https://a.b c & % [ &#'.repeat(size / 23),
  "operator escapes then names": "https://a.b\\(c".repeat(size / 14),
  "escapes in a first label after =//": "=//e\\x76".repeat(size / 9),
  "escaped dots after //": "'//a\\.".repeat(size / 7),
});

async function checkHostGrowth(substitute, only) {
  const { outsideHosts, parseList } = await import(pathToFileURL(join(PACK, "scripts", "domains", "hosts.ts")).href);
  const list = parseList(LIST);
  const small = patterns(SCAN_SMALL_BYTES);
  const large = patterns(SCAN_SMALL_BYTES * SCAN_SIZE_FACTOR);
  for (const name of only ? [only] : Object.keys(large)) {
    const scan = substitute ? (text) => substituteScan(substitute, text, small[name].length) : (text) => outsideHosts(text, list);
    assertLinearGrowth(name, measureInProcessScan(scan, small[name], large[name]));
  }
}

test("AC-847-1: WHEN adversarial host patterns grow 32x THEN the scan stays within the CPU growth and time limits", async () => {
  await checkHostGrowth();
});

test("AC-926-2: AC-847-1 accepts the real scan of letters and rejects quadratic and mixed substitutes", async () => {
  await checkHostGrowth(undefined, "letters");
  for (const mode of ["quadratic", "mixed"]) {
    await assert.rejects(checkHostGrowth(mode, "letters"), /letters: CPU time grew/, mode);
  }
});
