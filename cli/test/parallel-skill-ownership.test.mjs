// #2934 slice 1 (#2861): who commits what when an issue's slices change skills in parallel. With an integration job
// named, each slice owns its master and mirror only, and the job owns the combined bundle. Without one, nothing changes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const read = (path) => readFileSync(join(REPO, path), "utf8");
const SKILL = "skills/writing-for-agents/SKILL.md";
const MIRRORS = [`.agents/${SKILL}`, `.claude/${SKILL}`];
const BUNDLE_CORE = "plugin/cli/kit/files/core";
const MANIFEST = "plugin/cli/kit/manifest.json";

/** The text under `heading` (any level) up to the next heading of the same or a higher level. */
function section(text, heading) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^#+ /.test(l) && l.replace(/^#+ /, "") === heading);
  assert.ok(start >= 0, `no "${heading}" heading`);
  const level = lines[start].match(/^#+/)[0].length;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#+ /.test(l) && l.match(/^#+/)[0].length <= level);
  return rest.slice(0, end < 0 ? rest.length : end).join("\n");
}

/** Paths the parallel-slices rule hands to the integration job: every backticked path under plugin/cli. */
function integrationOwned() {
  return [...section(read("CONTRIBUTING.md"), "Parallel slices").matchAll(/`(plugin\/cli\/[^`]*)`/g)].map((m) => m[1]);
}
const ownedBy = (path, owned) => owned.some((o) => (o.endsWith("/") ? path.startsWith(o) : path === o));

/** What sync and bundle write for one master skill file: its mirror, both bundle copies and the manifest. */
function outputs(source) {
  const rel = source.replace(/^\.agents\/skills\//, "");
  const mirror = `.claude/skills/${rel}`;
  return { source, mirror, synced: [`${BUNDLE_CORE}/${source}`, `${BUNDLE_CORE}/${mirror}`, MANIFEST] };
}

/** The files one slice's author commits. Parallel mode leaves every integration-owned output to the job. */
function declared(slice, mode, owned) {
  const { source, mirror, synced } = outputs(slice.source);
  const files = [source, mirror, slice.test, ...synced];
  return mode === "parallel" ? files.filter((f) => !ownedBy(f, owned)) : files;
}

const FIXTURE = [
  { source: ".agents/skills/stack-tanstack-start/references/launch.md", test: "cli/test/launch-a.test.mjs" },
  { source: ".agents/skills/writing-for-agents/references/descriptions.md", test: "cli/test/descriptions-b.test.mjs" },
];
const shared = (a, b) => a.filter((f) => b.includes(f));

test("AC-2861-1: two parallel references declare disjoint files and neither owns plugin/cli or the manifest", () => {
  const owned = integrationOwned();
  assert.ok(owned.some((o) => "plugin/cli/".startsWith(o) || o === "plugin/cli/"), `CONTRIBUTING hands plugin/cli/ to the job: ${owned}`);
  assert.ok(owned.includes(MANIFEST), `CONTRIBUTING hands ${MANIFEST} to the job: ${owned}`);
  // The fixture's mapping is the real one: the writing-for-agents copies exist where outputs() says.
  for (const path of outputs(`.agents/${SKILL}`).synced) assert.ok(existsSync(join(REPO, path)), `${path} exists`);

  const [a, b] = FIXTURE.map((s) => declared(s, "parallel", owned));
  for (const files of [a, b]) {
    assert.ok(files.some((f) => f.startsWith(".agents/skills/")) && files.some((f) => f.startsWith(".claude/skills/")), `source and mirror: ${files}`);
    assert.deepEqual(files.filter((f) => f.startsWith("plugin/cli/") || f === MANIFEST), [], "no bundle file");
  }
  assert.deepEqual(shared(a, b), [], "parallel slices share no file");
  // Control: the ordinary rule given to both authors puts the manifest on both of them.
  const ordinary = FIXTURE.map((s) => declared(s, "ordinary", owned));
  assert.ok(shared(...ordinary).includes(MANIFEST), "the ordinary rule makes both authors own the manifest");
});

test("AC-2861-1: the exception needs a named integration job, and the last slice gets no extra duty", () => {
  const text = section(read("CONTRIBUTING.md"), "Parallel slices");
  assert.match(text, /only when the issue or your brief says an integration job owns the combined bundle/);
  assert.match(text, /Without that line, follow the steps above/);
  assert.match(text, /last numbered slice/i);
  for (const item of ["source files", "mirrors", "sync outputs", "tests", "before and after"]) assert.match(text, new RegExp(item), item);
});

test("AC-2861-2: without the mode the contributor still commits synced copies and the plugin, in both mirrors", () => {
  const [master, mirror] = MIRRORS.map(read);
  assert.equal(mirror, master, "the .claude copy matches the master");
  const edit = section(read("CONTRIBUTING.md"), "Edit a skill");
  const ordinaryContrib = edit.slice(0, edit.indexOf("### Parallel slices"));
  assert.match(ordinaryContrib, /node scripts\/sync-skills\.mjs/);
  assert.match(ordinaryContrib, /Commit both copies/);
  for (const path of MIRRORS) {
    const sync = section(read(path), "Edit in `.agents/skills`, then sync");
    const ordinary = sync.split("\n").find((l) => l.startsWith("- **In the kit repo:**"));
    const parallel = sync.split("\n").find((l) => l.startsWith("- **A parallel slice in the kit repo,**"));
    assert.ok(ordinary, `${path}: the ordinary kit bullet`);
    assert.match(ordinary, /npm run bundle/, `${path}: ordinary still bundles`);
    assert.match(ordinary, /Commit both copies and `plugin\/`/, `${path}: ordinary still commits the plugin`);
    assert.ok(parallel, `${path}: the parallel bullet`);
    assert.match(parallel, /only when its issue or brief says an integration job owns the combined bundle/, `${path}: conditional`);
    assert.match(parallel, /Without that line, follow the bullet above/, `${path}: falls back to ordinary`);
    assert.match(parallel, /`\.claude\/skills\/` copy/, `${path}: parallel still commits the mirror`);
  }
});
