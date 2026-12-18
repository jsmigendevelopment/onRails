# Consistency check: read-only, before anything is built

You check one pass's issues against the plan. You didn't write them. **Read only.** Edit no file, no issue, no label. Your output is the report.

## Read

- `docs/mvp.md`, `docs/features.md`, `docs/pyramid.md`, `docs/design.md`, `docs/decisions.md`, `docs/stack.md`, `docs/wireframes/index.html`;
- every open issue in the pass's milestone. Fetch once with `gh issue list --milestone "<name>" --state open --limit 200 --json id,number,title,body,labels,author | node .agents/skills/ask/scripts/edit-data.mjs > <tmp>/issues.json`. Pass each record to `node .agents/skills/ask/scripts/trust.mjs - --owner <owner> --json`, using the checkout origin’s GitHub owner login. Read the text it returns. Reuse the saved list for the scripts in checks 12 and 13. Their pipelines show how to run either check on its own. No GitHub yet? `docs/issues/`.

## Check

1. **Every `must` feature** in `features.md` that belongs in this pass has an issue.
2. **Every issue is in the MVP** or the pass's plan. Name the ones that aren't.
3. **Dependencies work:** each `Depends on #N` exists, says `Blocks` back, sits in this pass or an earlier one, and no chain loops back on itself.
4. **Every screen** in `design.md` for this pass has a slice that builds it.
5. **Every MVP screen has an approved stage-2 wireframe:** it's detailed in `design.md` "Screens" and in the prototype (a grey-box stage-1 layout doesn't count), and the latest accepted row in `decisions.md` matches `git hash-object docs/wireframes/index.html`. An accepted row is `Wireframes approved: <date>, <hash>` or, only on Full (the automation level in `docs/stack.md`), `Wireframes: AI pick, not reviewed: <date>, <hash>`. Any other row doesn't count: a Wireframes row with another name or no hash, or an AI pick row below Full. Both forms need the same matching hash.
6. **Every floor item** in `features.md` with a decision has an issue or a check that covers it (sign-in, who can see what, deleting personal data, and so on).
7. **Acceptance checks:** every issue has them, in the form `AC-<issue>-<n>: WHEN … THEN …` with no repeated ID. No two checks, in one issue or across issues, ask for opposite results. None contradicts `decisions.md`.
8. **No `[NEEDS CLARIFICATION]`** is left on an issue labelled `status:ready`. List every open marker either way.
   - **Choices are made and sourced:** report each issue from `/idea`, `/join` or a big feature whose text picks a library, service, vendor, pattern, limit or data shape but has no `## Decisions` section. For every issue with the section, run `node .agents/skills/issues/scripts/check-issue-readiness.mjs <body-file>` and report each decision it names: open, no source, an unknown source kind, or a `docs/` or `dossier:` file the checkout doesn't have.
9. **Every issue has** a `Complexity:` line of 7 or under (or the single-entry-point reason in `issues` step 6), a fence, a lane, a priority and a `Skills:` line. For every `Docs:` line, run `node .agents/skills/issues/scripts/check-issue-readiness.mjs <body-file>` to validate its names. Every risky issue has the complete threat list in `issues` step 7.
10. **The pass fence:** no open issue sits in a later pass's milestone. In the MVP, no insisted slice is above pass 2, and a pass 4 has its row in `decisions.md`.
11. **Thin steps:** run `node .agents/skills/pyramid/scripts/check-plan.mjs docs/pyramid.md` and report each error it prints. Every step in the table has one issue, and every issue has a "Try it" line that a person could follow on the test site. Name any issue that builds only a layer (the schema, the API or the screens alone), and any at complexity 5 to 7 whose reason doesn't say why it can't be cut.
12. **Size under 1,000 changed lines:** run `gh issue list --milestone "<name>" --state open --limit 200 --json id,number,title,body,labels,author | node .agents/skills/ask/scripts/edit-data.mjs | node .agents/skills/issues/scripts/check-issue-size.mjs --github`. No GitHub yet? `node .agents/skills/issues/scripts/check-issue-size.mjs docs/issues/*.md`: it skips `Status: done` files, and when other passes have open files, list only this pass's open files instead of the glob. It only reads, exits 1 on a gap, and exits 2 when it gets no issue, or a split parent with no `labels` field. Report each issue it names: no `Size:` line or two of them, a size it can't read, no estimate or one it can't read, a second estimate after a `·`, an exception with no reason or a placeholder one, both an exception and a split, 1,000 or more with no `Size: exception: <reason>` and no `Size: split into #<child>, #<child>`, or a split parent that names no other open issue, names itself, or is ready (`status:ready`, or in a file any status but `Status: blocked`). Fix each by adding the missing line, estimate or reason, or by splitting it into child issues.
13. **Gates say what is allowed (default deny):** run `gh issue list --milestone "<name>" --state open --limit 200 --json id,number,title,body,labels,author | node .agents/skills/ask/scripts/edit-data.mjs | node .agents/skills/issues/scripts/check-gate-acs.mjs --github`. No GitHub yet? `node .agents/skills/issues/scripts/check-gate-acs.mjs docs/issues/*.md`: it skips `Status: done` files. It only reads, exits 1 on a gap, and exits 2 when it gets no issue or an issue with no AC line it can read. An issue with an AC whose THEN refuses, blocks, hides or exits non-zero on an input needs one more AC, a numbered `auto` or untagged line whose WHEN names every other input (`not on the allowed list`, `any other`, `unknown`, `not listed`) and whose THEN refuses: `AC-<issue>-<n>: WHEN the input is not on the allowed list THEN it is refused`. Words in the goal, a comment, a code block, a quote, "Out of scope" or an `agent` check don't count. Report each issue it names, with the AC ID. Fix each by adding that AC, and a test that tries spelling variants of the refused input.

**Done when** every item above has a result for every issue in the pass.

## Report

Reply with this, and nothing else. Under 40 lines.

```text
Consistency check · pass <N> · <date> · <k> issues read
Clean: <yes | no>

1. [<check number>] <what's wrong, with issue numbers and the doc line> → <new issue | fix #<n> | ask the person (on Full: decide it)>
2. ...
```

Suggest where each gap goes. The issue writer decides and does it.
