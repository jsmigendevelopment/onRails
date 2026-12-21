# The switches, one by one

The worksheet for Custom, or for one switch changed on a named level. The entry file's switches table keeps every level's values. This file says what each switch does and which value to suggest.

Ask three switches at a time, each with the Recommended value as the suggestion. On Full, take the Recommended value for every switch the person didn't name, and list each in the FYI as "AI pick, not reviewed".

| Switch | Values | Suggest | What it does |
|---|---|---|---|
| Loop | on, off | on | The coordinator builds ready issues on its own. Off: the person starts each builder. |
| Merges, tiny lane | agents, person | agents | Who merges a tiny-lane pull request. |
| Merges, normal lane | agents, person | agents | Who merges a normal-lane pull request. |
| Merges, risky lane | agents, person | person | Who merges a risky-lane pull request. |
| Opens pull requests | agents, person | agents | Who opens the pull request once a build is done. |
| In flight at once | a number | 3 | How many issues may be claimed and not yet merged. See below. |
| Overnight loop | on, off | off | Keeps the loop going while the person is away. `/afk` offers it. |
| Ping level | decisions, blockers, critical | decisions | What gets a ping. See below. |

**In flight at once:** the entry file's rule decides what counts. A project that sets `[lanes] max_open_prs` in `docs/profile.toml` leaves parked pull requests out of the count at every level, and starts nothing at that many open pull requests, parked ones included (#2041). On Hands-on, 1 means one builder the person starts at a time. A low number gets each one to the test site sooner. Raise it only when builders sit idle and the checks keep up.

**Ping levels:** **decisions** pings blockers at once and batches decisions. **blockers** pings only blockers. **critical** pings only for production down or a live security hole. The `ask` skill has the details.

The risk dial still applies: below Full, when a switch and the dial disagree, the more careful one wins.
