// #3619 slice 2, AC-1: the shared relay identity check keeps the ask entry points' results. Synthetic identities only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classify } from "../../.agents/skills/ask/scripts/trust.mjs";
import { isRelayApp, readRelay } from "../../.agents/skills/ask/scripts/trust-relay.mjs";
import { matchRelayIdentity, validateRelayIdentity } from "../../.agents/skills/ask/scripts/relay-identity.mjs";
import { MATCH_VECTORS, VECTOR_RELAY } from "../../.agents/skills/ask/scripts/relay-identity-vectors.mjs";

const RELAY = VECTOR_RELAY;
const AUTHOR = { login: RELAY.login, type: "Bot", userId: RELAY.userId, appId: RELAY.appId };
const PROFILE = `[project]\nname = "app"\n\n[trust]\nrelay_app_login = "acme-relay[bot]"\nrelay_app_user_id = 4242\nrelay_app_id = 77\n`;
const trust = { owner: "acme-owner", accounts: ["helper-dev"], relay: RELAY };

// isRelayApp as it was before the shared module (aimain 0ea538d5): the wrapper must answer exactly as this did.
const before = (relay, { login, type, userId, appId }) =>
  Boolean(relay) && login === relay.login && type === "Bot" && userId === relay.userId && appId === relay.appId;

test("AC-1: WHEN a valid profile and matching bot identity are supplied THEN the common function accepts it with every field", () => {
  const checked = validateRelayIdentity(RELAY);
  assert.deepEqual(checked, { ok: true, identity: RELAY });
  assert.ok(Object.isFrozen(checked) && Object.isFrozen(checked.identity));

  const match = matchRelayIdentity(RELAY, AUTHOR);
  assert.deepEqual(match, { matched: true, evidence: { login: "acme-relay[bot]", userId: 4242, appId: 77, type: "Bot" } });
  assert.deepEqual(Object.keys(match.evidence).sort(), ["appId", "login", "type", "userId"], "no identity field lost or added");
});

test("AC-1: WHEN the ask entry points read and match the relay THEN they return their previous results", () => {
  assert.deepEqual(readRelay(PROFILE), { relay: RELAY }, "readRelay keeps its { relay } shape");
  assert.deepEqual(readRelay(`[project]\nname = "app"\n`), { relay: null });
  assert.ok(readRelay(PROFILE.replace('"acme-relay[bot]"', '"acme-owner"')).problem, "a login that is no App is still a problem");
  assert.ok(readRelay(PROFILE.replace("4242", "9999999999999999")).problem, "an unsafe ID is still a problem");

  assert.equal(isRelayApp(RELAY, AUTHOR), true);
  assert.equal(isRelayApp(null, AUTHOR), false);
  for (const { id, author } of MATCH_VECTORS.filter((v) => v.author)) {
    assert.equal(isRelayApp(RELAY, author), before(RELAY, author), id);
  }
  assert.equal(classify(RELAY.login, trust, "Bot", "> yes", RELAY.appId, "comment", RELAY.userId), "trusted");
  assert.equal(classify(RELAY.login, trust, "Bot", "> yes", RELAY.appId, "comment", 4243), "hostile");
});
