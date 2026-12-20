# Competitor scan: the method

Steps 1 to 7 of `research`'s "Competitor scan". Do `SKILL.md` step 0 first.

1. **Find 3 to 8 competitors,** plus the current workaround: a spreadsheet, a general tool, or nothing.
2. **For each:** strengths, weaknesses, its pricing and free tier, and who it's for. Check its own site and docs, or say you couldn't.
3. **What users complain about:** reviews, forums, app-store comments. Quote short and link.
4. **The gaps:** what nobody does well, and where this app could stand out, inferred from steps 2 and 3.
5. **Write it** from the template, with its store, `provenance.json` and index row. In `repo` mode use `docs/research/competitors.md` (`kickoff/research/competitors.md` before the repo exists). Label every claim; under 2 pages. Rerun `research-path.mjs` at write time, index included, so a scan begun before `git init` gets the current folder.
6. **Fact-check it in the background,** the same way as `SKILL.md` step 5. Until then it's `draft`. The fact-checker reruns `research-path.mjs` before writing.
7. **Bring back five lines** for the MVP topic: what exists, the top complaints, and the gaps. Say it's a draft until the fact-check is done. In `private` mode use step 10's handoff in `SKILL.md` instead.
