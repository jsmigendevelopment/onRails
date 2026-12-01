# Voice files

A voice file is TOML. The kit ships one, `voices/neutral.toml`: rules only, no one's samples. A voice made for a real speaker adds samples and pairs from that speaker.

## Fields

| Table | Keys | Use |
|---|---|---|
| `[voice]` | `id`, `default_audience`, `language`, `rules` | Who this voice is, which audience to use when the brief names none, and the rules that hold for every reader. |
| `[audiences.<key>]` | `reader`, `job`, `tone`, `rules` | One table per channel and reader, such as `release-notes` or `client-site`. `reader`: who they are and which words they know. `job`: what they do after reading. `tone`: how it should feel to them. `rules`: extra rules for this reader only. |
| `[[audiences.<key>.samples]]` | `text`, `source`, `status`, `use_for` | A short passage the speaker wrote or approved for this reader. `status` says whether they wrote it, approved it or haven't reviewed it yet. `use_for` says what it shows: rhythm, humour, how much context. |
| `[[audiences.<key>.pairs]]` | `avoid`, `prefer`, `why`, `source`, `status` | The same fact written two ways: the line the speaker changed and the line they kept, with their reason. Mark a made-up pair as made up. |
| `[checks]` | `grade_max`, `sentence_words`, `banned_phrases`, `[checks.levels]` | Limits the project's writing checks apply: the highest reading grade, a sentence length to warn at, and house phrases to cut. `[checks.levels]` sets a rule to `block`, `warn` or `off`. An audience can set the same keys in its own `checks` table. |

## Rules, samples or pairs

- **A rule** is for what must hold every time: a source beside a number, the answer first.
- **A sample** shows what a rule can't say: rhythm, humour, how much context a reader wants. A few short passages the speaker chose, on different topics, beat a long list of rules.
- **A pair** shows one change the speaker cares about, with the facts held fixed.
- One edit can be about its topic, not the voice. Ask the speaker whether it should carry to the next piece before it becomes a rule.
- **Voice stays, tone moves.** Keep `[voice]` the same for every reader. Change `tone` and `rules` per audience.
- An unanswered guess about taste stays a guess: say so in the brief.

## Review a change

A change to a voice file changes every later draft, so test it before it lands.

1. Hold one of the speaker's passages out of the prompt.
2. From the same facts, draft once with the old voice file and once with the new one.
3. Hide which draft came from which file, and mix up the order.
4. Ask the speaker which sounds more like them, which facts moved, and which line decided it. They may reject both.
5. Save their answer, its reason and its scope with the change.

A lasting change lands only when the speaker, or the project's agreed reviewer, accepts it. A client's preference stays in that client's project.
