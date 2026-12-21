# Capture to the library

A research library is one private repo that holds the person's research from every project. Below Full, the person merges each library pull request. On Full, it stays open for the person, who finds it in the library. In `private` mode its link goes nowhere else: not in an FYI, the board, an issue, a project file or the handoff to the CTO. Its root `research-library.json` (shape: `library.schema.json`, next to this file) says where things go. Follow the manifest, not your memory of a layout. First setup ("No library yet") comes last: with a known library, skip it.

## Write directly to the library

Use this section when `destination` returns `private`, at every automation level. Use `library` and `library_path` from that result. Follow Capture steps 2–4 before the first brief, in a separate checkout outside the project: its fetch and push URLs both name the verified library, and its push defaults name no remote but `origin`. The real paths for the entry and indexes stay inside that checkout and respect `frozen`.

Every writer, helpers and the fact-checker included, runs `research-path.mjs <project dir> <library checkout>` before writing and uses the returned folder as the manifest root. Commit the author's brief at the resolved brief path. Give helpers and the fact-checker the checkout and their resolved paths before they start. Write the report, store, data and provenance (in the library schema from the start) directly at the manifest paths. The project is read-only context.

Finish with Capture steps 6–8. Before any push, rerun `destination` from the project and require the same verified private library. If it fails or the destination changed, give the setup step and wait, as research step 0 says. Use the private handoff in research step 10 for new and reused dossiers.

## When

Capture once the dossier passes its own check, after every `research` run (the competitor scan included), any research on the strongest tier, and anything the person calls "deep research" or asks you to "research properly" or "dig into". A quick lookup (a version, a doc link, one fact) is not captured.

## Find the library

Run `node .agents/skills/research/scripts/research-library.mjs library .`. It reads `[research]` from the personal profile only (`~/.onrails/profile.toml`, or `~/.ai-dev-workflow/profile.toml` before the move) and prints `library` (`owner/repo`) and `library_path` (a local clone, optional). A `library` in the project's `docs/profile.toml` is ignored, and it warns: tell the person to delete it. `offered` (whether the offer was already made) is read from either profile.

`library` set? Go to "Capture". Empty and `offered = false`? Go to "No library yet". Empty and `offered = true`? Skip the capture and say nothing. In `repo` mode on Full, skip capture and the offer. Leave `offered` unset. The research's FYI says so.

## Capture

The helper script is `node .agents/skills/research/scripts/research-library.mjs` (below: `rl`). Don't ask the person anything here.

1. **Check it's private:** `rl private <owner/repo>` (it reads `gh api repos/<owner/repo> --jq .private`); anything but `true` fails. On a fail, stop, copy nothing, and give the person the printed reason as an FYI. Never fall back to a public repo. For private work keep the raw diagnostics local and give only the safe setup step from `research-path.mjs`.
2. **Get a clean checkout:** `library_path` if its `origin` is that repo, else `gh repo clone <owner/repo>` into a scratch folder. Fetch, then branch `research/<slug>` from `origin/main` in a new worktree. Never commit to the library's `main`.
3. **Read the manifest:** `rl check <library>`. A fail stops the capture; report it.
4. **Get the paths.** Run `research-path.mjs` from the project before writing. Private mode: pass the verified worktree and use the returned root for the vars and manifest paths. Repo mode: copy the finished dossier from the returned project folder to the verified library. Write a vars file `{"slug": "<topic>", "helpers": ["<helper name>", ...]}`; the slug is the dossier's topic in kebab-case, `<project>-<topic>` if another project's entry has it. Run `rl paths <library> <vars.json>`.
5. **Write the entry** at those paths:
   - the report: the dossier;
   - the store: hypotheses, coverage, sources, claims, the fact-check disposition;
   - the data: measurement runs, byte for byte;
   - the briefs: every role's brief, verbatim, never rewritten or summarised;
   - the provenance record, in the schema at `provenance.schema`. Map each role from the app's `provenance.json`: exact model ID and effort as each session reported them, harness and version, dates. A value the app's record lacks is `unknown`, never a guess. Brief paths are relative to the store or the root, as `provenance.paths` says.
6. **Add the index entries:** put `date`, `title`, `summary` (two or three sentences), `question`, `decision`, `status`, `recheck`, `model`, `effort` and `project` in the vars file. Run `research-path.mjs` again before the index write. In private mode require the same returned root as in step 4. Run `rl index <library> <vars.json>`. Never touch a file listed in `frozen`. Then rebuild the catalogue that `research-lookup.mjs` searches: `node scripts/research-catalogue.mjs .` from the library root (#2068). Give the dossier a `Tags: <tag>, <tag>` line so lookups find it.
7. **Run every command in `checks`,** from the library root. A fail: fix the entry and run them again. Still failing after two fixes? Push the branch with `git push origin research/<slug>` and open the pull request as a draft that names the failing check.
8. **Commit, push and open the pull request.** Commit trailers: `Research-Model:` and `Research-Effort:`, as for the dossier. Push with `git push origin research/<slug>`. Always name `origin`: the checkout may set another push remote. Then `gh pr create --repo <owner/repo> --base main --head research/<slug>`. The body: the project, the question, the recommendation and the check results. Never merge it.

Done when the checks pass and the pull request is open, or step 1 or 3 refused and the person has the reason.

## Privacy

- The library may name private projects. That's fine inside it.
- Nothing goes from the library into another repo: no text, no names, no links.
- A public app gets nothing about the library: no pull request link, no repo name. For a `repo` mode capture, tell the person the link in the conversation.
- `library` and `library_path` live in `~/.onrails/profile.toml` only. Never write them into a project. `profile copy` and `init` replace them with a comment, and `doctor` flags a project copy that has them.

## Who runs it

The research session runs step 5's provenance mapping on its own tier: it knows what each role reported. A helper on the everyday model (see `routing`) can do the copying, index, checks and pull request; it adds no role to the record.

## No library yet

Below Full, offer once, the first time a capture would run. On Full, don't offer: `research` step 9 skips the capture.

> *"Want a private research library? Every deep research from every project would land there as a pull request you merge, so nothing is lost when a project ends. I'd make a private GitHub repo from the onRails template. (Recommended: yes.)"*

- **Yes:**
  1. `npx onrails research-library init <folder>`, for example `~/research-library`.
  2. `git init -b main`, add and commit in that folder.
  3. `gh repo create <github_owner>/research-library --private --source <folder> --push`. The owner comes from `[me] github_owner`; ask if it's empty.
  4. `rl private <owner>/research-library`. It must pass.
  5. In `~/.onrails/profile.toml` (never `docs/profile.toml`), set `library`, `library_path` and `offered = true`.
  6. Capture the research you just finished.
- **No:** set `offered = true` in `~/.onrails/profile.toml`, or in `docs/profile.toml` when there's no home profile (a cloud session). Add a line to `docs/decisions.md`. Never offer again.

Done when the profile says `offered = true`, and on a yes, the library exists, is private and has its first pull request.
