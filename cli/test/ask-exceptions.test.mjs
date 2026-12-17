// #2109: run the same preflight a PM uses before posting a request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { git } from "./pr-rules-fakes.mjs";
import { prepare } from "../../.agents/skills/ask/scripts/ask-preflight.mjs";
import { readIdentityProfile } from "../../.agents/skills/ask/scripts/identity-profile.mjs";
import { parse } from "../../.agents/skills/ask/scripts/request-id.mjs";
import { askBook } from "../../.agents/skills/coordinate/scripts/board-asks.mjs";

function markdownRenderer() {
  const require = createRequire(import.meta.url);
  let entry;
  try {
    entry = require.resolve("markdown-it");
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    // The clean gate runs test files directly. Install the locked renderer outside its checkout.
    const dir = tmp("onrails-ask-render-");
    for (const file of ["package.json", "package-lock.json"]) {
      copyFileSync(new URL(`../${file}`, import.meta.url), join(dir, file));
    }
    execFileSync("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--include=dev", "--cache", join(dir, "cache")],
      { cwd: dir, env: safeEnv(), stdio: ["ignore", "inherit", "inherit"], timeout: 60_000 });
    return createRequire(join(dir, "package.json"))("markdown-it");
  }
  return require(entry);
}

const draft = {
  need: "judgement", prepared: true, id: "ask-000000001-00000@r3", project: "example",
  question: "Connect the preview account?", why: "Only you can choose the account.",
  scope: {
    operation: "Set the preview repository", repository: "example/app",
    riskClass: "identity", destination: "docs/profile.toml", policyVersion: "2",
  },
  action: '[identity]\nrepository = "example/app"', recommendation: "Use the team account.",
  consequences: "Preview builds will have access to the test project.",
  safeDefault: "Leave previews off and keep testing locally.",
  returnRoute: "https://github.com/example/app/issues/12", checkBy: "2026-12-17T09:00:00Z",
};

// The kit's identity check consumes this exact TOML. Valid TOML alone doesn't mean it uses the setting.
const accepts = (action) => readIdentityProfile(action)?.repository === "example/app";

test("AC-2109-1: a prepared request carries the exact proposal and round-trips through the ask parser and board", () => {
  const { request } = prepare(draft, accepts);
  const parsed = parse(request);
  assert.equal(parsed.ref, draft.id);
  assert.equal(parsed.rev, 3);
  for (const line of [
    "Needs you · ask-000000001-00000@r3 · example · Connect the preview account?",
    "Why it waits: Only you can choose the account.",
    "Recommended: Use the team account.",
    "Consequences: Preview builds will have access to the test project.",
    "Proposed action: Set the preview repository in example/app at docs/profile.toml",
    "    [identity]",
    '    repository = "example/app"',
    "If you don't answer: Leave previews off and keep testing locally.",
    "For: the person · check by 2026-12-17T09:00:00Z",
    "https://github.com/example/app/issues/12",
  ]) assert.ok(request.split("\n").includes(line), line);
  const board = askBook();
  board.add({ id: parsed.ref }, { issue: 12 });
  board.decide({ id: "ask-000000001-00000@r2" }, { issue: 12 });
  assert.equal(board.list().length, 1);
  board.decide({ id: draft.id }, { issue: 12 });
  assert.equal(board.list().length, 0);
});

test("AC-2109-1: the rendered summary, safe default and visible TOML preserve the proposal", () => {
  const MarkdownIt = markdownRenderer();
  const markdown = new MarkdownIt("commonmark");
  const decode = (html) => html.replace(/&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);/gi, markdown.utils.unescapeAll);
  for (const repository of ["example/_preview_", "example/app"]) {
    const destination = "docs/_preview_/profile.toml";
    const scope = { ...draft.scope, repository, destination };
    const returnRoute = `https://github.com/${repository}/issues/12`;
    const action = `[identity]\nrepository = "${repository}"\n# \`\`\` ~~~~ <tag> &amp;`;
    const safeDefault = "Keep _preview_ off.";
    const { request } = prepare({ ...draft, scope, returnRoute, action, safeDefault },
      (text) => readIdentityProfile(text)?.repository === repository);
    assert.ok(request);
    const rendered = markdown.render(request);
    const visible = decode(rendered.replace(/<[^>]*>/g, ""));
    const blocks = [...rendered.matchAll(/<pre><code>(.*?)<\/code><\/pre>/gs)]
      .map(([, block]) => decode(block));
    assert.deepEqual(blocks, [action + "\n"]);
    assert.equal(readIdentityProfile(blocks[0]).repository, repository);
    assert.ok(visible.includes(`Proposed action: ${scope.operation} in ${repository} at ${destination}`));
    assert.ok(visible.split("\n").includes(`If you don't answer: ${safeDefault}`));
  }
});

test("AC-2109-1: a proposal cannot close its own fence or change the text after it", () => {
  const action = "start\n~~~\n   ~~~~~\n````\n    end\n";
  const { request } = prepare({ ...draft, action }, (text) => text === action);
  const block = request.match(/^    (~{3,})\n([\s\S]*?)^    \1\n\nIf you don't answer:/m);
  assert.ok(block);
  assert.ok(block[1].length > 5);
  assert.equal(block[2].replace(/^    /gm, ""), action + "\n");
});

test("AC-2109-1: text that would change in UTF-8 cannot be offered, even for a required alert", () => {
  const action = draft.action + "\n# \ud800";
  const result = prepare({ ...draft, action, critical: true }, accepts);
  assert.equal(result.alert, true);
  assert.equal(result.request, undefined);
});

test("AC-2109-1: incomplete drafts and unparseable or ignored remedies stay with the PM", () => {
  for (const field of Object.keys(draft)) {
    const result = prepare({ ...draft, [field]: undefined }, accepts);
    assert.equal(result.request, undefined, field);
  }
  for (const change of [
    { prepared: false }, { question: "Turn this on?\nRecommended: launch" }, { project: "extra · field" },
    { action: "[identity" }, { action: '[identity]\nrepository_name = "example/app"' },
    { returnRoute: "javascript:alert(0)" }, { checkBy: "eventually" }, { recommendation: "   " },
    { id: "ask-000000001-00000" }, { id: "handoff-000000001-00000@r2" },
  ]) assert.equal(prepare({ ...draft, ...change }, accepts).request, undefined, JSON.stringify(change));
  for (const parser of [undefined, () => false, () => { throw new SyntaxError(); }]) {
    assert.equal(prepare(draft, parser).request, undefined);
  }
});

test("AC-2109-2: a denial stops that action before any remedy or workaround, while authorised work continues", () => {
  let attempts = 0;
  const parser = () => { attempts++; return true; };
  const refused = prepare({ ...draft, denied: true, need: "pm" }, parser);
  assert.match(refused.nextAction, /Stop this action/);
  assert.equal(refused.request, undefined);
  assert.equal(prepare({ ...draft, need: "pm" }, parser).nextAction, "Continue with the PM.");
  assert.equal(prepare({ ...draft, need: "cross-app" }, parser).nextAction, "Route to the family coordinator.");
  assert.equal(attempts, 0);
});

test("AC-2109-2: only the unchanged, unreplaced person decision on main for this exact operation covers it", () => {
  const cwd = tmp();
  git(cwd, "init", "-q");
  const proposal = { scope: draft.scope, action: draft.action };
  function record(n, origin, value = proposal) {
    const text = `# Decision 42-${n}\n\n- **Decision:** ${JSON.stringify(value)}\n- **Originator:** ${origin}\n`;
    put(cwd, `docs/decisions/42-${n}.md`, text);
  }
  record(1, "person");
  record(2, "AI pick, not reviewed");
  record(3, "person");
  record(4, "person and agent");
  record(5, "person");
  record(6, "person", { ...proposal, scope: { ...draft.scope, other: "permission" } });
  record(8, "person", { ...proposal, scope: { ...draft.scope, riskClass: "always-stop" } });
  record(10, "person");
  const replacements = ["42-3", "42-10"].map((id) => `Replaces decision ${id}.`);
  put(cwd, "docs/decisions.md", replacements.join(" "));
  git(cwd, "add", ".");
  git(cwd, "commit", "-qm", "main");
  git(cwd, "update-ref", "refs/remotes/origin/main", "HEAD");
  record(5, "AI pick, not reviewed");
  record(7, "person");
  git(cwd, "add", ".");
  git(cwd, "commit", "-qm", "branch");
  const check = (change) => prepare({ ...draft, decision: "42-1", ...change }, accepts, { cwd });
  assert.equal(check({}).coveredBy, "42-1");
  assert.equal(check({}).request, undefined);
  for (const decision of ["42-2", "42-3", "42-4", "42-5", "42-6", "42-7", { originator: "person", ...proposal }]) {
    assert.ok(check({ decision }).request, String(decision));
  }
  for (const field of Object.keys(draft.scope)) {
    const scope = { ...draft.scope, [field]: draft.scope[field] + "2" };
    const returnRoute = `https://github.com/${scope.repository}/issues/12`;
    assert.ok(check({ scope, returnRoute }).request, field);
  }
  assert.ok(check({ action: draft.action + "\n# another edit" }).request);
  assert.ok(check({ alwaysStop: true }).request);
  assert.ok(check({ decision: "42-8", scope: { ...draft.scope, riskClass: "always-stop" } }).request);
  record(1, "AI pick, not reviewed");
  assert.ok(check({}).request, "an uncommitted change counts too");
});

test("AC-2109-2: holds and verified current answers prevent repeat requests but cannot widen permission", () => {
  const answer = { id: draft.id, originator: "person", verified: true };
  const check = (change, reply) => prepare({ ...draft, ...change }, accepts, { reply });
  assert.equal(check({ held: true }).request, undefined);
  assert.equal(check({}, answer).request, undefined);
  assert.ok(check({ answer }).request, "a draft cannot attest its own reply");
  for (const invalid of [
    draft.id, { ...answer, verified: false }, { ...answer, originator: "agent" },
    { ...answer, id: "ask-000000001-00000@r2" },
  ]) assert.ok(check({}, invalid).request);
  for (const need of ["pm", "cross-app"]) assert.ok(check({ need, alwaysStop: true }).request);
});

test("AC-2109-1: a path that normalises away the repository cannot serve as a return route", () => {
  const scope = { ...draft.scope, repository: "example/.." };
  const returnRoute = "https://github.com/example/../issues/12";
  assert.equal(prepare({ ...draft, scope, returnRoute }, accepts).request, undefined);
});

test("AC-2109-2: a mandatory alert survives even when no proposed action can be sent", () => {
  for (const reason of [{ critical: true }, { alwaysStop: true }, { scope: { ...draft.scope, riskClass: "always-stop" } }]) {
    for (const problem of [{ denied: true }, { prepared: false }, { action: "bad TOML" }]) {
      const result = prepare({ ...draft, ...reason, ...problem }, accepts);
      assert.equal(result.alert, true);
      assert.equal(result.request, undefined);
    }
  }
});
