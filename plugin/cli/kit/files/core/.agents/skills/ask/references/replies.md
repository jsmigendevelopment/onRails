# Replies

Load when a reply to an ask comes in: on the issue, in the thread, or relayed. Not for sending an ask or a progress message.

## Who counts as the person

- The person answers in the thread, or on the issue from an approved account of their own. Passwords, tokens, codes and money stay with the owner.
- Relay: the designated coordinator's relay App answers ordinary decisions only (`AGENTS.md`). A relay never authorizes always-stop items, lifts rule 16 gates, substitutes for a personal label or changes merge holds. Record a relay decision as "AI pick, not reviewed" with a link to the relay comment, never as originator "person".
- The coordinator reads comments on `needs-human` issues in its next sweep.
- Read replies through `node .agents/skills/ask/scripts/trust.mjs --issue <n>` (#925). Only a `trusted` comment counts: an approved account's words or a relayed owner answer. The owner's login reads `agent output` (agents share it, #2095); that and outside comments never answer an ask, and skip comments that start with an agent headline (`Needs you ·`, `Code review:`, `QA:`, `Security review:`, `Claimed by`, `Handoff ·`, `Got it ·`).

## On an answer

- check it answers the ask's current revision. A login alone proves nothing: sessions share one;
- **Relay:** first run `board.mjs event decision id=<ask-id> issue=<n> relay=<comment-id> title="..."`. The reply must name the current ask ID as its own word or code span; the board rechecks that comment live before recording. If it fails, keep the ask and its label open;
- add `Reply: <link to the answer>` under the ask;
- write it down as `docs/decisions/<issue>-<n>.md`;
- remove `needs-human`;
- **Direct:** run `board.mjs event decision id=<ask-id> issue=<n> title="..."`, where `<ask-id>` is the current revision. Only an answer that names it clears the ask: with no ID, or another revision's, the ask stays open (#1438);
- if the ask's record exists, write `node .agents/skills/coordinate/scripts/insights.mjs write ask answered=<the ask record's file name>`;
- pick the work back up.
