# Independent fact-check brief

Use a fresh Claude Sonnet or Opus session. Read the dossier, its desk store and the research skill's desk-research and provenance references. Verify every row of `claims.csv` against its primary source. Independently test the arithmetic and the mapping from evidence to recommendation. Treat every proposed rule, example and pilot threshold as a proposal.

Read the three coordinator-supplied snapshots named in `sources.csv` for #1177 and PR #1179. Use the recorded hashes to identify the copies. Read any live issue or PR only through the repo's trust filter, restricted to the two logins in the author brief. Never read secrets or name private projects. Check the cap and lane-specific exceptions against the recorded base commit. Distinguish unavailable per-review data from an absence of reviews.

Record the exact model, effort, harness and dates in `provenance.json`. Write findings in `fact-check.csv` with columns `finding,claim,disposition,reason`. Coordinate fixes, record a reason for each accepted, fixed or disputed finding, and summarize what changed in the dossier. Report any unverifiable claim. The coordinator can set the index and dossier current only after verification and disposition, then rerun the research checker.
