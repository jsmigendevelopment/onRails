# Coverage · 2026-12-01

These cells distinguish evidence about the comparison from a measured return on the proposed policy. A gap means the relevant cost or quality comparison was unavailable.

| Option | Design-origin repair effort by phase | Effect on agent output | Local review work | All-in cost at comparable defect detection in this group |
|---|---|---|---|---|
| A. Builder plan and independent code review | c07–c09, c17 | c24 (final-only arm), c12 (worked-input check disabled) | c04, c05, c15 | gap |
| B. Add a cheap review on repeat or hard-to-reproduce issues | c07–c10 (indirect) | c12, c13, c21 (indirect), gap for this subgroup | c04, c05, c18 (eligibility and attribution only) | gap |
| C. Add the review on every issue | c03, c23, c07–c10 | c24 (closest comparator), c12, c13, c21, c19 (different interventions) | c04–c06 | gap |

**Search boundary.** The source register contains the exact eight human-study queries h1–h8 and nine agent-study queries a1–a9. Each query string counts once, including when submitted in a batch to web search. Search URLs are replay links. Opening papers, following references and finding passages within them do not increase the count. This was a targeted search through 2026-12-01.

**Inclusion.** For human studies, record the phase of origin, phase of discovery, unit of effort and selection of defects. For agent comparisons, record who reviewed what, when the check ran, what happened after coding and which costs the authors measured. The missing comparison in c16 requires an existing builder plan in both arms, a cheap independent pre-code critique in one arm, equivalent independent code review and an all-in cost and defect outcome per assigned repository issue.

**Source trail.** Relevant methods, tables and limitations were read in the full papers. The register marks targeted reads as `skimmed`. For JPL, d01/d15 give the paper and the exact scan page. The web reader failed on the official plain-text endpoint d14. Direct retrieval of the same text succeeded (d16, c20). Search the download for “originated during the lifecycle phase” to reach the passage even in a viewer that cannot search the scan. For CodeSim use d09, which corrects the preliminary author attribution in d03. The relevant SEI proceedings page d10 led back to the original design-defect study d11. The LPW paper d04 also verifies plans, but its main ablation removes a larger solution-generation phase. The field report d08 describes plan and code rounds without a no-plan-review comparison. Neither supplies the missing cost comparison.

**Existing measurements.** The local counts come directly from the parent’s checked census at `3ca89785`. The PR 437 review, fix and job records are a trace of what its fields mean. This dossier reports no new benchmark or timing run.
