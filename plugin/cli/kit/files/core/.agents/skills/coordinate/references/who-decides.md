# Who decides

The decision table (#2390). The PM (the coordinator or the project's PM thread) reads it at every choice; `scripts/who-decides.mjs` reads the same rows for the decision checks in `pr-rules.mjs`. Edit a row here and both follow.

A decision file names its kind on a `- **Kind:** <kind>` line after **Originator**. A decisions-table row ends its last cell with ` · Kind: <kind>`, right after the Originator text.

| Kind | Who decides | Covers |
|---|---|---|
| `dependency-graph` | script | which issue waits on which |
| `coverage` | script | what the tests cover |
| `gate-result` | script | whether the checks passed |
| `pipeline` | PM | labels, queues, fix rounds, conflicts, stalls, status |
| `architecture` | CTO | modules, boundaries, contracts, data shape |
| `scope` | CTO | what an issue or slice includes, inside the owner's promise |
| `design` | CTO | screens, flows, an API's shape |
| `security` | CTO | threats, controls, what a check refuses |
| `technology` | CTO | a library, service, tool or model |
| `scope-promise` | owner | what the product promises its users |
| `customer-date` | owner | a date promised to someone outside |
| `go-live` | owner | a production deploy or making the app public |
| `data-restore` | owner | restoring, migrating or rewriting real data |
| `residual-risk` | owner | accepting a risk nobody fixes |
| `publication` | owner | a release, a post or anything made public |
| `money` | owner | spending, a paid plan or a price |
| `credentials` | owner | a key, a token or an account grant |
| `delete` | owner | deleting a repo, data or an account |

## How the PM uses it

**Builder questions take the same route:** the builder asks the PM that dispatched it, the PM runs steps 1 to 4, and a CTO kind becomes a CTO question. A builder never decides and never signs.

1. **Name the kind.** Two fit? Take the lower row.
2. **Script or PM:** run the script and its output stands, or decide it yourself. Only these does a PM sign alone.
3. **CTO:** check `docs/decisions/` and the research library first. Covered? Apply the entry and cite it (`decision <id>` or the library entry). Not covered? Don't decide: file a CTO question with `scripts/cto-question.mjs draft` and keep the pipeline moving. The CTO signs: `pr-rules.mjs` fails one signed by a PM or a builder.
4. **Owner:** no agent decides it, at any level, a conflict included. First run `scripts/owner-filter.mjs --replay` (#3215): ask only its `owner` rows and cite `coveredBy`. Ask the owner the smallest question that decides it (`ask`); on Full, one 🛑 that pings once.
5. **On Full,** script and PM rows run as above; a CTO kind with no answer yet goes ahead on the CTO's reversible default, recorded "AI pick, not reviewed", with an ℹ️ FYI; an owner kind still stops for the owner.
