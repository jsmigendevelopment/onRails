# Voice files

A voice file is TOML. The kit ships one, `voices/neutral.toml`: rules only, no one's samples. A voice made for a real speaker adds samples and pairs from that speaker.

## Fields

| Table | Keys | Use |
|---|---|---|
| `[voice]` | `id`, `default_audience`, `language`, `rules` | Names the voice, picks the audience table to fall back on, and lists rules that apply whatever the reader. |
| `[audiences.<key>]` | `reader`, `job`, `tone`, `rules` | Make one per place-and-person combination, keyed like `changelog` or `support-email`. In `reader`, describe the person and the vocabulary they bring. In `job`, the task they finish after reading. In `tone`, the feel the text should have for them. In `rules`, anything that applies to them alone. |
| `[[audiences.<key>.samples]]` | `text`, `source`, `status`, `use_for` | Each entry quotes a brief excerpt picked by the speaker. `source` points to where it came from. `status` is `authored` (the speaker wrote it), `chosen` (the speaker picked it from someone else's text) or `unreviewed`. `use_for` notes the quality it demonstrates, like pacing or jokes. |
| `[[audiences.<key>.pairs]]` | `avoid`, `prefer`, `why`, `source`, `status` | Each entry puts one fact in two forms: `avoid` is the phrasing the speaker turned down, `prefer` the one they chose, `why` their reason. Invented the example rather than taking it from a real edit? Set `status` to say so. |
| `[checks]` | `grade_max`, `sentence_words`, `banned_phrases`, `[checks.levels]` | Numbers and lists for automated writing checks. `grade_max` caps the reading grade, `sentence_words` is the length that draws a warning, and `banned_phrases` holds house terms to remove. Under `[checks.levels]`, each rule ID gets `block`, `warn` or `off`. To vary any of these for one reader, put a `checks` table inside that audience. |

## Rules, samples or pairs

- **Rules** cover what never changes from piece to piece, like citing a number or leading with the answer.
- **Samples** carry what rules describe badly: pace, jokes, how much backstory a reader will sit through. Three or four short excerpts the speaker chose, each on a different subject, teach more than a page of rules.
- **Pairs** pin down one specific preference, with everything but the wording held constant.
- Before a single correction becomes a rule, check with the speaker that it was about style and should apply next time, not about that one topic.
- **Voice stays, tone moves.** Keep `[voice]` the same for every reader. Change `tone` and `rules` per audience.
- An unanswered guess about taste stays a guess: say so in the brief.

## Testing a voice change

A voice file feeds every future draft, so try a change on real text first.

1. Set aside a passage the speaker wrote, and keep it out of what the model sees.
2. Write two drafts from one set of facts: one under the current file, one under the proposed file.
3. Label them A and B at random, so nobody can tell which file made which.
4. Below Full, show both drafts to the speaker. Could either pass as theirs? Did either get a fact wrong? What single line made up their mind? "Neither" is a fine answer. On Full, compare the drafts yourself against the passage and the facts.
5. Store the outcome, the reason and what it covers next to the proposed change.

Below Full, after steps 4 and 5, make the change permanent only if the speaker or the project's named voice owner agrees. On Full, apply the change after the comparison. Record it as "AI pick, not reviewed". List it in the next batched FYI so the speaker can undo it. A preference learned on a client's work is kept in that client's project and nowhere else.
