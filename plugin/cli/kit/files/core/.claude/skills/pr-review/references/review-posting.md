# Normal-lane verdict: findings format and posting check

Load this when you prepare a normal-lane verdict, after the checks in `SKILL.md` are done. The merge rule, the five must-fix categories and the mandatory stops stay in `SKILL.md`'s Verdict section.

**Normal-lane findings block.** Reviews are plain Markdown with no raw HTML: no HTML comments and no tags such as `<details>`. The one exception is each generated `<!-- onrails-insights ... -->` line, pasted as printed on its own line. Start every code fence at column 0, outside lists and quotes. Add exactly one top-level fenced block with the info string `findings`, holding a JSON array. Use `[]` for an approval with no findings.
- `number`: a positive integer, strictly increasing.
- `kind`: `must fix`, `nice to have` or `mandatory stop`.
- `location`, `expected`, `actual` and `evidence`: visible, printable text with no control or format characters. `location` names the file and line, or the missing AC ID. For a mandatory stop, `evidence` names the stop.
- `category`: on a `must fix` only, one of the five codes in `SKILL.md`'s normal-lane merge rule. `issue`: on a `nice to have` only, a positive integer, linked in the prose.
- `id`: `<first 7 characters of the head that first raised it>-<number>`. A finding keeps its id in every later round.
- No other keys. The review footer's `must` counts every `must fix` and `mandatory stop`, and `nice` counts the rest.

Two more fenced JSON arrays go before it (#2419):
- **`acs`**, one entry per acceptance check: `id`, `type` (`auto` or `agent`), `result` (`pass`, `fail` or `unknown`), `head` (the full head sha), a `note` saying why on a `fail` or `unknown`, and for an `auto` AC the booleans `ran`, `rejects_wrong`, `positive_control` and `independent_expected`. Use `[]` only for a `no-issue` pull request.
- **`rulings`**, from your second round on, before any new finding: one entry per open must fix from earlier rounds, `id`, `ruling` (`upheld`, `resolved` with the fixing commit's full `sha`, or `withdrawn`) and `reason`. An upheld finding is listed again with the same `id`.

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

**Normal-lane posting check.** Before you post on a pull request, save the whole draft, footer included, to `verdict.md`. Then run:

```sh
node .agents/skills/pr-review/scripts/check-review.mjs --sha <full head sha> --pr <n> < verdict.md
```

Always add `--diff <file>`, from `git diff origin/main...<head> > <file>`: a test file that loses assertions then needs its `Authorized by:` line or a `weakened-test` must fix. From round 2, also add `--prior <comments.json> --owner <owner login>`, from `gh api 'repos/<owner>/<repo>/issues/<n>/comments?per_page=100'`: the draft must rule on every open earlier finding.

Fix every error and run it again. Post the draft only after the check exits 0.
