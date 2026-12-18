# Who decides

One table for every decision the loop meets (#2390). The PM (the coordinator or the project's PM thread) reads it whenever a choice comes up, and `scripts/who-decides.mjs` reads the same rows, so the decision checks in `pr-rules.mjs` judge each added decision by them. Edit a row here and both follow.

A decision file names its kind on a `- **Kind:** <kind>` line after **Originator**. A row in a decisions table puts ` · Kind: <kind>` in its last cell, right after the Originator text.

| Kind | Who decides | Covers | On Full, with no answer yet |
|---|---|---|---|
| `dependency-graph` | script | which issue waits on which | the script's output stands |
| `coverage` | script | what the tests cover | the script's output stands |
| `gate-result` | script | whether the checks passed | the script's output stands |
| `pipeline` | PM | labels, queues, fix rounds, conflicts, stalls, status | the PM decides it |
| `architecture` | CTO | modules, boundaries, contracts, data shape | the CTO's reversible default goes ahead |
| `scope` | CTO | what an issue or slice includes, inside the owner's promise | the CTO's reversible default goes ahead |
| `design` | CTO | screens, flows, an API's shape | the CTO's reversible default goes ahead |
| `security` | CTO | threats, controls, what a check refuses | the CTO's reversible default goes ahead |
| `technology` | CTO | a library, service, tool or model | the CTO's reversible default goes ahead |
| `scope-promise` | owner | what the product promises its users | stop for the owner |
| `customer-date` | owner | a date promised to someone outside | stop for the owner |
| `go-live` | owner | a production deploy or making the app public | stop for the owner |
| `data-restore` | owner | restoring, migrating or rewriting real data | stop for the owner |
| `residual-risk` | owner | accepting a risk nobody fixes | stop for the owner |
| `publication` | owner | a release, a post or anything made public | stop for the owner |
| `money` | owner | spending, a paid plan or a price | stop for the owner |
| `credentials` | owner | a key, a token or an account grant | stop for the owner |
| `delete` | owner | deleting a repo, data or an account | stop for the owner |

## How the PM uses it

1. **Name the kind** of the choice in front of you. Two kinds fit? Take the row further down the table.
2. **Script or PM:** run the script, or decide it yourself. These are the only decisions a PM signs alone.
3. **CTO:** check `docs/decisions/` and the research library first. Covered? Apply the entry and cite it (`decision <id>`, or the library entry). Not covered? Don't decide: file a CTO question with `scripts/cto-question.mjs draft` and keep the rest of the pipeline moving. The CTO signs the decision: `pr-rules.mjs` fails one signed by a PM or a builder.
4. **Owner:** never decided by an agent, on any level. Ask the owner the smallest question that decides it (`ask`); on Full it is one 🛑 that pings once.
5. **On Full,** a CTO kind with no answer yet goes ahead on the CTO's reversible default, recorded as "AI pick, not reviewed", with an ℹ️ FYI. An owner kind still stops. A conflict on an owner kind goes to the owner as the smallest question that decides it.

**Builder questions take the same route:** the builder asks the PM that dispatched it, the PM runs steps 1 to 4, and a CTO kind becomes a CTO question. A builder never decides and never signs.
