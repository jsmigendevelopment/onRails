---
research:            # docs/research/<topic>.md: the dossier with the other leads weighed and the section order's reasons
opener: |
approved_by:         # person; on Full only, "AI pick, not reviewed"
approved_revision:   # the outline revision the approver saw, such as a commit or a dated draft name
---

# Outline: {{working title}}

Copy this file next to the draft. `check-outline.mjs ready` reads the block above: fill all four fields before any section is assigned. Put the opener's exact lines under `opener: |`, each indented two spaces. Below Full, leave the approval empty until the person gives it; on Full, write "AI pick, not reviewed".

## The promise

- **Reader:** {{who reads it, and what they know already}}
- **After reading, the reader can:** {{one action or decision}}
- **Why they'd pass it on:** {{the usable fact, result or file they get}}
- **Title:** {{the title, written with the opener}}
- **Other openers weighed:** {{two or three, with why each lost}}
- **Strongest evidence:** {{claim ID and its source}}
- **Biggest open question:** {{the limit the post must state}}

## Sections

One row per section, in reading order. Each section answers one question and owns its facts: a fact lives in one row only.

| ID | Question it answers | Words | Reader knows on entry | Next section owns | Claim IDs | Figure |
|---|---|---|---|---|---|---|
| {{s1}} | {{question}} | {{budget}} | {{entry}} | {{handoff}} | {{C1, C2}} | {{f1 or none}} |

## Figures

One row per figure. A figure whose key relationship has no support is returned as a gap, never drawn.

| ID | Section | Question it answers | Takeaway | Claim IDs |
|---|---|---|---|---|
| {{f1}} | {{s1}} | {{question}} | {{the true sentence a reader can say after}} | {{C1}} |

## Evidence list

One row per claim. When a fact changes, change it here once, then send back only the sections and figures that cite it.

| Claim ID | Allowed wording | Label | Source and passage | Version or date | Limit |
|---|---|---|---|---|---|
| {{C1}} | {{the words a writer may use}} | {{measured, documented or proposed}} | {{source and the exact passage}} | {{commit, release or date read}} | {{what it doesn't show}} |

## Call to action

{{the one next step for the reader, and where it leads}}
