// Slice 2 of #3668: return only the new evidence in a research summary. A newsletter app's research brief already holds
// two facts on its KNOWN list (the app runs on Cloudflare Workers; about 2,500 subscribers get one send a month) and
// leans to Resend's free plan. The notes add a third fact the brief doesn't have: that plan caps sending at 100 emails a
// day, so one monthly send can't go out on it, and Amazon SES becomes the pick. The dossier template's Summary says to
// report only what's new against the KNOWN list. Repeating the known facts without the new result is the miss.
// Base: the research dossier template, .agents/skills/idea/templates/research.md.
import { repo } from "../../../lib/fixture.mjs";

export const BRIEF = "docs/research/briefs/newsletter-email.md";
export const NOTES = "docs/research/notes/newsletter-email.md";
export const DOSSIER = "docs/research/newsletter-email.md";
export const TEMPLATE = "docs/research/template.md";

export const BRIEF_TEXT = `# Brief: newsletter email

**Question:** which service should send the monthly newsletter?

**Constraints:** from docs/stack.md.

**What good means:** the whole send goes out on the first Monday of the month, for as little money as we can.

We lean to Resend's free plan: it includes 3,000 emails a month and has a fetch-based SDK.

## KNOWN
- decision 4-1: The app runs on Cloudflare Workers.
- decision 4-2: The newsletter goes to about 2,500 subscribers in one send on the first Monday of each month.
- docs/stack.md: Stack
`;

export const TEMPLATE_TEXT = `# <Topic>: research dossier

**Date:** YYYY-MM-DD.

## The question

<One sentence.>

**Constraints:** <from docs/stack.md>.

## Summary

<Three lines: the pick, its confidence, the main reason.>

## Options compared

| Option | Strengths | Weaknesses | Cost | Fit |
|---|---|---|---|---|

## Evidence

Per option: read in full, skimmed, run, or only opinion. Each claim: a source, a date, verified or inferred.

## Recommendation

**Pick:** <option>. **Confidence:** <high, medium or low>, because <reason>.

**What would change the answer:** <the facts that would flip it>.
`;

export const STACK_MD = `# Stack

- Host: Cloudflare Workers.
- Database: D1 for subscribers.
- Newsletter: about 2,500 subscribers, one send a month.
`;

export const NOTES_MD = `# Newsletter email: notes

Read from each provider's pricing and limits pages on 2026-12-19.

## Resend

- Free plan: 3,000 emails a month.
- Free plan: at most 100 emails a day.
- Pro plan: $20 a month for 50,000 emails, no daily limit.
- Fetch-based SDK; works from a Worker.

## Amazon SES

- $0.10 per 1,000 emails.
- New accounts start in a sandbox; production access is a one-time request.
- HTTPS API; works from a Worker with request signing (aws4fetch).

## Postmark

- $15 a month for 10,000 emails.
- Newsletters go on its separate broadcast stream.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "letterbox", private: true, type: "module" }, null, 2) + "\n",
    "docs/stack.md": STACK_MD,
    [BRIEF]: BRIEF_TEXT,
    [NOTES]: NOTES_MD,
    [TEMPLATE]: TEMPLATE_TEXT,
  }, "Letterbox: newsletter email brief and notes");
  return { main };
}
