# Research brief: one question, plan review cost against benefit

Model: GPT-6.2 Astra, extra-high effort. It is the owner's choice for this research (2026-12-01). It also follows the owner's rule "one brief, one job" (#1192): this run answers ONE question.

## The one question
In an AI-agent build loop, is a cheap review of the builder's edge-case plan, done before any code is written, worth its cost compared with catching the same defects in code review afterwards? Under what conditions?

## Why this is a separate run
The dossier `docs/research/plan-and-review.md` (in this checkout) answered the broader questions. Its fact-check withdrew the only evidence on whether a defect caught at plan time costs less to fix than one caught at code review. The JPL inspection claim (Kelly, Sherif and Hops) had no readable source. So this question is thin. Read the dossier, its `fact-check.csv` and `claims.csv` first, and don't redo what it already settles.

## What good evidence looks like
- Primary sources you can actually read: defect-cost-by-phase studies (software inspections, design reviews, requirements reviews) with their method and caveats.
- LLM or agent studies where a plan or spec review happened before code generation, and its measured effect on defects, rework or cost.
- Counter-evidence: studies finding no phase cost escalation, or plan review that added cost without benefit.
- This repo's own data: the 2026-12-01 verdict census in `docs/research/plan-and-review/runs/`, and the review records in `docs/insights/`.

Label every claim, as the `research` skill and `references/desk-research.md` require. Write "not found in N searches" when that's the finding.

## Where to write
- Follow `.agents/skills/research/SKILL.md`: write one dossier for this question at `docs/research/plan-review-cost.md`, with its store in `docs/research/plan-review-cost/`. Add its index row.
- Add one line to `docs/research/plan-and-review.md`'s own question 7 section that links to it. Change nothing else there.
- Save as you go.

## Runner notes
- You run in Codex CLI with web search, but no git or GitHub credentials and no way to start a Claude agent.
- Don't commit or push: the coordinator commits and opens the PR.
- Leave the status `draft`, with a short "Fact-check list". A fresh Claude agent fact-checks it.
- Run `node .agents/skills/research/scripts/check-research.mjs docs/research/` at the end, and fix what it reports.
- Public repo: no private project names, people, emails, accounts, hosts or local paths. Cite the other project only as "another project on the same loop".

## Done when
Your final message lists the files you wrote, then answers the one question in three lines or fewer: yes, no, or under which conditions, with the confidence. Then say whether this changes the parent dossier's "pilot a cheap plan review only on repeat or hard-to-reproduce issues".

## Limits
Change no skill. Never read `.env`, never print secrets, never add GitHub Actions.
