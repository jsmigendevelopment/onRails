# Competitor scan: the method

Steps 1 to 7 of the `research` skill's "Competitor scan". Step 0 stays in `SKILL.md`: resolve the destination and, in `private` mode, the library checkout and paths before any of these steps write.

1. **Find 3 to 8 competitors,** plus what people use today instead: a spreadsheet, a general tool, or nothing.
2. **For each:** what it does well, what it does badly, its pricing and free tier, and who it's for. Check its own site and docs, and say when you couldn't.
3. **What users complain about:** reviews, forums, app-store comments. Quote short and link.
4. **The gaps:** what nobody does well, and where this app could stand out.
5. **Write it** from the template, with its store, its `provenance.json` and its index row. In `repo` mode use `docs/research/competitors.md` (`kickoff/research/competitors.md` before the repo exists). Label every claim. Keep it under 2 pages. Rerun `research-path.mjs` at write time, including for its index, so a scan started before `git init` uses the current folder.
6. **Fact-check it in the background,** the same way as `SKILL.md` step 5. Until then it's `draft`. The fact-checker reruns `research-path.mjs` before writing.
7. **Bring back five lines** for the MVP topic: what exists, the top complaints, and the gaps. Say it's a draft until the fact-check is done. In `private` mode use step 10's handoff in `SKILL.md` instead.
