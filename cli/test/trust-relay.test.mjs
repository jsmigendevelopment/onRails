import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unixOnly } from "./helpers.mjs";
import { fakePull, repo, run } from "./trust-fixtures.mjs";

const PROFILE = "api -H Accept: application/vnd.github.raw+json repos/acme/app/contents/docs/profile.toml";
const APP = "api apps/acme-relay";
const profile = '[trust]\nrelay_app_login = "acme-relay[bot]"\nrelay_app_user_id = 4242\nrelay_app_id = 77\n';
const app = { id: 77, owner: { login: "acme-owner" } };
const reply = {
  id: 301, node_id: "IC_301", body: "ask-123@r1 Yes", performed_via_github_app: { id: 77 },
  user: { login: "acme-relay[bot]", type: "Bot", id: 4242 },
};
const rules = (file) => readFileSync(new URL("../../" + file, import.meta.url), "utf8");
const coordinate = ".agents/skills/coordinate/SKILL.md";

function live({ json = true, extra = {}, comments = [reply], ...options } = {}) {
  let log;
  const args = ["--issue", "8", "--repo", "acme/app", ...(json ? ["--json"] : [])];
  const result = run({}, args, {
    setup: repo((work) => {
      mkdirSync(join(work, "docs"));
      writeFileSync(join(work, "docs/profile.toml"), profile.replace("4242", "5555"));
    }),
    gh: (dir) => {
      log = join(dir, "calls");
      fakePull(dir, { log, comments, isPull: false, ...options,
        extra: { [PROFILE]: profile, [APP]: JSON.stringify(app), ...extra } });
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const calls = readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line).args);
  return { ...result, calls, items: json ? JSON.parse(result.stdout) : [] };
}

test("AC-2091-1: a live relay reply is marked in text and JSON, with no private approval", unixOnly, () => {
  const text = live({ json: false });
  assert.match(text.stdout, /comment 301: trusted acme-relay\[bot\] \(relayed owner answer\)/);
  assert.equal(live().items.find((item) => item.id === reply.id).relay, true);
  const inline = live({ isPull: true, inlineComment: { ...reply, node_id: "PRRC_302", id: 302 } });
  assert.equal(inline.items.find((item) => item.id === 302).trust, "agent");
});

test("AC-2091-5: live trust rejects relay images and accepts image syntax in visible code", unixOnly, () => {
  const image = "![image description](https://example.com/image.png)";
  const comments = [image, `![image description][sample]\n\n[sample]: https://example.com/image.png`,
    `\`${image}\``, `\`\`\`text\n${image}\n\`\`\``]
    .map((body, index) => ({ ...reply, body, id: 301 + index, node_id: `IC_${301 + index}` }));
  const items = live({ comments }).items.filter((item) => item.id >= 301);
  assert.deepEqual(items.map(({ trust, relay }) => [trust, relay]), [
    ["agent", undefined], ["agent", undefined], ["trusted", true], ["trusted", true],
  ]);
});

test("AC-2091-6: the live read uses the default branch only for a bot and verifies the App owner", unixOnly, () => {
  const result = live();
  assert.equal(result.items.find((item) => item.id === reply.id).trust, "trusted");
  assert.deepEqual(result.calls.filter((call) => call.includes("profile.toml")), [PROFILE]);
  assert.ok(result.calls.includes(APP));
  assert.ok(!live({ comments: [] }).calls.includes(PROFILE));
  for (const other of [{ ...app, owner: { login: "another" } }, { ...app, id: 78 }, {}]) {
    assert.equal(live({ extra: { [APP]: JSON.stringify(other) } }).items.find((item) => item.id === reply.id).trust, "hostile");
  }
  const missing = live({ extra: { [PROFILE]: null } });
  assert.equal(missing.items.find((item) => item.id === reply.id).trust, "hostile");
  assert.equal(missing.stderr, "");
  const failed = live({ extra: { [PROFILE]: undefined } });
  assert.equal(failed.items.find((item) => item.id === reply.id).trust, "hostile");
  assert.match(failed.stderr, /no relay App is trusted/);
});

test("AC-2091-7: the reply sweep verifies a cached bot live and keeps unverifiable replies pending", unixOnly, () => {
  const cached = { author: { login: reply.user.login, is_bot: true }, body: reply.body, editor: null, lastEditedAt: null };
  const offline = run([cached], ["--owner", "acme-owner", "--json"]);
  assert.equal(JSON.parse(offline.stdout)[0].trust, "hostile");
  const step = rules(coordinate).split("\n").find((line) => line.startsWith("- **Replies:**"));
  assert.match(step, /trust\.mjs --issue <n> --repo <owner>\/<repo> --json/);
  assert.match(step, /leave the ask open/i);
  assert.equal(live().items.find((item) => item.id === reply.id).body, reply.body);
  for (const options of [{ graphError: true }, { graphEdits: { IC_301: { editor: { login: "acme-owner", __typename: "User" } } } }]) {
    const item = live(options).items.find((item) => item.id === reply.id);
    assert.equal(item.trust, "hostile");
    assert.ok(!("body" in item) && !("relay" in item));
  }
});
