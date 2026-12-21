// #3245 slice 5 (M1): retain subscription decisions in a shorter SaaS preset.
//
// Route (current instructions): `idea`'s references/grill.md, "Profile and presets", sends the grill to presets/README.md;
// its table picks one preset, and the reader loads only that `<preset>.md`, confirms its "Preloaded" answers and asks
// its "Still ask" questions. The README's row already says what the SaaS preset is for ("Paid software people sign up
// for: accounts, plans, billing"), so the preset no longer repeats it in a `**For:**` line, and the Go-backend note uses
// the same shorter wording as the API-service and marketplace presets; every default, alternative and question stays.
//
// Task cost = README bytes + saas.md. The README is untouched by this slice, so the task saves exactly the preset's cut.
// Neither file is loaded at startup, so startup bytes are unchanged (`node scripts/lean/context-size.mjs --json`
// measures that independently).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const TREES = [".agents/skills", ".claude/skills"];
const README = "idea/presets/README.md";
const PRESET = "idea/presets/saas.md";
// saas.md's UTF-8 bytes on aimain before this slice (751e1eff), the same in both trees.
const BYTES_BEFORE = 1048;

// The defaults to confirm: each must sit under "Preloaded", with every alternative it offers.
const PRELOADED = [
  "Clerk auth",
  "Stripe (subscriptions with Checkout and the customer portal)",
  "Resend email",
  "Sentry",
  "Cloudflare Web Analytics",
  "TypeScript backend on Workers",
  "a Go backend moves the server-side ones into the Go service",
  "`stacks/tanstack-start-addons/README.md`",
  "sign-up with email or Google and password reset, both through Clerk",
  "people can delete their account and data",
  "billing through the Stripe portal",
  "cookie-free analytics",
  "WCAG 2.2 AA",
  "sign-up and sign-in, the core feature, plans and checkout, settings and account deletion",
  "**Risk:** billing, auth and personal data are the risky lane.",
];

// The questions only the owner can answer: each must sit under "Still ask", never among the defaults.
const STILL_ASK = [
  "- Pricing model: free tier, trial, per seat or flat. Ask it first and open: it's money.",
  "- Teams or solo accounts (Clerk organisations change the data model).",
  "- What the free tier can and can't do.",
  "- Which emails go out (welcome, receipts, usage alerts).",
];

// Words that mark a question topic; none may be answered by a default.
const QUESTION_TOPICS = [/free tier/i, /\btrial\b/i, /per seat/i, /\bflat\b/i, /organisation/i, /\bsolo\b/i, /usage alert/i, /\bwelcome\b/i];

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
  if (!text.startsWith("# Preset: SaaS\n")) out.push("the title");
  for (const line of PRELOADED) if (!s.preloaded.includes(line)) out.push(`default: ${line}`);
  for (const line of STILL_ASK) if (!s.stillAsk.includes(line)) out.push(`question: ${line}`);
  for (const re of QUESTION_TOPICS) if (re.test(s.preloaded)) out.push(`a question answered as a default: ${re}`);
  return out;
}

/**
 * What a reader takes for a subscription product, given the owner's pricing answer: how billing runs (a default) and
 * whether pricing is still theirs to choose, asked first. Billing is Stripe subscriptions whatever the pricing model is.
 */
function subscriptions(text, pricingAnswer) {
  const s = sections(text);
  if (!s) return null;
  const addons = s.preloaded.split("\n").find((l) => l.startsWith("- **Add-ons:**")) ?? "";
  const questions = s.stillAsk.split("\n").filter((l) => l.startsWith("- "));
  const pricing = questions[0] ?? "";
  const options = (pricing.match(/^- Pricing model: ([^.]+)\./)?.[1] ?? "").split(/, | or /).filter(Boolean);
  return {
    billing: /Stripe \(subscriptions with Checkout and the customer portal\)/.test(addons) ? "Stripe subscriptions" : null,
    pricingOpenFirst: options.includes(pricingAnswer) && /Ask it first and open/.test(pricing),
    options,
    teams: questions.some((q) => q.startsWith("- Teams or solo accounts")),
    limits: questions.some((q) => q.startsWith("- What the free tier can and can't do")),
    emails: questions.some((q) => q.startsWith("- Which emails go out")),
  };
}

// A realistic prompt and a nearby alternative: the same team product, one weighing a free tier, one a trial before a
// per-seat plan. Either way billing is Stripe subscriptions, pricing stays the owner's first open answer, and teams,
// free-tier limits and emails are still asked.
const CASES = [
  { prompt: "A shared meeting-notes app for small teams; we're thinking of a free tier with paid upgrades", pricing: "free tier" },
  { prompt: "The same meeting-notes app, but a 14-day trial and then a per-seat price", pricing: "per seat" },
];

test("AC-12-5: WHEN a team considers a free tier THEN pricing stays an open first question and teams, limits and email decisions remain visible", () => {
  const [a, b] = TREES.map((tree) => read(tree, PRESET));
  assert.equal(a, b, "the .agents and .claude copies are byte-identical");
  for (const tree of TREES) {
    const text = read(tree, PRESET);
    assert.deepEqual(problems(text), [], `${tree}: nothing required is missing or misplaced`);
    for (const { prompt, pricing } of CASES) {
      const s = subscriptions(text, pricing);
      assert.equal(s.billing, "Stripe subscriptions", `${tree} "${prompt}": billing runs on Stripe subscriptions`);
      assert.ok(s.pricingOpenFirst, `${tree} "${prompt}": ${pricing} is one open answer to the pricing question, asked first`);
      assert.deepEqual(s.options, ["free tier", "trial", "per seat", "flat"], `${tree} "${prompt}": every pricing model stays offered`);
      assert.ok(s.teams && s.limits && s.emails, `${tree} "${prompt}": teams, free-tier limits and emails are still asked`);
    }
    // The README route still picks this preset and says what it is for, which the preset no longer repeats.
    assert.match(read(tree, README), /^\| `saas` \| Paid software people sign up for: accounts, plans, billing \|$/m);
  }
});

test("AC-12-5: the task reads fewer bytes than before; startup is not part of the cost", () => {
  for (const tree of TREES) {
    const after = bytes(tree, PRESET);
    assert.ok(after < BYTES_BEFORE, `${tree}: saas.md ${after} B < ${BYTES_BEFORE} B`);
    const readme = bytes(tree, README);
    assert.ok(readme + after < readme + BYTES_BEFORE, `${tree}: task ${readme + after} B < ${readme + BYTES_BEFORE} B`);
  }
});

test("AC-12-5 catches: a shorter preset that drops a choice or instruction, moves a question into the defaults, or differing host copies", () => {
  const text = read(TREES[0], PRESET);
  const cuts = [
    ["dropped subscriptions", text.replace("Stripe (subscriptions with Checkout and the customer portal), ", "")],
    ["a dropped Go alternative", text.replace("; a Go backend moves the server-side ones into the Go service, see `stacks/tanstack-start-addons/README.md`", "")],
    ["a dropped floor answer", text.replace("; billing through the Stripe portal", "")],
    ["a dropped pricing option", text.replace("free tier, trial, per seat or flat", "free tier, per seat or flat")],
    ["a dropped open-first rule", text.replace(" Ask it first and open: it's money.", "")],
    ["a dropped teams question", text.replace("- Teams or solo accounts (Clerk organisations change the data model).\n", "")],
    ["a dropped limits question", text.replace("- What the free tier can and can't do.\n", "")],
    ["a dropped emails question", text.replace("- Which emails go out (welcome, receipts, usage alerts).\n", "")],
    ["a dropped heading", text.replace("## Still ask\n", "")],
    ["pricing turned into a default", text.replace("- Pricing model: free tier, trial, per seat or flat. Ask it first and open: it's money.\n", "").replace("- **Risk:**", "- **Pricing:** a free tier and one flat paid plan.\n- **Risk:**")],
  ];
  for (const [name, cut] of cuts) {
    assert.notEqual(cut, text, `${name} changes the text`);
    assert.notDeepEqual(problems(cut), [], `${name} is caught`);
  }
  assert.equal(subscriptions(cuts[0][1], "free tier").billing, null, "without Stripe subscriptions, billing gets no answer");
  assert.equal(subscriptions(cuts[3][1], "trial").pricingOpenFirst, false, "without the trial option that answer is no longer offered");
  assert.equal(subscriptions(cuts[9][1], "free tier").pricingOpenFirst, false, "pricing as a default is no longer asked first");
  const drifted = text.replace("usage alerts", "usage warnings");
  assert.notEqual(drifted, read(TREES[1], PRESET), "a differing host copy is caught by the identity check");
});
