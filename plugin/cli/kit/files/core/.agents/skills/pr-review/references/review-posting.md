# Normal-lane verdict: findings format and posting check

Load this after the checks in `SKILL.md`, when you prepare a normal-lane verdict. The merge rule, the five must-fix categories and the mandatory stops stay in `SKILL.md`'s Verdict section.

**Which path.** No findings: stop after the posting check. Any finding: read on through the findings path.

**Every draft.** Reviews are plain Markdown with no raw HTML (no HTML comments, no tags such as `<details>`), except each generated `<!-- onrails-insights ... -->` line, pasted as printed on its own line. Start every code fence at column 0, outside lists and quotes. Add exactly one top-level fenced block with the info string `findings`, holding a JSON array (`[]` for an approval with no findings). Two more fenced JSON arrays go before `findings` (#2419):
- **`acs`**, one entry per acceptance check: `id`, `type` (`auto` or `agent`), `result` (`pass`, `fail` or `unknown`), `head` (the full head sha), and for an `auto` AC the booleans `ran`, `rejects_wrong`, `positive_control` and `independent_expected`. `[]` only for a `no-issue` pull request.
- **`rulings`**, from round 2, before any new finding: one entry per open must fix from earlier rounds, `id`, `ruling` (`upheld`, `resolved` with the fixing commit's full `sha`, or `withdrawn`) and `reason`.

**Clean verdict.** The first line names the exact head you checked: `Code review: approve @ <full head sha>`, then the lines `SKILL.md`'s Verdict section requires. Every `acs` entry is a `pass` at that head, `findings` is `[]`, and the generated job, run and review lines close the draft with `outcome` and `verdict` `pass`, `must` and `nice` 0, and no `categories`.

**Normal-lane posting check.** Save the whole draft, footer included, to `verdict.md` and run:

```sh
node .agents/skills/pr-review/scripts/check-review.mjs --sha <full head sha> --pr <n> < verdict.md
```

Always add `--diff <file>`, from `git diff origin/main...<head> > <file>`: a test file that loses assertions then needs its `Authorized by:` line or a `weakened-test` must fix. From round 2 also add `--prior <comments.json> --owner <owner login>`, from `gh api 'repos/<owner>/<repo>/issues/<n>/comments?per_page=100'`: the draft must rule on every open earlier finding. Fix every error and run it again. Post the draft only after the check exits 0.

## Findings path

**Normal-lane findings block.** Each `findings` entry has these keys and no others:
- `number`: a positive integer, strictly increasing.
- `kind`: `must fix`, `nice to have` or `mandatory stop`.
- `location` (the file and line, or the missing AC ID), `expected`, `actual` and `evidence` (for a mandatory stop, it names the stop): visible, printable text with no control or format characters.
- `category`: on a `must fix` only, one of the five codes in `SKILL.md`'s normal-lane merge rule. `issue`: on a `nice to have` only, a positive integer, linked in the prose.
- `id`: `<first 7 characters of the head that first raised it>-<number>`, kept in every later round.

The footer's `must` counts every `must fix` and `mandatory stop`; `nice` counts the rest. The `acs` and `rulings` blocks above still go before `findings`. An `acs` entry with `result` `fail` or `unknown` adds a `note` saying why, and an `upheld` ruling lists its finding again with the same id.

````md
Code review: request changes @ cccccccccccccccccccccccccccccccccccccccc
Needs the person: no, normal lane.
Weakening review: pass @ cccccccccccccccccccccccccccccccccccccccc

1. **must fix** `src/api.mjs:42`: GET /health returns 500. Restore the 200.
2. **nice to have** `README.md:18`: document the health response (#123).

```acs
[
  {"id": "AC-39-1", "type": "auto", "result": "pass", "head": "cccccccccccccccccccccccccccccccccccccccc", "ran": true, "rejects_wrong": true, "positive_control": true, "independent_expected": true}
]
```

```findings
[
  {"number": 1, "kind": "must fix", "category": "regression", "id": "ccccccc-1", "location": "src/api.mjs:42", "expected": "GET /health returns 200.", "actual": "GET /health returns 500.", "evidence": "200 on main at aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa, 500 on the head."},
  {"number": 2, "kind": "nice to have", "location": "README.md:18", "expected": "The health response is documented.", "actual": "The status is absent.", "evidence": "The Health section gives the URL only.", "issue": 123}
]
```

<!-- onrails-insights {"v":1,"kind":"job","at":"2026-11-27T14:32:00.000Z","issue":null,"pr":40,"sha":"cccccccccccccccccccccccccccccccccccccccc","job":"review-code","tool":"codex","model":"unknown","effort":"unknown","outcome":"fail","send_back":"review-must","model_from":"session metadata unavailable","started":"2026-11-27T14:30:00Z"} -->
Run: review-code · unknown · unknown · 2 min · #40 @ ccccccc · unknown: session metadata unavailable
<!-- onrails-insights {"v":1,"kind":"review","at":"2026-11-27T14:32:00.000Z","issue":null,"pr":40,"sha":"cccccccccccccccccccccccccccccccccccccccc","job":null,"tool":"codex","model":"unknown","effort":"unknown","round":1,"verdict":"changes","must":1,"nice":1,"categories":["bugs","tests"],"model_from":"session metadata unavailable"} -->
````
