// #3251 slice 3 (M1): prepare a self-contained cloud question with fewer bytes.
//
// Route (current instructions): coordinate's loop step 2 (references/dispatch.md, "Dispatching a cloud job? Load
// [cloud-packet.md](cloud-packet.md) first") sends the coordinator to references/cloud-packet.md before it dispatches a
// cloud job. The reference is the whole procedure: build the packet with research-lookup.mjs, paste its JSON as
// printed, and the job answers from it or reports an access gap. Its intro no longer restates that it is loaded before
// step 2 dispatches (the trigger says so), and step 1 no longer restates "from the issue's open questions", which the
// command's own placeholder carries. Every rule, the stable heading and the return to step 2 stay.
//
// Task cost = dispatch.md (unchanged) + cloud-packet.md. Only cloud-packet.md changes, so the task saves exactly its
// cut. Neither file loads at startup, so startup bytes are unchanged (`node scripts/lean/context-size.mjs --json`
// measures that independently).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const PACKET = "coordinate/references/cloud-packet.md";
const DISPATCH = "coordinate/references/dispatch.md";
const SCRIPTS = join(REPO, ".agents/skills/research/scripts");
// cloud-packet.md's UTF-8 bytes on aimain before this slice (1f6a2cdf), the same in both trees.
const BYTES_BEFORE = 625;
const TODAY = "2026-12-18";

// What the reference must keep inline for a coordinator to act with no library and no other file.
const INLINE = [
  "# A cloud brief's decision packet (#2068)",
  "A cloud job has no library",
  "Before step 2 dispatches one",
  "`node .agents/skills/research/scripts/research-lookup.mjs packet \"<the issue's open questions>\" --task <owner>/<repo>#<n>`",
  "**Paste the JSON into the brief** as printed.",
  "It holds decisions and opaque `r-` references only: never the library's name, slugs or paths.",
  "Add none of them yourself.",
  "**The job answers from it** (`research-lookup.mjs \"<question>\" --packet <file>`).",
  "A job that needs more reports an access gap.",
  "Then return to step 2.",
];
// The trigger in dispatch.md that selects the reference for a cloud job (and only for one).
const TRIGGER = "**Dispatching a cloud job?** Load [cloud-packet.md](cloud-packet.md) first";

/** UTF-8 bytes of a kit file, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");
const missing = (text) => INLINE.filter((line) => !text.includes(line));

/** The command words inside one backticked span of the reference, quoted arguments kept whole. */
function words(text, pattern) {
  const span = new RegExp("`(" + pattern + "[^`]*)`").exec(text)?.[1];
  assert.ok(span, `the reference names ${pattern}`);
  return span.match(/"[^"]*"|\S+/g);
}

/** Replace one placeholder word, failing when the reference no longer offers it. */
function fill(argv, placeholder, value) {
  const i = argv.indexOf(placeholder);
  assert.ok(i >= 0, `the command keeps ${placeholder}`);
  return argv.with(i, value);
}

/** A fixture library: research/README.md, one dossier per row, and its catalogue. */
function library() {
  const rows = [
    ["edge-database", "Which database fits a Cloudflare edge app?", "D1 with Drizzle", "Tags: storage"],
    ["auth-provider", "Which auth provider should the app use for sign-in?", "Clerk", "Tags: auth, login"],
  ];
  const root = tmp("onrails-lean-cloud-packet-lib-");
  mkdirSync(join(root, "research"));
  const head = "| Dossier | Question | Decision | Date | Status | Re-check | Author model · effort | Project |\n|---|---|---|---|---|---|---|---|\n";
  const lines = rows.map(([slug, q, d]) => `| [${slug}](${slug}.md) | ${q} | ${d} | 2026-10-01 | current | 2027-02-01 | m · high | app |`);
  writeFileSync(join(root, "research", "README.md"), `# Research\n\n${head}${lines.join("\n")}\n`);
  for (const [slug, q, d, tags] of rows) writeFileSync(join(root, "research", `${slug}.md`), `# ${q}\n\n${tags}\n\nWe chose ${d}.\n`);
  const built = spawnSync(process.execPath, [join(SCRIPTS, "research-catalogue.mjs"), root], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  return root;
}

/** Run the reference's own command words (node <script> ...), with receipts and HOME kept in a temp folder. */
function run(argv, extra, home) {
  const [script, ...rest] = argv[0] === "node" ? argv.slice(1) : argv;
  const path = script.includes("/") ? join(REPO, script) : join(SCRIPTS, script);
  const args = [...rest.map((a) => a.replace(/^"(.*)"$/, "$1")), ...extra, "--today", TODAY, "--receipts", join(home, "receipts")];
  const out = spawnSync(process.execPath, [path, ...args], { encoding: "utf8", env: safeEnv({ HOME: home, USERPROFILE: home }) });
  return { code: out.status, out: out.stdout, err: out.stderr };
}

// The issue's open question (realistic prompt), the same question as the job asks it, and a nearby alternative the
// packet does not cover (the same app's next upload question, which no dossier answers).
const OPEN_QUESTION = "Which database should our Cloudflare edge app use?";
const JOB_QUESTION = "Which database for a Cloudflare edge app?";
const NEARBY = "How do we resize images on upload?";

test("AC-12-3: both host copies are identical, keep every rule, and dispatch.md still routes a cloud job to them", () => {
  const [a, b] = TREES.map((tree) => read(tree, PACKET));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    assert.deepEqual(missing(read(tree, PACKET)), [], `${tree}: nothing required is missing`);
    assert.ok(read(tree, DISPATCH).includes(TRIGGER), `${tree}: dispatch.md step 2 still loads the reference`);
  }
});

test("AC-12-3: the cloud-job task reads fewer bytes than before; the saving is exactly the reference's cut", () => {
  for (const tree of TREES) {
    const after = bytes(tree, PACKET);
    assert.ok(after < BYTES_BEFORE, `${tree}: cloud-packet.md ${after} B < ${BYTES_BEFORE} B`);
    const before = bytes(tree, DISPATCH) + BYTES_BEFORE;
    const task = bytes(tree, DISPATCH) + after;
    assert.equal(before - task, BYTES_BEFORE - after, `${tree}: dispatch.md is unchanged, so the task saves only the cut`);
  }
});

test("AC-12-3: WHEN a cloud job lacks library access THEN the reference's commands build an opaque packet, answer from it, and return an access gap for a nearby question", () => {
  const text = read(TREES[0], PACKET);
  const lib = library();
  const home = tmp("onrails-lean-cloud-packet-home-");
  // Step 1, the coordinator side: the packet command as written, placeholders filled, against the library.
  let build = words(text, "node \\.agents/skills/research/scripts/research-lookup\\.mjs packet");
  build = fill(fill(build, "\"<the issue's open questions>\"", `"${OPEN_QUESTION}"`), "<owner>/<repo>#<n>", "owner/app#12");
  const made = run(build, ["--library", lib], home);
  assert.equal(made.code, 0, made.err);
  const packet = JSON.parse(made.out);
  assert.equal(packet.schema, "research-packet/1");
  // Step 2: opaque references only. The library's slugs and paths never reach the brief.
  assert.doesNotMatch(made.out, /edge-database|auth-provider|research\/|onrails-lean-cloud-packet-lib/);
  assert.ok(packet.entries.length > 0 && packet.entries.every((e) => /^r-[0-9a-f]{10}$/.test(e.ref)), "every entry cites an r- reference");
  // Step 3, the job side with no library: its command as written answers from the pasted packet.
  const cloud = tmp("onrails-lean-cloud-packet-job-");
  const file = join(cloud, "packet.json");
  writeFileSync(file, made.out);
  const ask = (q) => run(fill(fill(words(text, "research-lookup\\.mjs \"<question>\" --packet"), "\"<question>\"", `"${q}"`), "<file>", file), [], cloud);
  const hit = ask(JOB_QUESTION);
  assert.equal(hit.code, 0, hit.out + hit.err);
  assert.match(hit.out, /^hit\n {2}r-[0-9a-f]{10} \(status current, re-check 2027-02-01\): D1 with Drizzle\n$/);
  // The nearby alternative: the packet holds no match, so the job reports an access gap, never "not found".
  const gap = ask(NEARBY);
  assert.equal(gap.code, 2);
  assert.match(gap.out, /access gap/);
  assert.doesNotMatch(gap.out, /not found/);
});

test("AC-12-3 catches: a shorter reference that drops the command, opaque rule, access gap or return, or differing host copies", () => {
  const text = read(TREES[0], PACKET);
  const cuts = [
    ["a dropped packet command", text.replace(/ `node [^`]+`/, "")],
    ["a dropped --task", text.replace(" --task <owner>/<repo>#<n>", "")],
    ["a dropped opaque rule", text.replace(" It holds decisions and opaque `r-` references only: never the library's name, slugs or paths.", "")],
    ["a dropped dispatcher rule", text.replace(" Add none of them yourself.", "")],
    ["a dropped job command", text.replace(" (`research-lookup.mjs \"<question>\" --packet <file>`)", "")],
    ["a dropped access gap", text.replace(" A job that needs more reports an access gap.", "")],
    ["a dropped return", text.replace("\nThen return to step 2.\n", "\n")],
  ];
  for (const [name, cut] of cuts) {
    assert.ok(Buffer.byteLength(cut) < Buffer.byteLength(text), `${name} is shorter`);
    assert.notDeepEqual(missing(cut), [], `${name} is caught`);
  }
  assert.throws(() => words(cuts[0][1], "node \\.agents/skills/research/scripts/research-lookup\\.mjs packet"), "a dropped command cannot be run");
  const drifted = text.replace("as printed", "as edited");
  assert.notEqual(drifted, read(TREES[1], PACKET), "a differing host copy is caught by the identity check");
  assert.notDeepEqual(missing(drifted), [], "and the drifted rule is caught on its own");
});
