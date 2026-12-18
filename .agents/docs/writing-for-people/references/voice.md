# Voice files

A voice file is TOML. The kit ships one, `.agents/tools/writing/voices/neutral.toml`: rules only, no one's samples. A voice made for a real speaker adds samples and pairs from that speaker.

## Which voice a project uses

`onrails writing resolve-voice` decides, from `[writing] default_voice`. Run it, then open only the file it prints.

| Where | Value | Voice |
|---|---|---|
| `docs/profile.toml` | a voice name | `~/.onrails/voices/<name>.toml` |
| `docs/profile.toml` | `"neutral"`, or no value | the kit's `.agents/tools/writing/voices/neutral.toml` |
| `docs/profile.toml` | `"home"` | the home default below. Only the owner's own projects say this, never a client's. |
| `~/.onrails/profile.toml` | a voice name or `"neutral"` | used outside a project, or where a project says `"home"` |

- A voice name is lowercase letters, digits and `-`, up to 40 characters, starting with a letter or digit. Anything else, a voice file that is missing, or a profile it can't read gives `neutral` and one warning that names the setting.
- The project is the nearest folder with `docs/`, from the working directory up to the git top level (or the filesystem root outside git). Outside a project means none was found. A subfolder of a client project is still that project.
- Voice files live in `~/.onrails/voices/`, outside every repo. Nothing in a project points at a path.
- `profile copy` and `init` never copy `default_voice` into a project. Set it there by hand.

## Fields

| Table | Keys | Use |
|---|---|---|
| `[voice]` | `id`, `default_audience`, `language`, `rules` | Names the voice, picks the audience table to fall back on, and lists rules that apply whatever the reader. |
| `[audiences.<key>]` | `reader`, `job`, `tone`, `rules` | Make one per place-and-person combination, keyed like `changelog` or `support-email`. In `reader`, describe the person and the vocabulary they bring. In `job`, the task they finish after reading. In `tone`, the feel the text should have for them. In `rules`, anything that applies to them alone. |
| `[[audiences.<key>.samples]]` | `text`, `source`, `status`, `use_for` | Each entry quotes a brief excerpt picked by the speaker. `source` points to where it came from. `status` is `authored` (the speaker wrote it), `chosen` (the speaker picked it from someone else's text) or `unreviewed`. `use_for` notes the quality it demonstrates, like pacing or jokes. |
| `[[audiences.<key>.pairs]]` | `avoid`, `prefer`, `why`, `source`, `status` | Each entry puts one fact in two forms: `avoid` is the phrasing the speaker turned down, `prefer` the one they chose, `why` their reason. Invented the example rather than taking it from a real edit? Set `status` to say so. |
| `[checks]` | `grade_max`, `sentence_words`, `banned_phrases`, `[checks.levels]` | Numbers and lists for automated writing checks. `grade_max` caps the reading grade, `sentence_words` is the length that draws a warning, and `banned_phrases` holds house terms to remove. Under `[checks.levels]`, each rule ID gets `block`, `warn` or `off`; `onrails writing check-prose` reads them, and `checks.md` lists the rule IDs. For now the script reads only this voice-level `[checks]` table: a `checks` table inside an audience is not applied. |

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
