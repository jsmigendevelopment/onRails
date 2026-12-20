import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const scripts = fileURLToPath(new URL("../../.agents/skills/research/scripts/", import.meta.url));
const script = join(scripts, "research-lookup.mjs");
const { buildCatalogue, catalogueProblems, refOf } = await import(join(scripts, "research-catalogue.mjs"));
const { buildPacket, lookup, requireReceipt, writeReceipt } = await import(join(scripts, "research-lookup.mjs"));
const { runOne, sweep } = await import(join(scripts, "research-dispatch.mjs"));

const TODAY = "2026-12-18";
const HEADER = "| Dossier | Question | Decision | Date | Status | Re-check | Author model · effort | Project |\n|---|---|---|---|---|---|---|---|\n";
const ROWS = [
  ["auth-provider", "Which auth provider should the app use for sign-in?", "Clerk", "current", "2027-03-01", "Tags: auth, login"],
  ["edge-database", "Which database fits a Cloudflare edge app?", "D1 with Drizzle", "current", "2027-02-01", "Tags: storage"],
  ["payment-processor", "Which payment processor handles subscriptions?", "Stripe", "current", "2026-11-01", "Tags: billing"],
];

/** A fixture library: research/README.md, one dossier per row, and its catalogue. */
function library(rows = ROWS, { catalogue = true } = {}) {
  const root = tmp("lookup-library-");
  mkdirSync(join(root, "research"));
  const lines = rows.map(([slug, q, d, status, recheck]) => `| [${slug}](${slug}.md) | ${q} | ${d} | 2026-10-01 | ${status} | ${recheck} | m · high | app |`);
  writeFileSync(join(root, "research", "README.md"), `# Research\n\n${HEADER}${lines.join("\n")}\n`);
  for (const [slug, q, d, , , tags] of rows) writeFileSync(join(root, "research", `${slug}.md`), `# ${q}\n\n${tags}\n\nWe chose ${d}.\n`);
  if (catalogue) spawnSync(process.execPath, [join(scripts, "research-catalogue.mjs"), root], { encoding: "utf8" });
  return root;
}

function run(args, home = tmp("lookup-home-")) {
  const out = spawnSync(process.execPath, [script, ...args, "--today", TODAY, "--receipts", join(home, "receipts")], { encoding: "utf8", env: safeEnv({ HOME: home, USERPROFILE: home }) });
  return { code: out.status, out: out.stdout, err: out.stderr, home };
}

test("AC-2068-1: WHEN the library has the topic THEN the lookup exits 0 with the dossier, status, re-check and path", () => {
  const r = run(["Which auth provider for sign-in?", "--library", library()]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^hit\n {2}auth-provider \(status current, re-check 2027-03-01\) research\/auth-provider\.md · ref r-[0-9a-f]{10}\n$/);
});

test("AC-2068-1: WHEN no dossier covers the question THEN it exits 1 with exactly 'not found in the library'", () => {
  const r = run(["How do we resize images on upload?", "--library", library()]);
  assert.equal(r.code, 1);
  assert.equal(r.out, "not found in the library\n");
});

test("AC-2068-5: a missing or fallen-behind catalogue is unavailable (2), never 'not found'", () => {
  const missing = run(["How do we resize images on upload?", "--library", library(ROWS, { catalogue: false })]);
  assert.equal(missing.code, 2);
  assert.match(missing.out, /^library unavailable or incomplete: no index\.json catalogue/);
  const behind = library();
  writeFileSync(join(behind, "research", "image-resizing.md"), "# How do we resize images on upload?\n");
  const r = run(["How do we resize images on upload?", "--library", behind]);
  assert.equal(r.code, 2);
  assert.match(r.out, /fallen behind/);
});

test("AC-2068-5: a weak match is possible (3), a past re-check is stale (5) and bad arguments exit 4", () => {
  const lib = library();
  const possible = run(["Should the edge cache images?", "--library", lib]);
  assert.equal(possible.code, 3, possible.out);
  assert.match(possible.out, /^possible related research — no confirmed match\n {2}edge-database/);
  const stale = run(["Which payment processor for subscriptions?", "--library", lib]);
  assert.equal(stale.code, 5);
  assert.match(stale.out, /^stale research — re-check due\n {2}payment-processor \(status current, re-check 2026-11-01\)/);
  assert.equal(run(["--bogus"]).code, 4);
  assert.equal(run([]).code, 4);
});

test("AC-3208-1: WHEN a draft or unknown record ties a verified applicable current record THEN the current answer wins in either order", () => {
  const entry = (ref, status, apps = []) => ({ ref, question: "Which queue should background jobs use?", decision: `${ref} queue`, status, recheck: "2027-06-01", apps, tags: [] });
  const question = "Which queue for background jobs?";
  const ask = (entries, project) => lookup({ question, packet: { schema: "research-packet/1", revision: "rev1", entries }, project, today: TODAY });
  for (const lead of [entry("r-draft", "draft"), entry("r-unknown", "unknown"), entry("r-other", "current", ["other-app"])]) {
    for (const entries of [[lead, entry("r-current", "current")], [entry("r-current", "current"), lead]]) {
      const r = ask(entries, "owner/app");
      assert.equal(r.state, "hit", `${lead.ref} first=${entries[0].ref}`);
      assert.equal(r.matches[0].entry.ref, "r-current");
    }
    const alone = ask([lead], "owner/app");
    assert.notEqual(alone.state, "hit", `${lead.ref} alone must stay a lead`);
    assert.equal(alone.state, "possible");
    assert.equal(alone.code, 3);
  }
  // A record naming this project is applicable; with no project given, any current record is.
  assert.equal(ask([entry("r-mine", "current", ["app"])], "owner/app").state, "hit");
  assert.equal(ask([entry("r-other", "current", ["other-app"])]).state, "hit");
  // Same on a library, whichever slug sorts first, and the receipt records the current answer.
  for (const [draft, current] of [["a-queue-draft", "b-queue-current"], ["b-queue-draft", "a-queue-current"]]) {
    const rows = [[draft, "Which queue should background jobs use?", "Kafka", "draft", "2027-06-01", "Tags: queue"],
      [current, "Which queue should background jobs use?", "Cloudflare Queues", "current", "2027-06-01", "Tags: queue"]];
    const r = run([question, "--library", library(rows)]);
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, new RegExp(`^hit\\n {2}${current} \\(status current`));
    const lead = run([question, "--library", library(rows.slice(0, 1))]);
    assert.equal(lead.code, 3, lead.out);
    assert.match(lead.out, new RegExp(`^possible related research — no confirmed match\\n {2}${draft} \\(status draft`));
  }
});

test("AC-2068-3: WHEN a cloud job has no library THEN it answers from the packet with opaque references only", () => {
  const lib = library();
  const result = lookup({ question: "Which database for a Cloudflare edge app?", library: lib, today: TODAY });
  const packet = buildPacket(result, "owner/app#12");
  const text = JSON.stringify(packet);
  assert.doesNotMatch(text, /edge-database|research\/|lookup-library/);
  const cloud = tmp("lookup-cloud-");
  writeFileSync(join(cloud, "packet.json"), text);
  const r = run(["Which database for a Cloudflare edge app?", "--packet", join(cloud, "packet.json")], cloud);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(r.out, `hit\n  ${refOf("edge-database")} (status current, re-check 2027-02-01): D1 with Drizzle\n`);
  const gap = run(["How do we resize images on upload?", "--packet", join(cloud, "packet.json")], cloud);
  assert.equal(gap.code, 2);
  assert.match(gap.out, /access gap/);
  const none = run(["Which database for a Cloudflare edge app?"], tmp("lookup-empty-home-"));
  assert.equal(none.code, 2);
  assert.match(none.out, /access gap: no library on this machine and no decision packet/);
});

test("AC-2068-6: every lookup writes a receipt, and research without one is refused", () => {
  const dir = tmp("lookup-receipts-");
  assert.equal(requireReceipt("owner/app#3", dir).ok, false);
  assert.match(requireReceipt("owner/app#3", dir).why, /^research launch refused: no lookup receipt/);
  const miss = lookup({ question: "How do we resize images on upload?", library: library(), today: TODAY });
  const receipt = writeReceipt(miss, { question: "How do we resize images on upload?", task: "owner/app#3", role: "build", dir });
  assert.deepEqual(Object.keys(receipt), ["at", "task", "role", "query_hash", "catalogue_revision", "state", "matches", "chosen"]);
  assert.doesNotMatch(readFileSync(join(dir, "owner_app_3.jsonl"), "utf8"), /resize|images/);
  assert.equal(requireReceipt("owner/app#3", dir).ok, true);
  const hit = lookup({ question: "Which auth provider for sign-in?", library: library(), today: TODAY });
  writeReceipt(hit, { question: "Which auth provider for sign-in?", task: "owner/app#3", dir });
  assert.match(requireReceipt("owner/app#3", dir).why, /already answers it \(r-[0-9a-f]{10}\)/);
});

test("AC-2068-6: the dispatcher refuses a run with no lookup receipt and makes no model call on a hit", () => {
  const issue = { number: 5, state: "open", title: "CTO: auth", created_at: "2026-12-18T11:50:00Z", labels: [{ name: "research" }], body: "Which auth provider?\n\nLibrary checked: none." };
  const calls = [];
  const gh = (args, input) => { calls.push(input ? JSON.parse(input).body : null); return "{}"; };
  const go = (lookupResult) => {
    const dir = tmp("lookup-dispatch-");
    const launched = [];
    sweep({ repo: "owner/app", project: tmp("lookup-project-"), dir, issues: [issue], gh, launch: (n, token) => launched.push(token), now: Date.parse(`${TODAY}T12:00:00Z`) });
    let model = 0;
    const out = runOne({ repo: "owner/app", dir, issue: 5, token: launched[0], gh, now: () => Date.parse(`${TODAY}T12:00:00Z`),
      readIssue: () => issue, lookup: () => lookupResult, mainSha: () => null, runModel: () => { model += 1; return "x"; },
      libraryFolder: () => ({ folder: tmp("lookup-lib-") }), restricted: { terms: [] } });
    return { out, model };
  };
  const refused = go({ state: "miss", receipt: null });
  assert.equal(refused.out.code, 1);
  assert.equal(refused.model, 0);
  assert.match(calls.filter(Boolean).at(-1), /no lookup receipt/);
  const hit = go({ state: "hit", ref: "r-0123456789", receipt: { state: "hit" } });
  assert.equal(hit.out.code, 0);
  assert.equal(hit.model, 0);
  assert.match(calls.filter(Boolean).at(-1), /^The research library already answers this question\. Library reference: `r-0123456789`/);
});

test("AC-2068-4: the library's check fails when the catalogue falls behind its README index", () => {
  const lib = library();
  assert.deepEqual(catalogueProblems(lib), []);
  assert.deepEqual(buildCatalogue(lib).entries.find((e) => e.slug === "auth-provider").tags, ["auth", "login"]);
  writeFileSync(join(lib, "research", "README.md"), `# Research\n\n${HEADER}`);
  assert.match(catalogueProblems(lib)[0], /^index\.json is out of date/);
});

// The grill lives in idea's references since #2548.
const SKILLS = ["build/SKILL.md", "idea/references/grill.md", "idea/references/stack.md", "issues/SKILL.md", "diagnose/SKILL.md", "coordinate/SKILL.md"];

test("AC-2068-2: each skill that meets unknowns names the lookup before any guess or new research", () => {
  for (const name of SKILLS) {
    const text = readFileSync(new URL(`../../.agents/skills/${name}`, import.meta.url), "utf8");
    assert.match(text, /research\/scripts\/research-lookup\.mjs/, `${name} must name research-lookup.mjs`);
  }
  const rules = readFileSync(new URL("../../AGENTS.md", import.meta.url), "utf8");
  assert.match(rules, /research-lookup\.mjs/);
});
