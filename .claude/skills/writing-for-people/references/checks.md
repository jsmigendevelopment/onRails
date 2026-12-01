# Writing checks

`scripts/check-prose.mjs` checks the text a reader sees. Run it from the project root:

```sh
node .agents/skills/writing-for-people/scripts/check-prose.mjs [--json] [--project <dir>] <file or folder>...
```

It reads Markdown, MDX and SVG files. A folder means every `.md`, `.mdx`, `.markdown` and `.svg` file in it. Each finding prints as `<file>:<line> <rule>: <found> -> <fix>`, for example `post.md:1 term: "ticket" -> "issue"`. A level other than `block` is named before the finding. With `--json` the findings print as an array of `{ file, line, rule, level, found, fix }`. A control, bidirectional or hidden character in any echoed text shows as `<U+XXXX>`.

Exit 1 when any finding blocks, 2 on a usage or settings error, else 0. Warnings leave it at 0.

## Rules

| Rule | Neutral level | What counts |
|---|---|---|
| `no-invisible` | block | Every hidden character in the raw file, code included: zero-width characters, joiners, bidirectional controls, soft hyphens, tag characters. The finding gives the line and the code point, never the text around it. |
| `term` | block | A word from an `avoid` list in `docs/terms.toml`, with the word to use. |
| `long-sentence` | warn | A sentence in a paragraph, list item or caption with more words than `sentence_words`. Keep it when a split would hide a condition. |
| `reading-grade` | warn | A paragraph of 20 words or more whose Flesch-Kincaid grade, unrounded, is above `grade_max`. |
| `no-dash` | off | An em or en dash. A hyphen never counts. |
| `no-banned-phrase` | off | A phrase from `banned_phrases`. |

Set a voice's levels under `[checks.levels]`, each rule ID to `block`, `warn` or `off`. A rule the voice leaves out keeps the neutral level. An unknown rule ID or level is a settings error.

## What it reads

- **Markdown and MDX:** front matter `title` and `description` (wrapped, quoted, folded `>` and literal `|` values too), headings, paragraphs, list items, table cells, image alt text and titles, `<figcaption>`, and `alt`, `title`, `caption` and `aria-label` attributes, quoted or not. An inline HTML element such as `<b>` or `<span>` joins the words around it; another tag breaks them. In MDX, a plain string in braces (`{"Save"}`) is text.
- **SVG:** `<text>`, `<title>`, `<desc>` and `aria-label`, CDATA text included. A `<tspan>` placed with `x`, `y` or `dy` starts a new line; any other inline tag joins the words around it with no space.
- **HTML** (a `.html` or `.htm` file named on the command line): paragraphs, list items, table cells, headings, captions, navigation, note text, and `alt`, `title`, `caption` and `aria-label` attributes, in notes too. CDATA text, as in inline SVG, is read. `script`, `style`, `template`, code and comments are left out.
- **Left out:** fenced and indented code, inline code, `<code>`, URLs, link destinations, reference definitions, MDX `import` and `export` lines and other `{expressions}`, HTML comments, text inside `<q>`, and a `>` blockquote whose last line, after at least one quoted line, names who said it: `<cite>`, or `--` and a space, an em or en dash, or `~`, then a name: a capital letter first, at most 8 words and no sentence punctuation. The attribution line itself is still read. A list item (`- `), an option (`--dry-run`) or a GitHub alert (`[!NOTE]`) never makes a quote attributed. Only `no-invisible` reads these, on the raw file.

It reads source files. It can't see words a component or a template adds, so view the rendered page too.

## Matching

Terms and banned phrases match whole words in any case. Straight and curly quotes count as the same, and any run of spaces matches one. A banned `delve` doesn't match `delved`, and `ticket` doesn't match `ticketId`.

## The term list

`docs/terms.toml` holds one `[[term]]` per word the project names its own way:

```toml
[[term]]
use = "issue"
avoid = ["ticket", "tickets"]
why = "GitHub calls them issues."
```

List every form to avoid, plural included. No `docs/terms.toml`? The `term` rule reports `incomplete: no term list` once, the other rules still run, and the exit code doesn't change. A malformed file is a settings error that names it.

## What a finding proves

A banned phrase, a dash or a grade is a house rule. It keeps copy consistent. It proves nothing about who wrote a line. The grade guesses syllables from spelling and the sentence split guesses at abbreviations, so both stay warnings unless a project chooses to block.

## The notes check

`scripts/check-notes.mjs` is the evidence pass for a piece with footnotes. Run it on the rendered page, or on the Markdown when nothing renders it:

```sh
node .agents/skills/writing-for-people/scripts/check-notes.mjs [--footnotes] [--sources <file>] [--json] <file.html or file.md>...
```

It reads `.html` and `.htm`, or `.md`, `.markdown` and `.mdx`, and never opens a URL. Findings print like `check-prose.mjs`'s, for example `post.html:5 source-in-prose: "Review lanes" in "Every change gets a review. Review lanes" -> move the source to a note and leave only the note marker in the sentence`. Exit 1 when any finding blocks, 2 on a usage error or a file it can't read, else 0.

| Rule | Level | What counts |
|---|---|---|
| `source-in-prose` | block | With `--footnotes` only: a source-only link in a paragraph, list item, table cell, heading or caption, or a source URL printed in alt text. A link is source-only when its destination is also in a note, sits in the `--sources` file (one URL per line, `#` starts a comment) or is marked `data-source`. Any other link is an action link and passes. |
| `broken-ref` | block | A reference with no note of that ID: `[^id]` in Markdown, or on a page a note link or a `[^id]` left as text. |
| `notes-unrecognised` | block | With `--footnotes` only, on a page: note-like markup in no known form, such as a superscript link to `#note-1`, a `role="doc-footnote"` element, or a back link outside any note. It fails so such notes never pass unchecked. Run on the Markdown instead. |
| `note-no-source` | block | A note with no link out of the page and no line that starts `Source:`. A back link doesn't count. |
| `note-two-sources` | block | One note ID defined twice with different sources. Two IDs that share one source pass. |
| `unused-note` | warn | A note no reference points at. |

- **Notes:** Markdown footnotes (`[^id]: ...`, with indented lines under it). On a page, the forms GitHub, pandoc, Hugo and Goldmark, and markdown-it print: an element with id `fn-<id>`, `user-content-fn-<id>`, `fn:<id>` or `fn<number>`, or with `role="doc-endnote"` or class `footnote-item`. It is a note only inside a footnotes container (`role="doc-endnotes"`, `data-footnotes` or class `footnotes`) or with a back link (to `#fnref...`, or marked `role="doc-backlink"`, `data-footnote-backref`, class `footnote-back` or `footnote-backref`). Otherwise it is prose, and its links are body links. Inside a container, every element with an id (a heading aside) is a note, whatever the id's form. A reference is a link to a note's ID: `role="doc-noteref"` (on the link or around it), `data-footnote-ref`, class `footnote-ref`, a `#fn...` link, or any in-page link to a note. A container with no note in it, or a marked or superscript link that finds no note, is `notes-unrecognised`. Markdown IDs match in any case.
- **Same source:** URLs match in any case, with or without the scheme, `www.`, a trailing slash, entities or needless `%`-escapes. A link to any `#part` of a note's source is that source; two notes with one ID but different `#part`s point at two sources.
- **Left out:** code, comments and, in HTML, `script`, `style`, `nav` and `template` (`check-prose.mjs` still reads `nav`). Links inside `<code>` in HTML still count, since a browser follows them.
- It can't tell whether a source proves its claim. The fresh read in step 6 checks that.
