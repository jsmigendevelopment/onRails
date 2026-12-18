import { test } from "node:test";
import assert from "node:assert/strict";
import { FOOTER, issue, comment, run } from "./trust-fixtures.mjs";

test("AC-955-3 with #2095: an owner-login follow-up that quotes an agent footer is agent output, like every owner-login comment", () => {
  const out = run(issue([
    comment(101, "acme-owner", `${FOOTER.replace(/^/gm, "> ")}\n\nOwner's follow-up`),
    comment(102, "acme-owner", `${FOOTER} \n\t`),
  ]), ["--owner", "acme-owner", "--json"]);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).slice(1).map((item) => item.trust), ["agent", "agent"]);
});

test("AC-955-3 with #2095: a quoted footer and a real footer followed by status are both agent output", () => {
  const quote = FOOTER.replace(/^/gm, "> ");
  const json = issue([
    comment(101, "acme-owner", `Here is the report I received:\n\n${quote}`),
    comment(102, "acme-owner", `${FOOTER}\n\nStatus: ready for review`),
    comment(103, "acme-owner", `${quote}\n\n${FOOTER}\nStatus: ready for review`),
    comment(104, "helper-dev", quote),
  ]);
  json.reviews = [comment(105, "acme-owner", quote)];
  const out = run(json, ["--owner", "acme-owner", "--json"], { home: ["helper-dev"] });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).slice(1).map((item) => item.trust), ["agent", "agent", "agent", "agent", "agent"]);
});

test("AC-955-3: a standalone quoted footer stays agent output", () => {
  const marker = FOOTER.split("\n").at(-1);
  const out = run(issue([
    comment(101, "acme-owner", `> ${marker}`),
    comment(102, "acme-owner", `> Earlier report\n\n> ${marker}`),
    comment(103, "acme-owner", `> Earlier report\n>\n> ${marker}\n\nOwner's decision`),
  ]), ["--owner", "acme-owner", "--json"]);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).slice(1).map((item) => item.trust), ["agent", "agent", "agent"]);
});

test("AC-955-5: malformed items, invalid UTF-8 and oversized input produce one fixed error", () => {
  const prefix = Buffer.from('[{"user":{"login":"acme-owner"},"body":"');
  const malformed = issue([comment(101, "acme-owner", "Valid earlier body"), null]);
  const invalid = Buffer.concat([prefix, Buffer.from([0xc3, 0x28]), Buffer.from('"}]')]);
  const oversized = Buffer.concat([Buffer.from("[]"), Buffer.alloc(64 * 1024 * 1024, 32)]);
  for (const [name, input] of [["null item", malformed], ["invalid UTF-8", invalid], ["byte limit", oversized]]) {
    const out = run(input);
    assert.equal(out.status, 2, name);
    assert.equal(out.stdout, "", name);
    assert.equal(out.stderr, "trust: could not read the issue or pull request. Nothing was read.\n", name);
  }
});

test("AC-955-9: offline REST timestamps require edit metadata naming a trusted last editor", () => {
  const second = "2026-11-30T01:00:00Z";
  const rest = { lastEditedAt: undefined, editor: undefined, created_at: second, updated_at: second };
  const json = issue([
    { ...comment(101, "acme-owner", "Ambiguous REST body"), ...rest },
    { ...comment(102, "acme-owner", "Trusted edit"), ...rest, lastEditedAt: second, editor: { login: "helper-dev" } },
    { ...comment(103, "acme-owner", "Outside edit"), ...rest, lastEditedAt: second, editor: { login: "stranger" } },
    { ...comment(104, "acme-owner", "Verified unedited"), lastEditedAt: null, editor: null },
    { id: 105, user: { login: "acme-owner" }, body: "Missing edit metadata" },
  ]);
  const out = run(json, ["--owner", "acme-owner", "--json"], { home: ["helper-dev"] });
  assert.equal(out.status, 0, out.stderr);
  const items = JSON.parse(out.stdout).slice(1);
  assert.deepEqual(items.map((item) => item.trust), ["hostile", "agent", "hostile", "agent", "hostile"]);
  assert.doesNotMatch(out.stdout, /Ambiguous REST body|Outside edit|Missing edit metadata/);
});

test("AC-955-9: conflicting offline editors withhold the body", () => {
  const owner = { login: "acme-owner" };
  const stranger = { login: "stranger" };
  const json = issue([
    { ...comment(101, "acme-owner"), editor: owner, lastEditedBy: stranger },
    { ...comment(102, "acme-owner"), editor: stranger, lastEditedBy: owner },
    { ...comment(103, "acme-owner"), editor: null, lastEditedBy: owner },
    { ...comment(104, "acme-owner", "Matching editor"), editor: owner, lastEditedBy: owner },
  ]);
  const out = run(json, ["--owner", "acme-owner", "--json"]);
  assert.equal(out.status, 0, out.stderr);
  const items = JSON.parse(out.stdout).slice(1);
  assert.deepEqual(items.map((item) => item.trust), ["hostile", "hostile", "hostile", "agent"]);
  assert.ok(items.slice(0, 3).every((item) => !("body" in item)));
});

// Main's #968 behaviour, kept: the helper may only ever catch more than main did.
test("AC-955-9: an author whose type is only a GraphQL __typename of Bot is outside, as on main", () => {
  const typed = (id, field, __typename, login = "acme-owner") =>
    ({ id, [field]: { login, __typename }, body: `Body ${id}`, editor: null, lastEditedAt: null });
  const json = issue([
    typed(101, "user", "Bot"),
    typed(102, "author", "Bot"),
    typed(103, "user", "User"),
    typed(104, "author", "User"),
  ]);
  const out = run(json, ["--owner", "acme-owner", "--json"]);
  assert.equal(out.status, 0, out.stderr);
  const items = JSON.parse(out.stdout).slice(1);
  assert.deepEqual(items.map((item) => item.trust), ["hostile", "hostile", "agent", "agent"]);
  assert.doesNotMatch(out.stdout, /Body 101|Body 102/);
  const footer = run(issue([{ ...typed(105, "user", "Bot"), body: FOOTER }]), ["--owner", "acme-owner", "--json"]);
  assert.equal(JSON.parse(footer.stdout)[1].trust, "hostile", "a Bot typename with the footer is not agent output either");
});

test("AC-955-9: includesCreatedEdit with no editor and no edit time is withheld, as on main", () => {
  const edited = (id, extra) => ({ ...comment(id, "acme-owner", `Body ${id}`), ...extra });
  const json = issue([
    edited(101, { includesCreatedEdit: true }),
    edited(102, { includesCreatedEdit: false }),
    edited(103, { includesCreatedEdit: true, editor: { login: "helper-dev" }, lastEditedAt: "2026-11-30T01:00:00Z" }),
    edited(104, { includesCreatedEdit: true, editor: { login: "stranger" }, lastEditedAt: "2026-11-30T01:00:00Z" }),
  ]);
  const out = run(json, ["--owner", "acme-owner", "--json"], { home: ["helper-dev"] });
  assert.equal(out.status, 0, out.stderr);
  const items = JSON.parse(out.stdout).slice(1);
  assert.deepEqual(items.map((item) => item.trust), ["hostile", "agent", "agent", "hostile"]);
  assert.doesNotMatch(out.stdout, /Body 101|Body 104/);
});
