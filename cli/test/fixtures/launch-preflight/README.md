# Launch preflight replay (#2367)

`au2-v1.json` holds 52 stops: worker launches in the December 17 AU2 window that stopped without a pull request for
a cause a check before launch could see. `controls-v1.json` holds 56 eligible controls: launches that must go ahead.
`../../launch-preflight.test.mjs` replays both through `.agents/skills/coordinate/scripts/launch-preflight.mjs`.

Both files are sanitized reconstructions: synthetic projects, items, revisions, branches and runners, plus typed
facts. They hold no original names, numbers, timestamps, URLs, commit hashes, identities, paths, prompts or
transcripts. The private records they were rebuilt from stay out of this repo. The mapping follows the CTO report for
#2397 (§§3–4).

## Rows

- A stop is `{ id, category, expect, request }`. A control is `{ id, repairs, request }`: `repairs` names the stop it
  fixes, or `null` for C53–C56.
- The `request` is all the classifier sees. The ID, category and expected reason stay outside it, and the script
  refuses a request with any field it doesn't know.
- Two attempts at one work item share its item number. The second has generation 2: S01–02, S04–05, S06–07, S18–19,
  S26–27, S29–30 and S46–47.

## The 52 stops

| IDs | Category | Cause, as the request shows it | Expected reason |
|---|---|---|---|
| S01–20 | `threat-list` | Risky issue with no complete threat list | `threat-list-missing` |
| S21–30 | `dependency` | A prerequisite that blocks the start is still open or held | `prerequisite-open` |
| S31–39 | `runner` | The runner lacks a capability the job needs | `capability-missing` |
| S40–43 | `availability` | A linked open pull request, closed, held, deferred | `item-unavailable` |
| S44–47 | `ownership` | S44 an invalid claimed branch; S45–47 a commit with no linked account | `branch-invalid`, `identity-unlinked` |
| S48–50 | `finding` | No trusted actionable finding for the current head (S50 has one for an earlier head) | `finding-missing` |
| S51–52 | `api-limit` | GitHub GraphQL verification was unavailable | `verification-unavailable` |

S31 and S44–50 are fix jobs. Every other stop is an issue job.

Some causes were not visible before launch, so their requests carry the fact as unknown and they stay misses:

- **Threat lists.** S01–03, S06 and S11–15 have explicit risky-lane evidence (S06 and S14 an incomplete list, S15 a
  list on another issue). S04–05 and S07 come from a project configured as always risky (`riskyByDefault`). S08–10
  and S16–20 leave the risk `unknown`.
- **Dependencies.** S24 and S26–30 have a legacy `Depends on` line, and their project reads it as a start blocker
  (`legacyDependsOn: "blocks-start"`). S28–30 are held. S21–23 and S25 leave the effect `unknown`.
- **Runner.** S31, S36 and S39 need writable skill files, S32–33 another operating system, S35 two operating systems,
  S38 a second writable checkout. S34 and S37 depended on a live service and declare no need.
- **API limits.** S51–52 had no evidence the limit was visible before launch, so their requests look like a clean
  launch. A model subscription limit is never a launch blocker (decision 1098-1).

## The 56 controls

- **C01–52** repair their stop: the threat list complete (an unknown risk resolved to normal), the prerequisite done,
  the capability on the runner, the item eligible again, a valid branch and linked commits, a current-head finding.
  C34, C37 and C51–52 equal their stops.
- **C53** a normal-lane issue with no threat list. **C54** an open dependency that blocks only the merge. **C55** an
  unrelated open pull request. **C56** a current-head finding beside a stale one.
- 47 are issue jobs and 9 are fix jobs.

## Scoring

1. Every stop counts once, the repeats included, each from an empty reservation store.
2. A catch is a refusal whose only reason is the expected one. An unknown input, another reason or no refusal is a
   miss. All 52 stay in the denominator.
3. Every control that doesn't launch is a false block. A timeout or an indeterminate answer fails the test.
4. Deduplication and invalidation are tested on their own and never join either count.

The replay must show at least 26 of 52 caught and 0 of 56 controls blocked. It currently catches 36.

Run it from `cli/`:

```sh
node --require ./test/safe-path-preload.mjs --test test/launch-preflight.test.mjs
```

## Changing the fixtures

The test refuses a missing, extra or reordered row, a changed category total, an unknown field and anything that
looks private. A real change to the cases is a new version: new files (`au2-v2.json`) and a pull request that says
why.
