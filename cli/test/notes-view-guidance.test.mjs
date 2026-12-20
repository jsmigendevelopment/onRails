// #3207 slice 1: the builder and reviewer guides teach the same view read rule as the TanStack pack's `local/view-reads`
// lint rule. A view may subscribe to the query its route loader started, through a module hook or a `select` of the
// fields it renders; a forced read in a view is rejected. Rule 7 of guide/app-conventions.md carries the Notes example
// as a pair of snippets, byte for byte the pair in the pack's examples/notes-selection.md, and says where URL state,
// server data and a draft live on that page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PACK = join(ROOT, "stacks/tanstack-start");
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const GUIDE = "guide/app-conventions.md";
const GUIDE_COPIES = [".agents/skills/build/references/app-conventions.md", ".claude/skills/build/references/app-conventions.md"];
const RULES = ".agents/skills/build/references/app-rules.md";
const CHECKLIST = ".agents/skills/pr-review/references/app-conventions-checklist.md";
const EXAMPLE = "stacks/tanstack-start/scripts/lint/examples/notes-selection.md";
const VIEW = "src/modules/notes/ui/views/note-view.tsx";
const RULE = "local/view-reads";
const FORCED = "Start the read in the route loader. Reuse its query options in the view.";

/** Rule 7, from its heading to the next numbered rule. */
function rule7(text) {
  const at = text.indexOf("\n## 7. UI layers inside a module\n");
  assert.ok(at > 0, "the guide keeps rule 7");
  return text.slice(at + 1, text.indexOf("\n## 8. ", at));
}
const tsx = (text) => [...text.matchAll(/```tsx\n([^]*?)```/g)].map(([, code]) => code);
const line = (text, label) => text.split("\n").find((l) => l.includes(`**${label}:**`)) ?? "";

const guide = rule7(read(GUIDE));
const [passes, forced] = tsx(guide);
const pack = read(EXAMPLE);
const packSnippet = (heading) => tsx(pack.slice(pack.indexOf(`## ${heading}\n`)))[0];

test("AC-3207-1: WHEN a screen selects loader-backed data THEN both guides allow the selected subscription and reject a forced read under local/view-reads", () => {
  // The builder's guide: the paired snippets are the pack's, so the pack's own lint test replays them.
  assert.equal(tsx(guide).length, 2, "rule 7 has one passing and one forced snippet");
  assert.equal(passes, packSnippet("Passes"), "the passing snippet is the pack example's");
  assert.equal(forced, packSnippet("Reported"), "the forced snippet is the pack example's");
  const added = forced.split("\n").filter((l) => !passes.split("\n").includes(l));
  assert.deepEqual(added, ["    refetchOnMount: 'always',"], "the forced read is one added line");
  assert.ok(guide.includes(`the \`${RULE}\` lint rule checks views`), "rule 7 names the rule");
  assert.ok(guide.includes(`\`${FORCED}\``), "rule 7 quotes the rule's message for the forced read");
  assert.ok(guide.includes(`\`${VIEW}\``), "rule 7 names the shipped Notes view");
  const view = guide.split("\n").find((l) => l.startsWith("| **View**")) ?? "";
  assert.match(view, /May subscribe to the loader's query through a module hook or a `select` of the fields it renders/);
  assert.match(view, /\| start a read: a `queryFn`, a `fetchQuery`, a server import, polling or a forced refetch \|$/);
  assert.doesNotMatch(view, /static layout/, "the view row no longer calls the view static");

  // Where URL state, server data and a draft live on the Notes page.
  const owners = Object.fromEntries([...guide.matchAll(/^\| (URL state|Server data|A draft) \| ([^|]+) \| ([^|]+) \|$/gm)]
    .map(([, state, where, notes]) => [state, { where, notes }]));
  assert.match(owners["URL state"]?.where ?? "", /typed search params/);
  assert.match(owners["Server data"]?.where ?? "", /TanStack Query cache: the loader starts the read, the view and sections subscribe/);
  assert.match(owners["A draft"]?.where ?? "", /component state in the form that edits it/);
  assert.match(owners["A draft"]?.notes ?? "", /kept while the More notes panel fails and retries/);

  // The builder's short rule and the reviewer's check say the same.
  const build = line(read(RULES), "UI layers");
  assert.match(build, /may subscribe to the loader's query by module hook or `select`, never forcing a read \(`local\/view-reads`, rule 7\)/);
  const review = line(read(CHECKLIST), "UI layers");
  assert.match(review, /A view may subscribe to the loader's query through a module hook or a `select` of the fields it renders;/);
  assert.match(review, /a `queryFn`, `fetchQuery`, server import, polling or forced refetch in a view is a must fix \(`local\/view-reads`, rule 7\)\./);

  for (const copy of GUIDE_COPIES) assert.equal(read(copy), read(GUIDE), `${copy} is in sync with ${GUIDE}`);
  for (const path of [RULES, CHECKLIST]) assert.equal(read(path.replace(".agents", ".claude")), read(path), `${path} is mirrored`);
});

// The pack's own lint test runs these snippets through the rule. With the pack installed, run them here too.
const installed = existsSync(join(PACK, "node_modules/eslint"));
test("AC-3207-1: WHEN the paired snippets run through local/view-reads THEN the selected subscription passes and the forced read is reported", { skip: !installed && "the TanStack pack's dependencies are not installed" }, async () => {
  const req = createRequire(join(PACK, "package.json"));
  const { ESLint } = await import(pathToFileURL(req.resolve("eslint")).href);
  const { default: tseslint } = await import(pathToFileURL(req.resolve("typescript-eslint")).href);
  const eslint = new ESLint({ cwd: PACK, overrideConfig: tseslint.configs.disableTypeChecked });
  const hits = async (code) => {
    const [result] = await eslint.lintText(code, { filePath: join(PACK, VIEW) });
    return result.messages.filter((m) => m.ruleId === RULE).map((m) => m.message);
  };
  assert.deepEqual(await hits(passes), []);
  assert.deepEqual(await hits(forced), [FORCED]);
});
