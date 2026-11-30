# State

Updated 2026-11-30. Main head 161d70b (read `git log origin/main` for the live head).

- **Automation:** Full (`docs/stack.md`). No GitHub Actions in the merge loop: checks run from the session (decision 27). The repo keeps `check-skills.yml`, `evals.yml` and `release.yml`; releases run only on the owner's go.
- **No freeze.** 0.9 means zero open issues. From 0.9 to 1.0 the owner tests and fixes. Small 0.7.x releases go out once or twice a day, on the owner's go only. 0.7.3 is published; 0.7.4 is next.
- **Who runs the loop:** a project-manager session on the owner's PC (Opus 5.5, high effort) under a CTO thread. Builders and reviewers are Codex (GPT-6.2 Sol) and Claude Sonnet 5.5 agents. The reviewer is never the builder. Checks run on a build box under one gate lock. Main is protected by a ruleset: every change goes through a pull request.

## Merged in this run (PR, issue, merge sha)
- #944 (#878, 62d3670), #963 (#953, 525ab89), #943 (#927, 2d19e5d), #946 (#851, baf685d), #928 (#925, 6ee4697), #964 (#960, b3552b2), #945 (#923, 548c193), #957 (#956, 161d70b).
- Release #962: 0.7.3 (6810513).

## Parked
- #875: PR #959 closed after three review rounds. Rebuild with real pnpm trees after the security set.

## In flight
- #965 (#926 timing tests; the owner approved changing AC-893-1, AC-882-4 and AC-847-1). #966 (#936). #967 (#949 figure labels; waits for the owner's look).
- Builds: #932 (PR #970), #954 (PR #968), #955 (PR #969).

## Next
- The security set #934-#942 (#933 is the owner's own setup step), #931, #930, the issues split from merged PRs (#958, #961, #947), then by priority.

## Waiting on you
1. Look at the figures in #967.
2. #933.
