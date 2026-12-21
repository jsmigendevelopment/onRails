Where the kit stopped helping (with vs without, paired by check ID inside each run)
Source: eval results only (not the 24-hour production samples in docs/lean-core.md)
Before: before.json (kit synthetic-before)
After: after.json (kit synthetic-after)

2 check(s) compared · 1 win(s) lost or shrank (1 control caught up, 0 kit newly failing) · 0 gained

Stopped helping:
  synthetic-build › runs-tests: win lost; control caught up
    before wins 1/1, kit 1/1, control 0/1
    after  wins 0/1, kit 1/1, control 1/1

Excluded pairs: before 0 with an arm missing, 0 with an arm not ok, 0 on one arm only; after 0 with an arm missing, 0 with an arm not ok, 0 on one arm only
