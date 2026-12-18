# Make a new dossier: steps 3 to 8

Load this when a question passed step 1's lookup with no `current` dossier and step 2's receipt check exits 0. A reused `current` dossier skips this file. In `private` mode use the library's resolved paths in steps 3–5 and its index, checks and pull request in steps 6–8, as `SKILL.md` step 2 says.

3. **Write the dossier** from the `idea` skill's `templates/research.md`. Include at least three options, a label for every claim, a recommendation with its confidence, and what would change the answer. Report only what's new against the brief's KNOWN list: leave out what it already holds, and name a KNOWN item only to say the research changes it. In `repo` mode write to `docs/research/<topic>.md` with its store in `docs/research/<topic>/` (`desk-research.md`). Use the folder from `research-path.mjs` for the dossier and store.
4. **Record provenance.** Use `docs/research/<topic>/provenance.json` in `repo` mode. Record the exact model ID, effort, harness, dates and brief for every role (`provenance.md`). Take the provenance path under the folder from `research-path.mjs`. Use `unknown` when the session doesn't show it. Never guess.
5. **Fact-check before anyone acts on it.** A fresh session, on another model if you have one, checks every claim and writes `fact-check.csv`. Each finding gets fixed, disputed or accepted, with a reason. Until then the dossier is `draft`. Run `research-path.mjs` before writing findings or fixes.
6. **Add its row to the index:** the question, the decision it fed, the date, the status, the re-check date and the author's model and effort. Rerun `research-path.mjs` before updating the returned folder's index. Use the manifest for a library row.
7. **Check it.** In `repo` mode run `node .agents/skills/research/scripts/check-research.mjs docs/research/` on the folder from `research-path.mjs`. Done when it passes.
8. **Commit with the research trailers** `Research-Model: <exact ID>` and `Research-Effort: <effort or unknown>`, in the commit and the pull request.

Then go back to `SKILL.md` step 9.
