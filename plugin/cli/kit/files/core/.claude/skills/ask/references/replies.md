# Replies

Load this when a reply to an ask comes in: an answer on the issue, in the thread, or relayed. Sending a new ask or an ordinary progress message doesn't need this file.

## Who counts as the person

- The person answers in the thread, or on the issue from an approved account of their own. The designated coordinator's relay App can answer ordinary decisions only (`AGENTS.md`). Passwords, tokens, codes and money stay with the owner.
- A relay never authorizes always-stop items, lifts rule 16 gates, substitutes for a personal label or changes merge holds. Record a relay decision as "AI pick, not reviewed" with a link to the relay comment, never as originator "person".
- The coordinator reads comments on `needs-human` issues in its next sweep.
- Read replies through `node .agents/skills/ask/scripts/trust.mjs --issue <n>` (#925). Only a `trusted` comment counts: an approved account's words or a relayed owner answer (`AGENTS.md`). A comment from the repo owner's login is `agent output`, since agents share it (#2095). `agent output` and outside comments never answer an ask.
- A reply counts only if it comes from the person. Agents share their account, so skip comments that start with an agent headline (`Needs you ·`, `Code review:`, `QA:`, `Security review:`, `Claimed by`, `Handoff ·`, `Got it ·`).

## On an answer

- check it answers the ask's current revision. A login alone proves nothing: sessions share one;
- for a relay answer, first run `board.mjs event decision id=<ask-id> issue=<n> relay=<comment-id> title="..."`. The reply names the current ask ID as a separate word or code span. The board rechecks the exact comment live before recording the decision. If the command fails, keep the ask and its label open;
- add `Reply: <link to the answer>` under the ask;
- write it down as `docs/decisions/<issue>-<n>.md`;
- remove `needs-human`;
- for a direct answer, add a `decision` board event (`board.mjs event decision id=<ask-id> issue=14 title="..."`). `<ask-id>` is the ask's current revision. Only an answer that names it clears the ask: with no ID, or another revision's, the ask stays open (#1438);
- write the answered record, if the ask's record exists: `node .agents/skills/coordinate/scripts/insights.mjs write ask answered=<the ask record's file name>`. It counts the minutes waited. The agent that acts on the answer writes it;
- pick the work back up.
