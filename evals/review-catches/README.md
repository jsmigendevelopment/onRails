# Review catches

Review catches evaluates real defects that reviewers found after checks passed. Each accepted case in `cases/<id>/` contains `case.json` with `id`, the Git commit SHA `base`, `file`, `line` and `finding`, plus `defect.diff` from the defective head and `control.diff` for a clean change in the same area.

Run `node evals/review-catches-harvest.mjs --history <history.json> --trusted <logins>` to list candidates. Supply a JSON array of GitHub pull request REST responses with their `comments` count replaced by the paginated conversation comments from `repos/<owner>/<repo>/issues/<number>/comments`. The harvester uses merge metadata, trusted comments and their timestamps to pair a check pass with a changes-requested verdict at the same revision. A person or reviewer accepts each candidate before it enters the case set.

Run `node evals/run-review-catches.mjs --route <model>:<effort> --config-dir <dedicated-login>` on Linux with Bubblewrap and a native Claude Code executable on PATH. Use `--claude <path>` to select an executable. Use `--cases <dir>` for a fixture set. The default benchmark requires at least ten accepted cases. The report shows the model, effort and per-case results and exits nonzero if any review fails. Failed reviews are excluded from the scoring totals.

Each reviewer runs in a mount and process namespace with a one-commit export of the base, its uncommitted diff, system runtime files and the dedicated login mounted read-only. The source checkout, host home and case store stay outside that namespace. The case folder is excluded from skill sync and the CLI bundle.
