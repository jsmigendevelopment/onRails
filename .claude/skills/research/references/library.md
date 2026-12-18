# Capture to the library

A research library is one private repo that holds the person's research from every project. Below Full, the person merges each library pull request. On Full, it stays open for the person, who finds it in the library. In `private` mode its link goes nowhere else: not in an FYI, the board, an issue, a project file or the handoff to the CTO. The library says where things go in `research-library.json` at its root (shape: `library.schema.json`, next to this file). Follow the manifest, not your memory of a layout.

## Write directly to the library

Use this section when `destination` returns `private`, at every automation level. Use `library` and `library_path` from that result. Follow Capture steps 2–4 before the first brief. Use a separate checkout outside the project whose fetch and push URLs both name the verified library, and whose push defaults name no remote but `origin`. Check that the real paths for the entry and indexes stay inside that checkout and respect `frozen`. Before writing, run `research-path.mjs <project dir> <library checkout>` and use the returned folder as the manifest root.

Commit the author's brief at the resolved brief path. Give helpers and the fact-checker the library checkout and their resolved paths before they start. Write the report, store, data and provenance directly at the manifest paths. Write provenance in the library schema from the start. Use the project only to read context. Each writer runs `research-path.mjs` with the verified worktree before writing its files.

Finish with Capture steps 6–8. Before any push, rerun `destination` from the project and require the same verified private library. If it fails or the destination changed, give the setup step and wait, as research step 0 says. Use the private handoff in research step 10 for new and reused dossiers.

## When

Capture after these, once the dossier passes its own check:
- every run of the `research` skill, the competitor scan included;
- any research on the strongest tier;
- anything the person calls "deep research", or asks you to "research properly" or "dig into".

A quick lookup (a version, a doc link, one fact) is not captured.

## Find the library

Run `node .agents/skills/research/scripts/research-library.mjs library .`. It reads `[research]` from the personal profile only (`~/.onrails/profile.toml`, or `~/.ai-dev-workflow/profile.toml` before the move) and prints `library` (`owner/repo`) and `library_path` (a local clone, optional). A `library` in the project's `docs/profile.toml` is ignored, and it warns: tell the person to delete it. `offered` (whether the offer was already made) is read from either profile.

`library` set? Go to "Capture". Empty and `offered = false`? Go to "No library yet". Empty and `offered = true`? Skip the capture and say nothing. In `repo` mode on Full, skip capture and the offer. Leave `offered` unset. The research's FYI says so.

## Capture

The helper script is `node .agents/skills/research/scripts/research-library.mjs` (below: `rl`). Don't ask the person anything here.

1. **Check it's private:** `rl private <owner/repo>`. It runs `gh api repos/<owner/repo> --jq .private`. Anything but `true` fails it. On a fail, stop the capture, copy nothing, and tell the person the reason it printed, as an FYI. Never fall back to a public repo. For private work keep the raw diagnostics local and give only the safe setup step from `research-path.mjs` in an FYI.
2. **Get a clean checkout.** Use `library_path` if its `origin` is that repo. Otherwise `gh repo clone <owner/repo>` into a scratch folder. Fetch, then branch from `origin/main` in a new worktree: `research/<slug>`. Never commit to the library's `main`.
3. **Read the manifest:** `rl check <library>`. A fail stops the capture; report it.
4. **Get the paths.** Run `research-path.mjs` from the project context before writing. In private mode pass the verified worktree and use the returned root for the vars and manifest paths. In repo mode the existing capture copies the finished dossier from the returned project folder to the verified library. Write a vars file: `{"slug": "<topic>", "helpers": ["<helper name>", ...]}`. The slug is the dossier's topic, kebab-case. Taken by another project's entry? Prefix the project: `<project>-<topic>`. Run `rl paths <library> <vars.json>`.
5. **Write the entry** at those paths:
   - the report: the dossier;
   - the store: hypotheses, coverage, sources, claims, the fact-check disposition;
   - the data: measurement runs, byte for byte;
   - the briefs: every role's brief, verbatim. Never rewrite or summarise one;
   - the provenance record, in the format of the schema file at `provenance.schema`. Map each role from the app's `provenance.json`: the exact model ID and effort as each session reported them, the harness and its version, the dates. A value the app's record doesn't have is `unknown`. Never guess one. Brief paths are relative to the store or the root, as `provenance.paths` says.
6. **Add the index entries:** put `date`, `title`, `summary` (two or three sentences), `question`, `decision`, `status`, `recheck`, `model`, `effort` and `project` in the vars file. Run `research-path.mjs` again before the index write. In private mode require the same returned root as in step 4. Run `rl index <library> <vars.json>`. Never touch a file listed in `frozen`. Then rebuild the catalogue that `research-lookup.mjs` searches: `node scripts/research-catalogue.mjs .` from the library root (#2068). Give the dossier a `Tags: <tag>, <tag>` line so lookups find it.
7. **Run every command in `checks`,** from the library root. A fail: fix the entry and run them again. Still failing after two fixes? Push the branch with `git push origin research/<slug>` and open the pull request as a draft that names the failing check.
8. **Commit, push and open the pull request.** Commit trailers: `Research-Model:` and `Research-Effort:`, as for the dossier. Push with `git push origin research/<slug>`. Always name `origin`: the checkout may set another push remote. Then `gh pr create --repo <owner/repo> --base main --head research/<slug>`. The body: the project, the question, the recommendation and the check results. Never merge it.

Done when the checks pass and the pull request is open, or step 1 or 3 refused and the person has the reason.

## Privacy

- The library may name private projects. That's fine inside it.
- Nothing goes from the library into another repo: no text, no names, no links.
- A public app gets nothing about the library: no pull request link, no repo name. For a `repo` mode capture, tell the person the link in the conversation.
- `library` and `library_path` live in `~/.onrails/profile.toml` only. Never write them into a project. `profile copy` and `init` replace them with a comment, and `doctor` flags a project copy that has them.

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

## Who runs it

The research session runs step 5's provenance mapping, on its own tier: it knows what each role reported. The copying, the index, the checks and the pull request can go to a helper on the everyday model (see `routing`). That helper adds no role to the record.
