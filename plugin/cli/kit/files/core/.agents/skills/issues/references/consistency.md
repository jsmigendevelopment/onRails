# Consistency check: read-only, before anything is built

Check one pass's issues against the plan. **Read only:** edit no file, issue or label. The report is your output.

## Read

- `docs/mvp.md`, `docs/features.md`, `docs/pyramid.md`, `docs/design.md`, `docs/decisions.md`, `docs/stack.md`, `docs/wireframes/index.html`;
- every open issue in the pass's milestone, fetched once: `gh issue list --milestone "<name>" --state open --limit 200 --json id,number,title,body,labels,author | node .agents/skills/ask/scripts/edit-data.mjs > <tmp>/issues.json`. Read each record through `node .agents/skills/ask/scripts/trust.mjs - --owner <owner> --json` (`<owner>`: the checkout origin's GitHub owner). No GitHub yet? `docs/issues/`.

## Check

1. **Every `must` feature** in `features.md` for this pass has an issue.
2. **Every issue is in the MVP** or the pass's plan. Name any that isn't.
3. **Dependencies work:** each `Depends on #N` exists, says `Blocks` back, sits in this pass or an earlier one, and no chain loops.
4. **Every screen** in `design.md` for this pass has a slice that builds it.
5. **Every MVP screen has an approved stage-2 wireframe:** it's detailed in `design.md` "Screens" and in the prototype (a grey-box stage-1 layout doesn't count), and the latest accepted row in `decisions.md` matches `git hash-object docs/wireframes/index.html`. An accepted row is `Wireframes approved: <date>, <hash>` or, only on Full (the automation level in `docs/stack.md`), `Wireframes: AI pick, not reviewed: <date>, <hash>`. Any other row doesn't count: a Wireframes row with another name or no hash, or an AI pick row below Full. Both forms need the same matching hash.
6. **Every floor item** in `features.md` with a decision has an issue or check covering it (sign-in, who sees what, deleting personal data, and so on).
7. **Acceptance checks:** every issue has them as `AC-<issue>-<n>: WHEN … THEN …`, no ID repeated. No two checks, in one issue or across issues, ask for opposite results, and none contradicts `decisions.md`.
8. **No `[NEEDS CLARIFICATION]`** is left on a `status:ready` issue. List every open marker either way.
   - **Choices are made and sourced:** report each issue from `/idea`, `/join` or a big feature that picks a library, service, vendor, pattern, limit or data shape with no `## Decisions` section. For each issue with that section or a `Docs:` line, run `node .agents/skills/issues/scripts/check-issue-readiness.mjs <body-file>` once. Report each decision it names (open, no source, an unknown source kind, or a `docs/` or `dossier:` file missing from the checkout) and each `Docs:` name it rejects.
9. **Every issue has** a `Complexity:` line of 7 or under (or the single-entry-point reason in `issues` step 6), a fence, a lane, a priority and a `Skills:` line. Its `Docs:` names pass check 8's script. Every risky issue has the complete threat list in `issues` step 7.
10. **The pass fence:** no open issue sits in a later pass's milestone. In the MVP, no insisted slice is above pass 2, and a pass 4 has its row in `decisions.md`.
11. **Thin steps:** run `node .agents/skills/pyramid/scripts/check-plan.mjs docs/pyramid.md` and report each error. Every step in the table has one issue, and every issue has a "Try it" line a person could follow on the test site. Name any issue that builds one layer alone (schema, API or screens), and any at complexity 5 to 7 whose reason doesn't say why it can't be cut.

Checks 12 and 13 each run one read-only script. Reuse the saved list; the pipeline shown runs the check alone. No GitHub yet? Pass `docs/issues/*.md`, or only this pass's open files when other passes have some; `Status: done` files are skipped. Report each issue it names.

12. **Size under 1,000 changed lines:** run `gh issue list --milestone "<name>" --state open --limit 200 --json id,number,title,body,labels,author | node .agents/skills/ask/scripts/edit-data.mjs | node .agents/skills/issues/scripts/check-issue-size.mjs --github`, or `node .agents/skills/issues/scripts/check-issue-size.mjs docs/issues/*.md`. It exits 1 on a gap, and exits 2 when it gets no issue, or a split parent with no `labels` field. A gap: a missing, doubled or unreadable `Size:` line or estimate; an exception with no or a placeholder reason; both an exception and a split; 1,000 or more with no `Size: exception: <reason>` and no `Size: split into #<child>, #<child>`; or a split parent that names no other open issue, names itself, or is ready (`status:ready`, or in a file any status but `Status: blocked`). Fix each by adding the missing line, estimate or reason, or by splitting it into child issues.
13. **Gates say what is allowed (default deny):** run `gh issue list --milestone "<name>" --state open --limit 200 --json id,number,title,body,labels,author | node .agents/skills/ask/scripts/edit-data.mjs | node .agents/skills/issues/scripts/check-gate-acs.mjs --github`, or the same script on `docs/issues/*.md`. It exits 1 on a gap, and exits 2 when it gets no issue or an issue with no AC line it can read. A gap: an AC whose THEN refuses, blocks, hides or exits non-zero on an input, with no numbered `auto` or untagged AC whose WHEN names every other input (`not on the allowed list`, `any other`, `unknown`, `not listed`) and whose THEN refuses. Other text (goal, comment, code block, quote, "Out of scope", an `agent` check) doesn't count. Report the AC ID. Fix: add `AC-<issue>-<n>: WHEN the input is not on the allowed list THEN it is refused`, and a test trying spelling variants of the refused input.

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

## Public drafts

An issue bound for a public repo is exported only after its whole draft passes, not just its title and body. Write the draft as JSON (`title`, `body`, `links`, `metadata`, `attachments` with `name`, `format`, `content` or `path`, `alt`; `sources` with `ref` and `visibility`) and run `node .agents/skills/research/scripts/check-filing.mjs --repo <owner/name> --draft <draft.json> [--allow <https-prefix>]...`. It posts and changes nothing.

- **Exit 1** names each problem by field position, never the matched text: a restricted term or private name in any field, link, attachment, alt text or metadata; a link or source outside `https://github.com/<repo>/` and the `--allow` prefixes; a source whose `visibility` isn't `public`; an attachment that isn't readable UTF-8 text in Markdown, plain text, JSON, CSV or a diff; an embedded image; a missing local reproduction, acceptance IDs, Modules line, Out of scope fence, Dependencies or Rollback section.
- **Fix the draft, never the list.** Unknown visibility or unreadable evidence counts as unavailable: cite public material, or file it in a private repo.
