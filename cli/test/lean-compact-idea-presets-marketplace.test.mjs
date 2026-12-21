// #3245 slice 4 (M1): surface the choices that distinguish a marketplace in a shorter marketplace preset.
//
// Route (current instructions): `idea`'s references/grill.md, "Profile and presets", sends the grill to presets/README.md;
// its table picks one preset, and the reader loads only that `<preset>.md`, confirms its "Preloaded" answers and asks
// its "Still ask" questions. The README's row already says what the marketplace preset is for ("Two sides (buyers and
// sellers, hosts and guests) and payments between them"), so the preset no longer repeats it in a `**For:**` line, and
// the Go-backend note uses the same shorter wording as the API-service preset; every default, alternative and question
// stays.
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
// marketplace.md's UTF-8 bytes on aimain before this slice (ea6f1bb8), the same in both trees.
const BYTES_BEFORE = 1022;

// The defaults to confirm: each must sit under "Preloaded", with every alternative it offers.
const PRELOADED = [
  "Clerk auth",
  "Stripe Connect (seller payouts)",
  "R2 uploads (listings, photos)",
  "Resend email",
  "Sentry",
  "Cloudflare Web Analytics",
  "Turnstile",
  "TypeScript backend on Workers",
  "a Go backend moves the server-side ones into the Go service",
  "`stacks/tanstack-start-addons/README.md`",
  "both sides sign up",
  "reporting and blocking users",
  "refunds and disputes through Stripe",
  "people can delete their account and data",
  "WCAG 2.2 AA",
  "sign-up per side, create a listing, browse and search, checkout, payouts, messaging or reviews",
  "**Risk:** payments, payouts, uploads and user-to-user content are the risky lane.",
];

// The questions only the owner can answer: each must sit under "Still ask", never among the defaults.
const STILL_ASK = [
  "- Fee model: commission, listing fee or subscription. Ask it first and open.",
  "- Which side comes first, and how you'll get them (the cold-start plan shapes the MVP).",
  "- Whether the two sides talk directly, and how you'll moderate it.",
];

// Words that mark a question topic; none may be answered by a default.
const QUESTION_TOPICS = [/\bcommission\b/i, /listing fee/i, /subscription/i, /comes first/i, /cold-start/i, /moderat/i];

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
  return out;
}

/**
 * What a reader takes for money moving between two parties, given the owner's fee answer: how sellers get paid (a
 * default) and whether the fee is still theirs to choose. Sellers are paid through Connect whatever the fee model is.
 */
function payments(text, feeAnswer) {
  const s = sections(text);
  if (!s) return null;
  const addons = s.preloaded.split("\n").find((l) => l.startsWith("- **Add-ons:**")) ?? "";
  const fee = s.stillAsk.split("\n").find((l) => l.startsWith("- Fee model:")) ?? "";
  const options = (fee.match(/^- Fee model: ([^.]+)\./)?.[1] ?? "").split(/, | or /).filter(Boolean);
  return {
    payouts: /Stripe Connect \(seller payouts\)/.test(addons) ? "Stripe Connect" : null,
    feeOpen: options.includes(feeAnswer) && /Ask it first and open\./.test(fee),
    options,
  };
}

// A realistic prompt and a nearby alternative: the same two-sided app, one taking a commission per booking, one charging
// sellers a monthly subscription. Either way sellers are paid out through Connect and the fee stays the owner's answer.
const CASES = [
  { prompt: "A marketplace where dog owners book and pay local walkers; we keep a cut of each walk", fee: "commission" },
  { prompt: "The same dog-walking marketplace, but walkers pay us a monthly subscription to be listed", fee: "subscription" },
];

test("AC-12-4: WHEN two parties exchange payments THEN seller payouts remain distinct from subscriptions and the fee, first side and moderation remain open", () => {
  const [a, b] = TREES.map((tree) => read(tree, PRESET));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, PRESET);
    assert.deepEqual(problems(text), [], `${tree}: nothing required is missing or misplaced`);
    for (const { prompt, fee } of CASES) {
      const p = payments(text, fee);
      assert.equal(p.payouts, "Stripe Connect", `${tree} "${prompt}": sellers are paid out through Stripe Connect`);
      assert.ok(p.feeOpen, `${tree} "${prompt}": ${fee} is one open answer to the fee question, asked first`);
      assert.deepEqual(p.options, ["commission", "listing fee", "subscription"], `${tree} "${prompt}": every fee model stays offered`);
      const { stillAsk } = sections(text);
      for (const q of STILL_ASK) assert.ok(stillAsk.includes(q), `${tree} "${prompt}": still asks ${q}`);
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
  const cuts = [
    ["dropped seller payouts", text.replace("Stripe Connect (seller payouts), ", "")],
    ["payouts swapped for subscriptions", text.replace("Stripe Connect (seller payouts)", "Stripe Billing (subscriptions)")],
    ["a dropped Go alternative", text.replace("; a Go backend moves the server-side ones into the Go service, see `stacks/tanstack-start-addons/README.md`", "")],
    ["a dropped floor answer", text.replace("; refunds and disputes through Stripe", "")],
    ["a dropped fee option", text.replace("commission, listing fee or subscription", "commission or subscription")],
    ["a dropped open-first rule", text.replace(" Ask it first and open.", "")],
    ["a dropped first-side question", text.replace("- Which side comes first, and how you'll get them (the cold-start plan shapes the MVP).\n", "")],
    ["a dropped moderation question", text.replace("- Whether the two sides talk directly, and how you'll moderate it.\n", "")],
    ["a dropped heading", text.replace("## Still ask\n", "")],
    ["the fee turned into a default", text.replace("- Fee model: commission, listing fee or subscription. Ask it first and open.\n", "").replace("- **Risk:**", "- **Fee:** a 10% commission per sale.\n- **Risk:**")],
  ];
  for (const [name, cut] of cuts) {
    assert.notEqual(cut, text, `${name} changes the text`);
    assert.notDeepEqual(problems(cut), [], `${name} is caught`);
  }
  assert.equal(payments(cuts[1][1], "subscription").payouts, null, "with subscriptions in place of payouts, sellers get no payout answer");
  assert.equal(payments(cuts[4][1], "listing fee").feeOpen, false, "without the listing-fee option that answer is no longer offered");
  const drifted = text.replace("moderate it", "police it");
  assert.notEqual(drifted, read(TREES[1], PRESET), "a differing host copy is caught by the identity check");
});
