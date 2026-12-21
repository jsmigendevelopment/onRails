Intermittent failures across revisions (successes out of repeats, per scenario)
Source: eval results only (not the 24-hour production samples in docs/lean-core.md)
Before: before.json (kit 0.0.0-synthetic-before)
After: after.json (kit 0.0.0-synthetic-after)

1 scenario(s) compared · 1 less consistent (1 concealed by a passing verdict) · 0 more consistent

Less consistent:
  synthetic-build-picks-issue: consistency lost (CONCEALED: the harness verdict still passes)
    before 3/3 clean; harness: verdict pass, passAtK yes, passAllK yes, passes 3/3
    after  2/3 clean, failed repeat 2; harness: verdict pass, passAtK yes, passAllK no, passes 2/3
