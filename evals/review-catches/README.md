# Review catches: a held-out set

Real defects that a reviewer caught after the checks passed. Each case in `cases/<id>/` holds `case.json` (`id`, `base` SHA, `file`, `line`, `finding`), `defect.diff` (the defective head's change) and `control.diff` (a clean change from the same area).

- `node evals/review-catches-harvest.mjs --history <history.json> --trusted <logins>` lists candidates. A person or reviewer accepts each one before it is added.
- `node evals/run-review-catches.mjs --route <model>:<effort>` reviews every case in a throwaway clone and prints caught, missed and false-alarm per case.

Held out: this folder is not in `.agents/skills`, the CLI bundle or the plugin, so no builder or reviewer sees a case. Keep it that way.
