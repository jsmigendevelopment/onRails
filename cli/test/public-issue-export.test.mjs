// #3634 slice 4: check-filing.mjs --draft validates a complete public issue draft before export. Every marker, name,
// host and file here is a made-up placeholder.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fake, put, safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = join(ROOT, ".agents/skills/research/scripts/check-filing.mjs");
const unix = { skip: process.platform === "win32" ? "the fake gh is a shell script" : false };
const TERMS = '[research]\nrestricted = ["Zorblat Quill"]\n';
const PRIVATE = "plinkettor"; // A synthetic private name, given through ONRAILS_PRIVATE_NAMES.
const LEAK = /zorblat|quill|plinkettor/i;
const REPO = "person/public";
const PUBLIC = `https://github.com/${REPO}`;

const BODY = `Sorting a long list takes one click.

## Local reproduction

1. Run \`node cli/bin/list.mjs --sort date\` on a fresh checkout.
2. See the newest row first. Code: ${PUBLIC}/blob/main/cli/src/list.mjs

## Impact

Lists over 50 rows. Cost: about 120 changed lines.

## Acceptance checks

- [ ] \`auto\` AC-1: WHEN the sort is date THEN the newest row comes first.

## Out of scope

Paging and filters.

## Dependencies

- Blocks start: none

## Touches

- Modules: \`cli/src/list.mjs\`

## Rollback

Revert the pull request; no data changes.
`;

function clean() {
  return {
    title: "Add a sort order to the list",
    body: BODY,
    links: [`${PUBLIC}/issues/12`],
    metadata: { labels: ["priority:p2"], milestone: "pass 1" },
    attachments: [{ name: "steps.md", format: "text/markdown", content: "Run the list command.", alt: "the reproduction steps" }],
    sources: [{ ref: `${PUBLIC}/blob/main/docs/design.md`, visibility: "public" }],
  };
}

// The fake gh writes every call to a log: draft mode must never call it (the transport trap).
const GH = `#!/bin/sh
echo "$@" >> "$GH_CALLS"
echo false
`;

// Runs draft mode on the draft (an object, written as JSON, or raw bytes). files: extra files beside the draft.
function check(draft, { args = [], files = {}, personal = TERMS } = {}) {
  const dir = tmp("onrails-export-project-");
  const home = tmp("onrails-export-home-");
  const bin = tmp("onrails-export-bin-");
  fake(bin, "gh", GH);
  if (personal !== null) put(home, ".onrails/profile.toml", personal);
  for (const [name, content] of Object.entries(files)) put(dir, name, content);
  const file = join(dir, "draft.json");
  writeFileSync(file, Buffer.isBuffer(draft) ? draft : JSON.stringify(draft, null, 2));
  const calls = join(dir, "gh-calls.log");
  const env = safeEnv({ HOME: home, USERPROFILE: home, GH_CALLS: calls, ONRAILS_PRIVATE_NAMES: PRIVATE }, { bins: [bin], cwd: dir });
  const before = { bytes: readFileSync(file), mtime: statSync(file).mtimeMs };
  const r = spawnSync(process.execPath, [SCRIPT, "--repo", REPO, "--draft", file, ...args], { env, cwd: dir, encoding: "utf8", timeout: 10000 });
  if (r.error) throw r.error;
  // Validation reads only: the draft is never changed and gh is never called.
  assert.deepEqual(readFileSync(file), before.bytes);
  assert.equal(statSync(file).mtimeMs, before.mtime);
  assert.equal(existsSync(calls), false, "draft mode must not call gh");
  return { ...r, out: r.stdout + r.stderr, dir };
}

function refused(r, reason) {
  assert.equal(r.status, 1, r.out);
  assert.match(r.stderr, /^refused: /m);
  if (reason) assert.match(r.stderr, reason);
  // The refusal never echoes the marker it caught.
  assert.doesNotMatch(r.out, LEAK);
}

const passed = (r) => {
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /exportable\. Nothing was posted/);
};

const edit = (change) => {
  const draft = clean();
  change(draft);
  return draft;
};

test("AC-3634-1: WHEN a synthetic restricted marker occurs in any exported field, encoded link, attachment or metadata THEN the check rejects export without echoing the marker", unix, () => {
  const seeded = {
    title: [(d) => { d.title = "Zorblat Quill sort"; }, /restricted term 1 in title/],
    body: [(d) => { d.body += "\nThe Zorblat Quill list.\n"; }, /restricted term 1 in body/],
    bodyEncodedLink: [(d) => { d.body += `\nSee [notes](${PUBLIC}/blob/main/zorblat%2520quill.md).\n`; }, /restricted term 1 in body/],
    bodyEntityLink: [(d) => { d.body += `\n<a href="${PUBLIC}/blob/main/&#90;orblat-quill.md">notes</a>\n`; }, /restricted term 1 in body/],
    link: [(d) => { d.links.push(`${PUBLIC}/blob/main/zorblat%20quill.md`); }, /restricted term 1 in links\[1\]/],
    attachmentName: [(d) => { d.attachments[0].name = "zorblat-quill.md"; }, /restricted term 1 in attachments\[0\]\.name/],
    attachmentContent: [(d) => { d.attachments[0].content = "Run Zorblat_Quill."; }, /restricted term 1 in attachments\[0\]\.content/],
    attachmentAlt: [(d) => { d.attachments[0].alt = "ZORBLAT quill steps"; }, /restricted term 1 in attachments\[0\]\.alt/],
    metadataValue: [(d) => { d.metadata.milestone = "Zorblat Quill"; }, /restricted term 1 in metadata/],
    metadataKey: [(d) => { d.metadata["zorblat quill"] = true; }, /restricted term 1 in metadata/],
    sourceRef: [(d) => { d.sources[0].ref = `${PUBLIC}/blob/main/Zorblat.Quill.md`; }, /restricted term 1 in sources\[0\]\.ref/],
    privateTitle: [(d) => { d.title = "Port the Plinkettor sort"; }, /private name #1 in title/],
    privateMetadata: [(d) => { d.metadata.labels.push("plinkett-or"); }, /private name #1 in metadata/],
    privateLink: [(d) => { d.links.push(`${PUBLIC}/tree/main/PLINKETTOR`); }, /private name #1 in links\[1\]/],
  };
  for (const [name, [change, reason]] of Object.entries(seeded)) {
    const r = check(edit(change));
    assert.equal(r.status, 1, `${name}: ${r.out}`);
    refused(r, reason);
  }
  // An attachment read from a file is scanned the same way as inline content.
  const fromFile = edit((d) => { d.attachments = [{ name: "log.txt", format: "text/plain", path: "log.txt" }]; });
  refused(check(fromFile, { files: { "log.txt": "step 2 hit zorblat quill\n" } }), /restricted term 1 in attachments\[0\]\.content/);
});

test("AC-3634-2: WHEN an otherwise clean draft cites an unapproved source, unknown visibility or any unsupported attachment format THEN the check refuses export", unix, () => {
  const cases = {
    unapprovedSource: [(d) => { d.sources[0].ref = "https://example.com/notes.md"; }, /sources\[0\] is not on the public source allowlist/],
    otherRepoSource: [(d) => { d.sources[0].ref = "https://github.com/person/publicity/blob/main/a.md"; }, /sources\[0\] is not on the public source allowlist/],
    escapedClimb: [(d) => { d.links[0] = `${PUBLIC}%2F..%2F..%2Fperson%2Fsecret/issues/1`; }, /links\[0\] link 1 is not on the public source allowlist/],
    lookalikeHost: [(d) => { d.links[0] = `https://github.com.example.net/${REPO}/issues/12`; }, /links\[0\] link 1 is not on the public source allowlist/],
    httpLink: [(d) => { d.links[0] = `http://github.com/${REPO}/issues/12`; }, /links\[0\] link 1 is not on the public source allowlist/],
    bodyLink: [(d) => { d.body += "\nSee https://example.com/x for more.\n"; }, /body link \d+ is not on the public source allowlist/],
    relativeLink: [(d) => { d.body += "\nSee [the notes](../notes.md).\n"; }, /body link \d+ is not on the public source allowlist/],
    dataLink: [(d) => { d.body += "\n[x](data:text/plain,hello)\n"; }, /body link \d+ is not on the public source allowlist/],
    metadataLink: [(d) => { d.metadata.see = "https://example.com/x"; }, /metadata has a link that is not on the public source allowlist/],
    missingVisibility: [(d) => { delete d.sources[0].visibility; }, /sources\[0\] has unknown or non-public visibility/],
    unknownVisibility: [(d) => { d.sources[0].visibility = "unknown"; }, /sources\[0\] has unknown or non-public visibility/],
    privateVisibility: [(d) => { d.sources[0].visibility = "private"; }, /sources\[0\] has unknown or non-public visibility/],
    imageAttachment: [(d) => { d.attachments[0] = { name: "shot.png", format: "image/png", content: "x" }; }, /attachments\[0\] is not a supported text format/],
    pdfAttachment: [(d) => { d.attachments[0] = { name: "spec.pdf", format: "application/pdf", content: "x" }; }, /attachments\[0\] is not a supported text format/],
    mismatchedFormat: [(d) => { d.attachments[0].name = "steps.png"; }, /attachments\[0\] is not a supported text format/],
    missingFormat: [(d) => { delete d.attachments[0].format; }, /attachments\[0\] is not a supported text format/],
    missingFile: [(d) => { d.attachments[0] = { name: "gone.md", format: "text/markdown", path: "gone.md" }; }, /attachments\[0\] can't be read as UTF-8 text/],
    bodyImage: [(d) => { d.body += `\n![steps](${PUBLIC}/raw/main/shot.png)\n`; }, /body embeds an image or media file/],
    unknownField: [(d) => { d.reactions = ["+1"]; }, /top-level field the check doesn't know/],
  };
  for (const [name, [change, reason]] of Object.entries(cases)) {
    const r = check(edit(change));
    assert.equal(r.status, 1, `${name}: ${r.out}`);
    refused(r, reason);
  }
  const binary = edit((d) => { d.attachments = [{ name: "dump.txt", format: "text/plain", path: "dump.txt" }]; });
  refused(check(binary, { files: { "dump.txt": Buffer.from([0x61, 0xff, 0x62]) } }), /attachments\[0\] can't be read as UTF-8 text/);
  // No readable restricted list: the draft can't be shown clean, so it is refused.
  refused(check(clean(), { personal: null }), /needs a readable restricted list/);
  // A source on an --allow prefix is approved; the same source without it is not.
  const docs = edit((d) => { d.sources.push({ ref: "https://docs.example.org/api/list.html", visibility: "public" }); });
  passed(check(docs, { args: ["--allow", "https://docs.example.org/api/"] }));
  refused(check(docs), /sources\[1\] is not on the public source allowlist/);
});

test("AC-3634-3: WHEN a clean public fixture has a local reproduction, acceptance IDs, modules, fence, dependencies and rollback THEN validation succeeds without posting or changing the input", unix, () => {
  passed(check(clean()));
  const fromFile = edit((d) => { d.attachments = [{ name: "steps.md", format: "text/markdown", path: "steps.md", alt: "steps" }]; });
  const r = check(fromFile, { files: { "steps.md": "Run the list command.\n" } });
  passed(r);
  assert.equal(readFileSync(join(r.dir, "steps.md"), "utf8"), "Run the list command.\n");
  // Each required part, taken out on its own, refuses with its name.
  for (const [part, cut] of [
    ["a local reproduction section", /## Local reproduction/],
    ["acceptance check IDs", /AC-1/],
    ["a Modules line", /Modules:/],
    ["an Out of scope fence", /## Out of scope/],
    ["a Dependencies section", /## Dependencies/],
    ["a Rollback section", /## Rollback/],
  ]) refused(check(edit((d) => { d.body = d.body.replace(cut, "Notes"); })), new RegExp(`body has no ${part}`));
});

test("Keeps working: the title-and-body invocation still needs no --draft, and draft mode needs its repo", unix, () => {
  const home = tmp("onrails-export-home-");
  const env = safeEnv({ HOME: home, USERPROFILE: home }, { cwd: home });
  const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { env, cwd: home, encoding: "utf8", timeout: 10000 });
  for (const args of [["--draft", join(home, "d.json")], ["--repo", REPO, "--draft"], ["--repo", REPO, "--draft", "a.json", "b.md"], ["--repo", REPO, "--allow", "https://x.org/", join(home, "b.md")]]) {
    assert.equal(run(args).status, 2, args.join(" "));
  }
  assert.equal(run(["--repo", REPO, "--draft", join(home, "d.json"), "--allow", "ftp://x.org/"]).status, 2);
  const broken = check(Buffer.from("{ not json"));
  assert.equal(broken.status, 2, broken.out);
  assert.match(broken.stderr, /can't read .* as a UTF-8 JSON draft/);
});
