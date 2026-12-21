// Tests for #3956 slice 2: a builder changing a Go handler that returns an application error finds the error convention
// through guide/app-conventions-go.md's "Find a rule" lookup and reads less to get there. The lookup's direction is
// "Read the paragraphs above and this table, then only the Go section the table names", so the required reading is the
// page up to `## 5.` plus section 5. That path keeps rule 5's mapping back to web rule 5, the error codes, the envelope
// the TypeScript client parses, and the boundary rules, so the offline handler example below can be judged from it alone.
// Both build-skill mirrors carry the same text.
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
// The same path on origin/aimain bd632c81, before this slice: intro and lookup 3,941 B plus section 5's 1,992 B.
const BYTES_BEFORE = 5933;
const DIRECTION = "Looking up one convention? Read the paragraphs above and this table, then only the Go section the table names.";
const HEADINGS = ["Find a rule", "5. One error system from day one", "8. A versioned API from day one", "10. Money", "11. Time",
  "12. A standard database", "13. Logging", "14. Analytics events", "15. OpenAPI for every public route", "16. Environment variables",
  "18. Access control", "What tools enforce"];

const slug = (heading) => heading.toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-");
const headings = (text) => [...text.matchAll(/^## (.+)$/gm)].map(([, h]) => h);

/** The required reading for the error lookup: everything before `## 5.` (directions, intro, lookup), then section 5. */
function errorPath(text) {
  const start = text.indexOf("\n## 5. ") + 1;
  assert.ok(start > 0, "the page keeps ## 5.");
  const end = text.indexOf("\n## ", start);
  return { before: text.slice(0, start), section: text.slice(start, end + 1), all: text.slice(0, end + 1) };
}

// Offline example: two versions of one handler change. The service returns an application error; the handler hands it on.
const GOOD = `
var ErrEmailTaken = apperror.New(apperror.Conflict, "That email is already used. Sign in instead?")

func (h *Handler) create(ctx context.Context, in *CreateInput) (*CreateOutput, error) {
	note, err := h.svc.Create(ctx, in.Body)
	if err != nil {
		return nil, fmt.Errorf("create note: %w", err)
	}
	return &CreateOutput{Body: note}, nil
}`;
const BAD = `
func (h *Handler) create(ctx context.Context, in *CreateInput) (*CreateOutput, error) {
	note, err := h.svc.Create(ctx, in.Body)
	if err != nil {
		log.Printf("create failed: %v", err)
		return nil, apperror.New("email_taken", err.Error())
	}
	_ = err
	return &CreateOutput{Body: note}, nil
}`;

/** Checks a handler against the rules section 5 states, using only the codes and bans read from that section. */
function judge(section, handler) {
  const list = section.match(/The codes are the web app's, as constants in one file: ([^.]+)\./);
  assert.ok(list, "section 5 lists the codes");
  const codes = [...list[1].matchAll(/`([a-z_]+)`/g)].map(([, c]) => c);
  const constant = (code) => code.split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join("");
  const problems = [];
  for (const [, arg] of handler.matchAll(/apperror\.New\(([^,]+),/g)) {
    const known = codes.some((c) => arg.trim() === `apperror.${constant(c)}`);
    if (!known) problems.push(`one-off code ${arg.trim()}`);
  }
  if (section.includes("Never `_ = err`.") && /^\s*_ = err$/m.test(handler)) problems.push("dropped error");
  if (section.includes("**Logged once, at the boundary:**") && /\blog\.|slog\.|fmt\.Print/.test(handler)) problems.push("logged in the handler");
  if (section.includes("No stack, SQL or internal name reaches the caller.") && /err\.Error\(\)/.test(handler)) problems.push("internal text in the message");
  if (section.includes("**Wrap, don't replace:**") && /if err != nil \{[^}]*return [^}]*apperror\.New\([^}]*err/s.test(handler)) problems.push("replaced, not wrapped");
  return { codes, problems };
}

test("AC-3956-2: WHEN a handler change returns an application error THEN the lookup path alone judges it by section 5, keeps rule 5's mapping to the web rule and the client's envelope", () => {
  const text = read(SOURCE);
  const { before, section } = errorPath(text);
  assert.ok(before.includes(DIRECTION), "the lookup says what to read");

  // The mapping: Go rule 5 replaces web rule 5, and the link back resolves.
  const row = before.match(/^\| \[5\]\(#([^)]+)\) \| ([^|]+) \| \[5\]\(app-conventions\.md#([^)]+)\) \|$/m);
  assert.ok(row, "the lookup has rule 5's row");
  assert.equal(row[1], slug("5. One error system from day one"), "the Go link names section 5");
  assert.equal(row[2].trim(), "Errors, request ID, error envelope");
  const webAnchors = new Set(headings(read(WEB)).map(slug));
  assert.ok(webAnchors.has(row[3]) && row[3].startsWith("5-"), "the link back reaches web rule 5");

  // The client contract the TypeScript client parses, kept in section 5.
  for (const kept of ["`{\"ok\": false, \"error\": {\"code\", \"message\", \"requestId\", \"fields\"?}}`", "`requestId` was added, and `fields` (messages per input, on `validation` only) was kept.",
    "in its `NewError` hook, so the TypeScript client parses one shape.", "The first middleware takes `X-Request-Id` from the caller or makes one.",
    "the web app shows it as the reference", "var ErrEmailTaken = apperror.New(apperror.Conflict,", "// the boundary maps an unknown error to internal"]) {
    assert.ok(section.includes(kept), `section 5 keeps ${kept}`);
  }

  const good = judge(section, GOOD);
  assert.deepEqual(good.codes, ["validation", "unauthenticated", "forbidden", "not_found", "conflict", "too_large", "rate_limited", "internal", "unavailable"]);
  assert.deepEqual(good.problems, [], "the wrapped, listed-code handler passes");
  assert.deepEqual(judge(section, BAD).problems,
    ["one-off code \"email_taken\"", "dropped error", "logged in the handler", "internal text in the message", "replaced, not wrapped"],
    "the one-off, logged, dropped handler fails on each rule");
});

test("AC-3956-2: WHEN the lookup path is replayed THEN it reads fewer UTF-8 bytes than before and the page keeps its headings, commands and links", () => {
  const text = read(SOURCE);
  for (const copy of COPIES) assert.equal(read(copy), text, `${copy} matches ${SOURCE}`);
  const bytes = Buffer.byteLength(errorPath(text).all, "utf8");
  assert.ok(bytes < BYTES_BEFORE, `the error lookup path is ${bytes} B, under ${BYTES_BEFORE} B`);
  assert.deepEqual(headings(text), HEADINGS, "every heading stays, in order");
  for (const kept of ["`npx onrails add go-service`", "go run ./cmd/openapi > api/openapi.v1.yaml", "`gcloud run services logs read`",
    "[`go-service` pack](https://github.com/jsmigendevelopment/onRails/tree/main/stacks/go-service)", "[What tools enforce](#what-tools-enforce)",
    "[app-conventions.md](app-conventions.md)", "[environments.md](environments.md)"]) {
    assert.ok(text.includes(kept), `the page keeps ${kept}`);
  }
  // The starter's details now come from the pack's own README, which the link opens.
  const pack = read("stacks/go-service/README.md");
  for (const detail of ["`internal/notes/`", "SQLite through `modernc.org/sqlite`", "only `internal/*/repository` may import `database/sql`", "`make check`"]) {
    assert.ok(pack.includes(detail), `the go-service README holds ${detail}`);
  }
});
