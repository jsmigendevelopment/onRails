# Hypotheses before looking for evidence · 2026-12-01

- H1. A builder who traces callers and pairs plausible failures with observable checks before editing will catch more in-scope failures early. Count late confirmed defects and total work to disprove this.
- H2. An independent plan reviewer will pay for the extra handoff mainly where a change crosses a meaningful boundary. Compare matched issues for time spent and serious misses.
- H3. Checking the patch against a test or another observable result will outperform unaided self-critique. Comparable results for critique alone would weaken this expectation.
- H4. Giving reviewers an explicit scope and evidence threshold will reduce repeat rounds without increasing escaped defects. A rise in escapes or a shift from PR churn to repeated split issues would count against it.

## Second-pass questions

- H5. Some requests to fix a PR consume a round even though the same failure is present on main or the necessary runner is unavailable. Compare failure signatures and keep inconclusive cases visible.
- H6. If a plan review earns its cost, comparable planned builds that also receive that review should spend less total effort at equal or better defect detection. Counting comments cannot settle this.
- H7. A reviewer can catch every planted defect in a small set and still create substantial triage work. Include clean patches and adjudicate every finding.
