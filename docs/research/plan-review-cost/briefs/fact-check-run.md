# Fact-check run brief · 2026-12-01

The coordinator's brief to the fact-checker, as given, with local paths replaced by descriptions.

You are the independent fact-checker for a single-question onRails research dossier, run as the `research` skill's fact-check step. The author was GPT-6.2 Astra; you are a different model. The repo is public.

Setup: work in a fresh worktree of `origin/docs/research-plan-review-cost` (head 45527704), never in the shared checkout.

Read the research skill, its fact-check step and the reference files it names for fact-checking; the new dossier `docs/research/plan-review-cost.md` and its store, especially `claims.csv` and `sources.csv`; and the parent `docs/research/plan-and-review.md`. Its own fact-check withdrew a JPL inspection cost claim because the scanned PDF couldn't be read. The new dossier's question is whether a cheap plan review before code is worth it compared with catching the same defects in code review.

Do:
1. Check every claim against its cited source. Open the web sources and confirm each claim says what the source says. Watch for cost-escalation claims that cite secondary sources, or ones that can't be read.
2. Label each claim confirmed, corrected or removed. Fix wrong claims in place and drop unsupported ones. Record a disposition row per claim in a `fact-check.csv` in the store, in the same shape the parent's store uses.
3. Check that the dossier's answer and its "the parent recommendation stands" still follow from the corrected evidence.
4. Privacy: no private names, accounts, hosts, user names or local paths. Another project appears only as "another project on the same loop".
5. If it passes, set the status to `current` as the skill defines, update its index row, record your role in `provenance.json` (model `claude-opus-5-5`, effort `unknown` if not shown), and run `node .agents/skills/research/scripts/check-research.mjs docs/research/` (0 errors).
6. Commit with the trailers `Fact-Check-Model: claude-opus-5-5` and the co-author line. Push normally to the branch. Then remove the worktree and the local branch.

Rules: don't open a PR; change nothing outside `docs/research/`; never read `.env` or secrets; never work around a denied command.

Report: the new head sha; the confirmed, corrected and removed counts; the most important correction; and the dossier's answer in three lines or fewer, with its confidence and whether it changes the parent recommendation.
