// #3619 slice 2, AC-4: the shared relay identity module ships with the kit. The test installs the kit a person gets into
// a disposable project and runs the portable vectors and the relay cases from each installed skill tree.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const SCRIPTS = "ask/scripts";
const FILES = ["relay-identity.mjs", "relay-identity-vectors.mjs", "trust-relay.mjs"];
const source = (name) => readFileSync(fileURLToPath(new URL(`../../.agents/skills/${SCRIPTS}/${name}`, import.meta.url)), "utf8");

let installed;
function project() {
  if (installed) return installed;
  const dir = tmp("onrails-relay-install-");
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  installed = dir;
  return dir;
}

for (const tree of [".agents/skills", ".claude/skills"]) {
  test(`AC-4: WHEN the kit is installed THEN ${tree} holds the current relay identity module, not a stale copy`, () => {
    const dir = project();
    for (const name of FILES) {
      assert.ok(exists(dir, `${tree}/${SCRIPTS}/${name}`), name);
      assert.equal(readFileSync(join(dir, tree, SCRIPTS, name), "utf8"), source(name), `${name} matches the master`);
    }
  });

  test(`AC-4: WHEN the installed ${tree} copy runs THEN the vectors and the relay cases pass from the project's own files`, async () => {
    const at = (name) => pathToFileURL(join(project(), tree, SCRIPTS, name)).href;
    const vectors = await import(at("relay-identity-vectors.mjs"));
    assert.deepEqual(vectors.runRelayVectors(), vectors.EXPECTED);

    const { classify } = await import(at("trust.mjs"));
    const { isRelayApp } = await import(at("trust-relay.mjs"));
    const relay = vectors.VECTOR_RELAY;
    const trust = { owner: "acme-owner", accounts: [], relay };
    const as = (user = {}, appId = relay.appId, kind = "comment") => // appId null: no App
      classify(user.login ?? relay.login, trust, user.type ?? "Bot", "> yes", appId ?? undefined, kind, user.id ?? relay.userId);
    assert.equal(as(), "trusted", "the configured relay App");
    for (const [user, appId, name] of [
      [{ login: "acme-re1ay[bot]" }, relay.appId, "a look-alike login"],
      [{ type: "User" }, relay.appId, "the App's login typed as a user"],
      [{ id: 4243 }, relay.appId, "another user ID"],
      [{}, 78, "another App ID"],
      [{}, null, "no App ID"],
    ]) assert.equal(as(user, appId), "hostile", name);
    for (const kind of ["issue", "review", "record"]) assert.equal(as({}, relay.appId, kind), "agent", kind);
    assert.equal(isRelayApp(relay, { login: relay.login, type: "Bot", userId: relay.userId, appId: relay.appId }), true);
  });
}
