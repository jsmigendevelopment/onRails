// #3245 slice 4 (M1): surface the choices that distinguish a marketplace in a shorter preset.
//
// Route (current instructions): `idea`'s references/grill.md, "Profile and presets", sends the grill to presets/README.md;
// its table picks one preset, and the reader loads only that `<preset>.md`, confirms its "Preloaded" answers and asks
// its "Still ask" questions. The README's row already says what the marketplace preset is for ("Two sides (buyers and
// sellers, hosts and guests) and payments between them"), so the preset no longer repeats it in a `**For:**` line, and
// the fee question says "first and open" in its lead instead of a second sentence. Every default, alternative and
// question stays: seller payouts (Stripe Connect) are a default, while the fee model (subscription among its options),
// the first side and moderation stay questions for the owner.
//
// Task cost = README bytes + marketplace.md. The README is untouched by this slice, so the task saves exactly the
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
const PRESET = "idea/presets/marketplace.md";
// marketplace.md's UTF-8 bytes on aimain before this slice (88c3ee7b), the same in both trees.
const BYTES_BEFORE = 1022;

// The defaults to confirm: each must sit under "Preloaded", with every alternative it offers.
const PRELOADED = [
  "Clerk auth, Stripe Connect (seller payouts), R2 uploads (listings, photos), Resend email, Sentry, Cloudflare Web Analytics, Turnstile",
  "(a TypeScript backend on Workers; with a Go backend the server-side ones move into the Go service, see `stacks/tanstack-start-addons/README.md`)",
  "both sides sign up",
  "reporting and blocking users",
  "refunds and disputes through Stripe",
  "people can delete their account and data",
  "WCAG 2.2 AA",
  "sign-up per side, create a listing, browse and search, checkout, payouts, messaging or reviews",
  "payments, payouts, uploads and user-to-user content are the risky lane.",
];

// The questions only the owner can answer: each must sit under "Still ask", never among the defaults.
const STILL_ASK = [
  "- Fee model, first and open: commission, listing fee or subscription.",
  "- Which side comes first, and how you'll get them (the cold-start plan shapes the MVP).",
  "- Whether the two sides talk directly, and how you'll moderate it.",
];

// Words that mark a question topic; none may be answered by a default.
const QUESTION_TOPICS = [/\bfee\b/i, /commission/i, /subscription/i, /comes first/i, /cold-start/i, /moderat/i, /talk directly/i];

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
  if (!text.startsWith("# Preset: Marketplace\n")) out.push("the title");
  for (const line of PRELOADED) if (!s.preloaded.includes(line)) out.push(`default: ${line}`);
  for (const line of STILL_ASK) if (!s.stillAsk.includes(line)) out.push(`question: ${line}`);
  for (const re of QUESTION_TOPICS) if (re.test(s.preloaded)) out.push(`a question answered as a default: ${re}`);
  if (/payout|Stripe Connect/i.test(s.stillAsk)) out.push("seller payouts turned into a question");
  const first = s.stillAsk.split("\n").find((l) => l.startsWith("- "));
  if (!first || !/^- Fee model, first and open:/.test(first)) out.push("the fee model asked first and open");
  return out;
}

/** What a reader does for a marketplace: which choices it confirms as defaults, and which it must still ask the owner. */
function plan(text, { exchangesPayments }) {
  const s = sections(text);
  if (!s) return null;
  const ask = s.stillAsk.split("\n").filter((l) => l.startsWith("- "));
  const find = (re) => ask.find((l) => re.test(l)) ?? null;
  return {
    payouts: exchangesPayments && /Stripe Connect \(seller payouts\)/.test(s.preloaded) ? "default" : null,
    fee: find(/^- Fee model, first and open: commission, listing fee or subscription/),
    firstAsked: ask[0] ?? null,
    firstSide: find(/Which side comes first.*cold-start/),
    moderation: find(/talk directly.*moderate/),
  };
}

// A realistic prompt and a nearby alternative: buyers pay sellers through the app, or the app only connects them.
const CASES = [
  { prompt: "A marketplace where local bakers sell custom cakes to buyers who pay in the app", exchangesPayments: true },
  { prompt: "A board where bakers list cakes and buyers contact them to arrange payment themselves", exchangesPayments: false },
];

test("AC-12-4: WHEN two parties exchange payments THEN seller payouts remain distinct from subscriptions and the fee, first side and moderation remain open", () => {
  const [a, b] = TREES.map((tree) => read(tree, PRESET));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, PRESET);
    assert.deepEqual(problems(text), [], `${tree}: nothing required is missing or misplaced`);
    for (const { prompt, exchangesPayments } of CASES) {
      const p = plan(text, { exchangesPayments });
      assert.equal(p.payouts, exchangesPayments ? "default" : null, `${tree} "${prompt}": seller payouts are a default only when money moves`);
      assert.equal(p.firstAsked, p.fee, `${tree} "${prompt}": the fee model is asked first`);
      for (const k of ["fee", "firstSide", "moderation"]) assert.ok(p[k], `${tree} "${prompt}": still asks the ${k} choice`);
      // Subscription is one fee option the owner picks, never the payout default.
      assert.doesNotMatch(sections(text).preloaded, /subscription/i, `${tree} "${prompt}": subscription is not preloaded`);
      assert.match(p.fee, /subscription/, `${tree} "${prompt}": subscription stays a fee option`);
    }
    // The README route still picks this preset and says what it is for, which the preset no longer repeats.
    assert.match(read(tree, README), /^\| `marketplace` \| Two sides \(buyers and sellers, hosts and guests\) and payments between them \|$/m);
  }
});

test("AC-12-4: the task reads fewer bytes than before; startup is not part of the cost", () => {
  for (const tree of TREES) {
    const after = bytes(tree, PRESET);
    assert.ok(after < BYTES_BEFORE, `${tree}: marketplace.md ${after} B < ${BYTES_BEFORE} B`);
    const readme = bytes(tree, README);
    assert.ok(readme + after < readme + BYTES_BEFORE, `${tree}: task ${readme + after} B < ${readme + BYTES_BEFORE} B`);
  }
});

test("AC-12-4 catches: a shorter preset that drops a choice or instruction, moves a question into the defaults, or differing host copies", () => {
  const text = read(TREES[0], PRESET);
  const fee = "- Fee model, first and open: commission, listing fee or subscription.\n";
  const cuts = [
    ["a dropped subscription option", text.replace(", listing fee or subscription.", " or listing fee.")],
    ["a dropped first-and-open marker", text.replace("Fee model, first and open:", "Fee model:")],
    ["the fee asked after another question", text.replace(fee, "").replace("- Whether the two sides", fee + "- Whether the two sides")],
    ["a dropped cold-start question", text.replace("- Which side comes first, and how you'll get them (the cold-start plan shapes the MVP).\n", "")],
    ["a dropped moderation question", text.replace(", and how you'll moderate it", "")],
    ["a dropped seller payout default", text.replace(" Stripe Connect (seller payouts),", "")],
    ["a dropped Go-backend alternative", text.replace("; with a Go backend the server-side ones move into the Go service, see `stacks/tanstack-start-addons/README.md`", "")],
    ["a dropped refunds floor", text.replace(" refunds and disputes through Stripe;", "")],
    ["a dropped heading", text.replace("## Still ask\n", "")],
    ["payouts merged into subscriptions", text.replace("Stripe Connect (seller payouts)", "Stripe subscriptions (seller payouts)")],
    ["the fee turned into a default", text.replace(fee, "").replace("- **Risk:**", "- **Fee:** a 10% commission.\n- **Risk:**")],
  ];
  for (const [name, cut] of cuts) {
    assert.notEqual(cut, text, `${name} changes the text`);
    assert.notDeepEqual(problems(cut), [], `${name} is caught`);
  }
  assert.equal(plan(cuts[5][1], { exchangesPayments: true }).payouts, null, "without Stripe Connect a paying marketplace gets no payout default");
  assert.equal(plan(cuts[3][1], { exchangesPayments: true }).firstSide, null, "without the cold-start question no first side is asked");
  const drifted = text.replace("listing fee", "listing charge");
  assert.notEqual(drifted, read(TREES[1], PRESET), "a differing host copy is caught by the identity check");
});
