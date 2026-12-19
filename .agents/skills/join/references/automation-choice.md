# Step 0: the automation level, for a repo that already has code

Load at `join` step 0. It is the first question of `/join`: ask it before the voice question and before step 1 reads anything. This is the short form of `automation`'s "The four levels" and "The switches".

Show this table, and say in one line how it differs from the risk dial: *the automation level is how much agents do without you; the risk dial is how careful each merge is.*

| Level | Agents do | You do |
|---|---|---|
| **Recommended** (default) | Run the loop. Build, review and merge small and normal changes. Deploy to test. | Approve risky changes and schema changes. Answer batched questions. Try the app. |
| **Full automation** | Everything, risky changes too, plus overnight. Never the always-stop list. | Answer blockers only. |
| **Hands-on** | Plan, write issues, build one issue when you ask. | Open and merge every pull request. |
| **Custom** | You set each switch. | |

- The profile's `[defaults] automation` is the suggested pick. For a repo other people already ship from, recommend Hands-on or Recommended, never Full.
- Custom? Ask the switches as `automation` step 3 says.
- Full chosen? Follow step 0's "Full chosen? Put it on main first" bullet in `SKILL.md` before any other pull request.

Write the answer into `docs/stack.md` in step 7.
