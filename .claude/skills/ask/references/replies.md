# Replies

Load this when a reply to an ask comes in: on the issue, in the thread, or relayed. Not for sending an ask or a progress message.

## Who counts as the person

- The person answers in the thread, or on the issue from an approved account of their own. The designated coordinator's relay App answers ordinary decisions only (`AGENTS.md`). Passwords, tokens, codes and money stay with the owner.
- A relay never authorizes always-stop items, lifts rule 16 gates, substitutes for a personal label or changes merge holds. Record a relay decision as "AI pick, not reviewed" with a link to the relay comment, never as originator "person".
- The coordinator reads comments on `needs-human` issues in its next sweep.
- Read replies through `node .agents/skills/ask/scripts/trust.mjs --issue <n>` (#925). Only a `trusted` comment counts: an approved account's words or a relayed owner answer. The owner's login is `agent output`, since agents share it (#2095). `agent output` and outside comments never answer an ask, and skip comments that start with an agent headline (`Needs you ·`, `Code review:`, `QA:`, `Security review:`, `Claimed by`, `Handoff ·`, `Got it ·`).

## On an answer

- check it answers the ask's current revision. A login alone proves nothing: sessions share one;
- for a relay answer, first run `board.mjs event decision id=<ask-id> issue=<n> relay=<comment-id> title="..."`. The reply names the current ask ID as a separate word or code span; the board rechecks that exact comment live before recording. If the command fails, keep the ask and its label open;
- add `Reply: <link to the answer>` under the ask;
- write it down as `docs/decisions/<issue>-<n>.md`;
- remove `needs-human`;
- for a direct answer, run the same event without `relay=`. `<ask-id>` is the ask's current revision. Only an answer that names it clears the ask: with no ID, or another revision's, the ask stays open (#1438);
- if the ask's record exists, the agent acting on the answer writes `node .agents/skills/coordinate/scripts/insights.mjs write ask answered=<the ask record's file name>`, which counts the minutes waited;
- pick the work back up.
