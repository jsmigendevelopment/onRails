// #3245 slice 1 (M1): separate the API-service preset's defaults from the questions about callers and pricing.
//
// Route (current instructions): `idea`'s references/grill.md, "Profile and presets", sends the grill to presets/README.md;
// its table picks one preset, and the reader loads only that `<preset>.md`, confirms its "Preloaded" answers and asks
// its "Still ask" questions. The README's row already says what the API-service preset is for ("A backend or AI
// service other apps call"), so the preset no longer repeats it in a `**For:**` line; every default, alternative and
// question stays.
//
// Task cost = README bytes + api-service.md. The README is untouched by this slice, so the task saves exactly the
// preset's cut. Neither file is loaded at startup, so startup bytes are unchanged (`node scripts/lean/context-size.mjs
// --json` measures that independently).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const README = "idea/presets/README.md";
const PRESET = "idea/presets/api-service.md";
// api-service.md's UTF-8 bytes on aimain before this slice (1f6a2cdf), the same in both trees.
const BYTES_BEFORE = 794;

// The defaults to confirm: each must sit under "Preloaded", with every alternative it offers.
const PRELOADED = [
  "Sentry",
  "Cloudflare Queues for slow work",
  "TypeScript backend on Workers",
  "a Go backend moves the server-side ones into the Go service",
  "`stacks/tanstack-start-addons/README.md`",
  "API keys per client, stored hashed",
  "rate limits per key",
  "versioned API (`/v1`)",
  "OpenAPI docs",
  "one error format",
  "no personal data in logs",
  "issue a key",
  "the core endpoint",
  "usage limits",
  "health check and status",
  "**Skip:** UI slices, unless there's a small admin page.",
];

// The questions only the owner can answer: each must sit under "Still ask", never among the defaults.
const STILL_ASK = [
  "- Who calls it, and how many calls a day.",
  "- Whether it calls an AI model (cost per call, timeouts, retries).",
  "- What it charges, if anything. Ask this open first.",
];

// Words that mark a question topic; none may be answered by a default.
const QUESTION_TOPICS = [/calls a day/i, /\bAI model\b/i, /\bcharges?\b/i, /cost per call/i];

const read = (tree, rel) => readFileSync(join(REPO, tree, rel), "utf8");

/** UTF-8 bytes of a kit file, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(read(tree, rel), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

/** The preset split into its two sections, or null for one that is missing its stable heading. */
function sections(text) {
  const pre = text.indexOf("\n## Preloaded (confirm, don't ask)\n");
  const ask = text.indexOf("\n## Still ask\n");
  if (pre < 0 || ask < 0 || ask < pre) return null;
  return { preloaded: text.slice(pre, ask), stillAsk: text.slice(ask) };
}

/** What a preset text is missing or misplaces for the task; empty means a reader can act on it. */
function problems(text) {
  const s = sections(text);
  if (!s) return ["a stable heading"];
  const out = [];
  if (!text.startsWith("# Preset: API service\n")) out.push("the title");
  for (const line of PRELOADED) if (!s.preloaded.includes(line)) out.push(`default: ${line}`);
  for (const line of STILL_ASK) if (!s.stillAsk.includes(line)) out.push(`question: ${line}`);
  for (const re of QUESTION_TOPICS) if (re.test(s.preloaded)) out.push(`a question answered as a default: ${re}`);
  const addons = text.split("\n").find((l) => l.startsWith("- **Add-ons:**")) ?? "";
  if (!/Cloudflare Queues/.test(addons) || !/TypeScript backend on Workers/.test(addons) || !/Go backend/.test(addons))
    out.push("the backend-specific queue choice on the add-ons line");
  return out;
}

/** The answer a reader takes for slow work on a given backend, read from the add-ons line. */
function queueFor(text, backend) {
  const line = text.split("\n").find((l) => l.startsWith("- **Add-ons:**")) ?? "";
  if (!/Cloudflare Queues for slow work/.test(line)) return null;
  if (backend === "typescript") return /TypeScript backend on Workers/.test(line) ? "Cloudflare Queues" : null;
  return /Go backend moves the server-side ones into the Go service/.test(line) ? "the Go service" : null;
}

// A realistic prompt and a nearby alternative: same API with slow work, one on Workers, one on a Go backend.
const CASES = [
  { prompt: "An API other apps call to transcribe audio with an AI model; jobs take minutes", backend: "typescript", queue: "Cloudflare Queues" },
  { prompt: "The same transcription API, but the backend is written in Go", backend: "go", queue: "the Go service" },
];

test("AC-12-1: WHEN an API has slow work THEN the backend-specific queue choice stays visible and traffic, model use and charges remain questions", () => {
  const [a, b] = TREES.map((tree) => read(tree, PRESET));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, PRESET);
    assert.deepEqual(problems(text), [], `${tree}: nothing required is missing or misplaced`);
    for (const { prompt, backend, queue } of CASES) {
      assert.equal(queueFor(text, backend), queue, `${tree} "${prompt}": slow work goes to ${queue}`);
      const { stillAsk } = sections(text);
      for (const q of STILL_ASK) assert.ok(stillAsk.includes(q), `${tree} "${prompt}": still asks ${q}`);
    }
    // The README route still picks this preset and says what it is for, which the preset no longer repeats.
    assert.match(read(tree, README), /^\| `api-service` \| A backend or AI service other apps call: keys, rate limits, no UI \|$/m);
  }
});

test("AC-12-1: the task reads fewer bytes than before; startup is not part of the cost", () => {
  for (const tree of TREES) {
    const after = bytes(tree, PRESET);
    assert.ok(after < BYTES_BEFORE, `${tree}: api-service.md ${after} B < ${BYTES_BEFORE} B`);
    const readme = bytes(tree, README);
    assert.ok(readme + after < readme + BYTES_BEFORE, `${tree}: task ${readme + after} B < ${readme + BYTES_BEFORE} B`);
  }
});

test("AC-12-1 catches: a shorter preset that drops a choice or instruction, moves a question into the defaults, or differing host copies", () => {
  const text = read(TREES[0], PRESET);
  const cuts = [
    ["a dropped Go alternative", text.replace("; a Go backend moves the server-side ones into the Go service, see `stacks/tanstack-start-addons/README.md`", "")],
    ["a dropped queue", text.replace("; Cloudflare Queues for slow work", "")],
    ["a dropped floor answer", text.replace("; no personal data in logs", "")],
    ["a dropped pricing question", text.replace("- What it charges, if anything. Ask this open first.\n", "")],
    ["a dropped open-first rule", text.replace(" Ask this open first.", "")],
    ["a dropped traffic question", text.replace("- Who calls it, and how many calls a day.\n", "")],
    ["a dropped heading", text.replace("## Still ask\n", "")],
    ["pricing turned into a default", text.replace("- What it charges, if anything. Ask this open first.\n", "").replace("- **Skip:**", "- **Pricing:** free, no charges.\n- **Skip:**")],
  ];
  for (const [name, cut] of cuts) {
    assert.notEqual(cut, text, `${name} changes the text`);
    assert.notDeepEqual(problems(cut), [], `${name} is caught`);
  }
  assert.equal(queueFor(cuts[0][1], "go"), null, "without the Go alternative a Go backend gets no queue answer");
  const drifted = text.replace("calls a day", "calls a week");
  assert.notEqual(drifted, read(TREES[1], PRESET), "a differing host copy is caught by the identity check");
});
