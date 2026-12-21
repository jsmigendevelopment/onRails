// #3619 slice 2, AC-2: the portable vectors reject every partial or text-based relay identity. Synthetic identities only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classify } from "../../.agents/skills/ask/scripts/trust.mjs";
import { isRelayApp } from "../../.agents/skills/ask/scripts/trust-relay.mjs";
import { commentAuthor } from "../../.agents/skills/ask/scripts/relay-identity.mjs";
import {
  EXPECTED, MATCH_VECTORS, runRelayVectors, VALIDATION_VECTORS, VECTOR_RELAY,
} from "../../.agents/skills/ask/scripts/relay-identity-vectors.mjs";

const trust = { owner: "acme-owner", accounts: [], relay: VECTOR_RELAY };

test("AC-2: the vectors have stable, unique case IDs", () => {
  const ids = [...VALIDATION_VECTORS, ...MATCH_VECTORS].map((v) => v.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^RI[VM]-\d{2}$/);
  assert.equal(EXPECTED.filter(([, outcome]) => outcome === "ok" || outcome === "matched").length, 3, "only three cases pass");
});

test("AC-2: WHEN a fixture omits, duplicates or alters a login, user ID, App ID or author type THEN the matcher rejects it", () => {
  assert.deepEqual(runRelayVectors(), EXPECTED);
  for (const { id, author, comment, expect } of MATCH_VECTORS) {
    const who = comment ? commentAuthor(comment) : author ?? {};
    assert.equal(isRelayApp(VECTOR_RELAY, who), expect === "matched", id);
  }
});

test("AC-2: WHEN a look-alike signs with every relay field THEN neither the matcher nor trust.mjs counts it", () => {
  const lookAlike = MATCH_VECTORS.find((v) => v.id === "RIM-17").comment;
  for (const field of ["acme-relay[bot]", "4242", "77"]) assert.ok(lookAlike.body.includes(field), field);
  const who = commentAuthor(lookAlike);
  assert.equal("body" in who, false, "the body never reaches the matcher");
  assert.notEqual(classify(who.login, trust, who.type, lookAlike.body, who.appId, "comment", who.userId), "trusted");
});
