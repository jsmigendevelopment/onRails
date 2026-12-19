import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { coordinateText } from "./coordinate-text.mjs";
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

test("AC-2091-5: quoted fences show code and stop at the quote boundary", unixOnly, () => {
  const visible = "> ```xml\n> <example />\n> ```";
  const indented = ">  ```xml\n> <example />\n> ```";
  const nested = "> > ~~~xml\n> > <example />\n> > ~~~";
  const indentedNested = "> >    ~~~xml\n> > <example />\n> >    ~~~";
  const afterList = "> - Sample\n>\n>  ```xml\n> <example />\n>  ```";
  const afterPaddedList = "> -  Sample\n>\n>   ```xml\n> <example />\n>   ```";
  const afterTabPaddedList = ">  -\tSample\n>\n>    ~~~xml\n> <example />\n>    ~~~";
  const afterNestedList = "> > 10. Sample\n> >\n> >   ~~~xml\n> > <example />\n> >   ~~~";
  const escapedQuote = "> ```xml\n> <example />\n<!-- hidden outside the quote -->";
  const escapedNestedQuote = "> > ~~~xml\n> > <example />\n> <!-- hidden in the outer quote -->";
  const escapedList = "> - Sample\n>   ~~~xml\n>   <example />\n> <!-- hidden outside the list -->";
  const escapedListAfterBlank = "> - Sample\n>\n>   ~~~xml\n>   <example />\n> <!-- hidden outside the list -->";
  const escapedPaddedList = "> -  Sample\n>\n>    ~~~xml\n>    <example />\n> <!-- hidden outside the list -->";
  const escapedOverpaddedList = "> -     Sample\n>\n>   ~~~xml\n>   <example />\n> <!-- hidden outside the list -->";
  const escapedShorterList = "> 10. Sample\n> - Next\n>\n>   ~~~xml\n>   <example />\n> <!-- hidden outside the list -->";
  for (const [body, expected] of [
    [visible, "trusted"], [indented, "trusted"], [nested, "trusted"], [indentedNested, "trusted"],
    [afterList, "trusted"], [afterPaddedList, "trusted"], [afterTabPaddedList, "trusted"], [afterNestedList, "trusted"],
    [escapedQuote, "agent"], [escapedNestedQuote, "agent"], [escapedList, "agent"],
    [escapedListAfterBlank, "agent"], [escapedPaddedList, "agent"], [escapedOverpaddedList, "agent"],
    [escapedShorterList, "agent"],
  ]) {
    const item = live({ comments: [{ ...reply, body }] }).items.find((entry) => entry.id === reply.id);
    assert.equal(item.trust, expected, body);
  }
});

test("AC-2091-5: fences inside list items show code, and a line that leaves the item leaves the fence", unixOnly, () => {
  const cases = [
    ["1. Use this sample:\n\n   ```xml\n   <example />\n   ```", "trusted"],
    ["1. Use this sample:\n   ```xml\n   <example />\n   ```\n2. Then save it.", "trusted"],
    ["1. ```xml\n   <example />\n   ```", "trusted"],
    ["- Sample\n\n  ~~~xml\n  <example />\n  ~~~", "trusted"],
    ["1. Sample\n   ```xml\n   <example />\n<!-- hidden outside the item -->", "agent"],
    ["1. ```xml\n   <example />\n   \t```\n   <!-- hidden after the fence -->", "agent"],
    ["1. ```xml\n   <example />\n```\n<!-- hidden after a close or a new fence -->", "agent"],
    ["- a\n  - b\n\n    ```xml\n  <!-- hidden in the outer item -->", "agent"],
    ["- a\n\nParagraph\n    ```xml\n    <!-- hidden in the paragraph -->", "agent"],
    ["Paragraph\n2. ```xml\n<!-- hidden in the paragraph -->", "agent"],
    ["1. First\n2. ~~~xml\n   <example />\n   ~~~", "trusted"],
    ["1. First\n   more\n2. ~~~xml\n   <example />\n   ~~~", "trusted"],
    ["1. ~~~text\n   First\n   ~~~\n2. ~~~xml\n   <example />\n   ~~~", "trusted"],
    ["1) First\n2. ~~~xml\n   <!-- hidden in the paragraph -->", "agent"],
    ["- First\n2. ~~~xml\n   <!-- hidden in the paragraph -->", "agent"],
    ["Text\n1.\n2. ~~~xml\n   <!-- hidden in the paragraph -->", "agent"],
    ["Text\n1.  \n2. ~~~xml\n   <!-- hidden in the paragraph -->", "agent"],
  ];
  const comments = cases.map(([body], index) => ({ ...reply, body, id: 301 + index, node_id: `IC_${301 + index}` }));
  const items = live({ comments }).items.filter((item) => item.id >= 301);
  assert.deepEqual(items.map((item) => item.trust), cases.map(([, expected]) => expected));
});

// GitHub encodes the repo ID (4242) and the comment ID in these node IDs.
const restNodeId = (hex) => "IC_" + Buffer.from(`9300ce00001092cf0000000000000${hex}`, "hex").toString("base64url");
// A relay reply and an owner control that GraphQL refuses (HTTP 403) and REST proves unedited.
function restOnly() {
  const comment = {
    ...reply, node_id: restNodeId("12d"), created_at: "2026-12-05T10:00:00Z", updated_at: "2026-12-05T10:00:00Z",
  };
  const control = { ...comment, id: 302, node_id: restNodeId("12e"), user: { login: "acme-owner", type: "User" } };
  const extra = {
    "api --include graphql --input -": "HTTP/1.1 403 Forbidden\n\n",
    "api repos/acme/app --jq .id": "4242",
    "api repos/acme/app/issues/comments/301": JSON.stringify(comment),
    "api repos/acme/app/issues/comments/302": JSON.stringify(control),
  };
  return { comment, control, extra };
}

test("AC-2091-7: an unedited REST fallback cannot verify a relay reply", unixOnly, () => {
  const comment = {
    ...reply,
    // GitHub encodes the repo ID (4242) and comment ID (301) in this node ID.
    node_id: "IC_" + Buffer.from("9300ce00001092cf000000000000012d", "hex").toString("base64url"),
    created_at: "2026-12-05T10:00:00Z", updated_at: "2026-12-05T10:00:00Z",
  };
  const control = {
    ...comment, id: 302, node_id: "IC_" + Buffer.from("9300ce00001092cf000000000000012e", "hex").toString("base64url"),
    user: { login: "acme-owner", type: "User" },
  };
  const result = live({
    comments: [comment, control], graphError: true,
    extra: {
      "api --include graphql --input -": "HTTP/1.1 403 Forbidden\n\n",
      "api repos/acme/app --jq .id": "4242",
      "api repos/acme/app/issues/comments/301": JSON.stringify(comment),
      "api repos/acme/app/issues/comments/302": JSON.stringify(control),
    },
  });
  assert.equal(result.items.find((item) => item.id === control.id).trust, "agent");
  const item = result.items.find((entry) => entry.id === comment.id);
  assert.equal(item.trust, "hostile");
  assert.ok(!("body" in item) && !("relay" in item));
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

// The sweep's batched REST read of recent comments, saved through edit-data.mjs, checked offline with --repo.
function saved(comments, extra = {}) {
  let log;
  const result = run(comments, ["--repo", "acme/app", "--json"], {
    gh: (dir) => {
      log = join(dir, "calls");
      fakePull(dir, { log, extra: { [PROFILE]: profile, [APP]: JSON.stringify(app), ...extra } });
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const calls = readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line).args);
  return { calls, items: JSON.parse(result.stdout) };
}

test("AC-2091-7: the reply sweep finds relay replies in one batched read and keeps unverifiable replies pending", unixOnly, () => {
  const cached = { author: { login: reply.user.login, is_bot: true }, body: reply.body, editor: null, lastEditedAt: null };
  const offline = run([cached], ["--owner", "acme-owner", "--json"]);
  assert.equal(JSON.parse(offline.stdout)[0].trust, "hostile");
  const step = coordinateText().split("\n").find((line) => line.startsWith("- **Replies:**"));
  assert.match(step, /issues\/comments\?since=[^\n]*--paginate --slurp \| node \.agents\/skills\/ask\/scripts\/edit-data\.mjs/);
  assert.match(step, /trust\.mjs <cache>\/<project>-replies\.json --repo <owner>\/<repo> --json/);
  assert.match(step, /relay=<comment-id>/);
  assert.match(step, /leave the ask open/i);
  const unedited = { ...reply, editor: null, lastEditedAt: null };
  const batch = saved([[unedited, { ...cached, node_id: "IC_9" }]]);
  assert.deepEqual(batch.items.map(({ trust, relay }) => [trust, relay]), [["trusted", true], ["hostile", undefined]]);
  assert.ok(batch.calls.includes(PROFILE) && batch.calls.includes(APP));
  assert.ok(!batch.calls.some((call) => /issues\/\d+/.test(call)));
  const edited = { ...unedited, editor: { login: "acme-owner", __typename: "User" }, lastEditedAt: "2026-12-05T10:01:00Z" };
  for (const [comments, extra] of [[[edited]], [[{ ...reply }]], [[unedited], { [APP]: JSON.stringify({ ...app, id: 78 }) }]]) {
    const item = saved(comments, extra).items[0];
    assert.equal(item.trust, "hostile");
    assert.ok(!("body" in item) && !("relay" in item));
  }
  // The sweep's own pipeline: edit-data.mjs falls back to REST, and the cached read still withholds the relay reply.
  const rest = restOnly();
  const dir = tmp("relay-edit-");
  for (const folder of ["bin", "work"]) mkdirSync(join(dir, folder));
  fakePull(join(dir, "bin"), { graphError: true, extra: rest.extra });
  const editData = fileURLToPath(new URL("../../.agents/skills/ask/scripts/edit-data.mjs", import.meta.url));
  const enriched = spawnSync(process.execPath, [editData, "--repo", "acme/app"], {
    encoding: "utf8", cwd: join(dir, "work"), input: JSON.stringify([[rest.comment, rest.control]]),
    env: safeEnv({ HOME: dir, GH_HOST: undefined, GIT_CEILING_DIRECTORIES: dir }, { bins: [join(dir, "bin")] }),
  });
  assert.equal(enriched.status, 0, enriched.stderr);
  assert.deepEqual(JSON.parse(enriched.stdout)[0].map((item) => item.editSource), ["rest", "rest"]);
  const viaRest = saved(JSON.parse(enriched.stdout)).items;
  assert.equal(viaRest.find((item) => item.id === rest.control.id).trust, "agent");
  const relayed = viaRest.find((item) => item.id === rest.comment.id);
  assert.equal(relayed.trust, "hostile");
  assert.ok(!("body" in relayed) && !("relay" in relayed));
  assert.equal(live().items.find((item) => item.id === reply.id).body, reply.body);
  for (const options of [{ graphError: true }, { graphEdits: { IC_301: { editor: { login: "acme-owner", __typename: "User" } } } }]) {
    const item = live(options).items.find((item) => item.id === reply.id);
    assert.equal(item.trust, "hostile");
    assert.ok(!("body" in item) && !("relay" in item));
  }
});
