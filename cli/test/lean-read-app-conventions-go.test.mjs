// Tests for #3034 slice 2: guide/app-conventions-go.md opens with a "Find a rule" lookup, so an agent looking up one Go
// convention reads the intro, the lookup and one section instead of the whole page. The lookup maps each Go rule number
// back to the web guide's section it replaces, links the shared UI rules without repeating the server rules, and every
// rule, example and link target stays. Both build-skill mirrors carry the same text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SOURCE = "guide/app-conventions-go.md";
const COPIES = [".agents/skills/build/references/app-conventions-go.md", ".claude/skills/build/references/app-conventions-go.md"];
const WEB = "guide/app-conventions.md";
const read = (path) => readFileSync(join(ROOT, path), "utf8");
// The whole page on aimain before #3034 (4de51782): with no lookup, finding one rule meant reading all of it.
const BYTES_BEFORE = 19403;
const SERVER_RULES = [5, 8, 10, 11, 12, 13, 14, 15, 16, 18];
const SHARED_RULES = [1, 2, 3, 4, 6, 7, 9, 17];

/** GitHub's heading anchor: lowercase, punctuation dropped, spaces to hyphens. */
const slug = (heading) => heading.toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-");
const headings = (text) => [...text.matchAll(/^## (.+)$/gm)].map(([, h]) => h);
const anchors = (text) => new Set(headings(text).map(slug));
/** The section from its `## ` heading to the next one. */
function section(text, heading) {
  const at = text.indexOf(`\n## ${heading}`);
  assert.ok(at > 0, `the page keeps ## ${heading}`);
  const end = text.indexOf("\n## ", at + 1);
  return text.slice(at + 1, end < 0 ? text.length : end + 1);
}
/** What the lookup tells a reader to read: everything up to the first numbered section, then the one section named. */
function readPath(text, rule) {
  const intro = text.slice(0, text.indexOf("\n## 5. ") + 1);
  const row = lookupRows(text).find((r) => r.rule === rule);
  assert.ok(row, `the lookup has a row for rule ${rule}`);
  const heading = headings(text).find((h) => slug(h) === row.goAnchor);
  return intro + section(text, heading);
}
/** `| [n](#go-anchor) | topic | [n](app-conventions.md#web-anchor) |` rows of the lookup. */
function lookupRows(text) {
  const lookup = section(text, "Find a rule");
  return [...lookup.matchAll(/^\| \[(\d+)\]\(#([^)]+)\) \| ([^|]+) \| \[(\d+)\]\(app-conventions\.md#([^)]+)\) \|$/gm)]
    .map(([, rule, goAnchor, topic, webRule, webAnchor]) => ({ rule: Number(rule), goAnchor, topic: topic.trim(), webRule: Number(webRule), webAnchor }));
}

// What a builder needs for each looked-up task, kept word for word in the section the lookup sends them to.
const ERRORS = ["One `apperror.Error` with a `Code`, a `Message` and a wrapped cause.",
  "`validation`, `unauthenticated`, `forbidden`, `not_found`, `conflict`, `too_large`, `rate_limited`, `internal`, `unavailable`",
  "Add a code there, never a one-off string.", "No stack, SQL or internal name reaches the caller.",
  "The first middleware takes `X-Request-Id` from the caller or makes one.",
  "`{\"ok\": false, \"error\": {\"code\", \"message\", \"requestId\", \"fields\"?}}`", "in its `NewError` hook",
  "**Wrap, don't replace:** `fmt.Errorf(\"create note: %w\", err)`", "Never `_ = err`.",
  "**Logged once, at the boundary:**", "var ErrEmailTaken = apperror.New(apperror.Conflict,", "**Why:** an error system added late"];
const DATABASE = ["Postgres through pgx. Migrations are goose SQL files. Queries are sqlc", "Only a module's repository package talks to the database.",
  "Foreign keys are `<table_singular>_id`, each with an index.", "a time-sortable UUIDv7 or ULID (one per project), made in Go by one helper",
  "set in Go from the injected clock. Every write updates `updated_at`.", "**Soft delete only where `docs/decisions.md` says so,**",
  "`actor_user_id`, `action`, `object_type`, `object_id`, `created_at`, `request_id`. No personal data.",
  "**Migrations go forward only.**", "Never `goose down` on test or production.", "**Safe to roll out:** expand, then contract.",
  "**Money columns** follow rule 10, **time columns** rule 11.", "CREATE INDEX notes_user_id_idx ON notes (user_id);", "**Why:** one naming style"];
// The intro every path still reads: the tool picks, the starter and where shared code lives.
const INTRO = ["Section 9's list holds too: request IDs, the logger, the event registry, the typed config and `/api/health` come in slice 0.",
  "huma on `net/http`'s ServeMux, Postgres on Neon through pgx, goose for migrations, sqlc for queries",
  "Shared code lives under `internal/platform/<name>/`", "so the compiler refuses an import across that wall"];

test("AC-appconventionsgo-1: WHEN looking up a Go error or database convention THEN the Go rule numbers map back to their web counterparts and shared UI rules remain discoverable without repeating the server checklist", () => {
  const text = read(SOURCE);
  const web = read(WEB);
  const own = anchors(text);
  const webAnchors = anchors(web);

  const rows = lookupRows(text);
  assert.deepEqual(rows.map((r) => r.rule), SERVER_RULES, "one lookup row per Go section, in order");
  for (const row of rows) {
    assert.equal(row.webRule, row.rule, `rule ${row.rule} maps to the web rule with the same number`);
    assert.ok(own.has(row.goAnchor), `rule ${row.rule}'s Go link #${row.goAnchor} resolves`);
    assert.ok(row.goAnchor.startsWith(`${row.rule}-`), `rule ${row.rule}'s Go link names its own section`);
    assert.ok(webAnchors.has(row.webAnchor), `rule ${row.rule}'s web link #${row.webAnchor} resolves in ${WEB}`);
    assert.ok(row.webAnchor.startsWith(`${row.rule}-`), `rule ${row.rule}'s web link names the web section ${row.rule}`);
  }

  const lookup = section(text, "Find a rule");
  for (const rule of SHARED_RULES) {
    const link = [...lookup.matchAll(/\]\(app-conventions\.md#([^)]+)\)/g)].map(([, a]) => a).find((a) => a.startsWith(`${rule}-`));
    assert.ok(link && webAnchors.has(link), `shared rule ${rule} links to its web section`);
    assert.ok(!own.has(link), `shared rule ${rule} has no Go copy`);
  }
  assert.ok(lookup.includes("[What tools enforce](#what-tools-enforce)") && own.has("what-tools-enforce"), "the lookup links the enforcement section");
  // The lookup points; it never repeats a server rule's checklist.
  assert.ok(!/^- /m.test(lookup), "the lookup holds no checklist bullets");
  for (const kept of [...ERRORS, ...DATABASE]) {
    assert.equal(text.split(kept).length - 1, 1, `${kept} appears once, in its section`);
    assert.ok(!lookup.includes(kept), `the lookup does not repeat ${kept}`);
  }

  const errors = readPath(text, 5);
  const database = readPath(text, 12);
  for (const kept of [...INTRO, ...ERRORS]) assert.ok(errors.includes(kept), `the error lookup path keeps ${kept}`);
  for (const kept of [...INTRO, ...DATABASE]) assert.ok(database.includes(kept), `the database lookup path keeps ${kept}`);
  assert.ok(errors.includes("Looking up one convention? Read the paragraphs above and this table, then only the Go section the table names."),
    "the lookup says what to read");
});

test("AC-appconventionsgo-1: WHEN the page is cut THEN every section heading and link target stays and both mirrors match the source", () => {
  const text = read(SOURCE);
  for (const copy of COPIES) assert.equal(read(copy), text, `${copy} is in sync with ${SOURCE}`);
  const expected = ["5. One error system from day one", "8. A versioned API from day one", "10. Money", "11. Time", "12. A standard database",
    "13. Logging", "14. Analytics events", "15. OpenAPI for every public route", "16. Environment variables", "18. Access control", "What tools enforce"];
  for (const heading of expected) assert.ok(headings(text).includes(heading), `## ${heading} stays`);
  // environments.md links here by anchor; the kit's other callers link the file.
  assert.ok(read("guide/environments.md").includes("app-conventions-go.md#16-environment-variables"), "environments.md still links section 16");
  assert.ok(anchors(text).has("16-environment-variables"), "the #16-environment-variables target resolves");
  for (const link of ["[app-conventions.md](app-conventions.md)", "[environments.md](environments.md)",
    "[`go-service` pack](https://github.com/jsmigendevelopment/onRails/tree/main/stacks/go-service)"]) {
    assert.ok(text.includes(link), `the page keeps ${link}`);
  }
});

test("AC-appconventionsgo-2: WHEN replaying an error or database lookup THEN the path reads fewer UTF-8 bytes than the whole page did", () => {
  const text = read(SOURCE);
  for (const rule of [5, 12]) {
    const bytes = Buffer.byteLength(readPath(text, rule), "utf8");
    assert.ok(bytes < BYTES_BEFORE, `rule ${rule}'s path is ${bytes} B, under the ${BYTES_BEFORE} B full read`);
  }
});
