# Writing checks

`onrails writing check-prose` checks the text a reader sees. Run it from the project root:

```sh
onrails writing check-prose [--json] [--project <dir>] <file or folder>...
```

It reads `.md`, `.mdx`, `.markdown` and `.svg` files, every one in a folder. A finding prints as `<file>:<line> <rule>: <found> -> <fix>`, e.g. `post.md:1 term: "ticket" -> "issue"`, with its level first unless it is `block`. `--json` prints an array of `{ file, line, rule, level, found, fix }`. A control, bidirectional or hidden character in echoed text shows as `<U+XXXX>`.

Exit 1 when any finding blocks, 2 on a usage or settings error, else 0. Warnings leave it at 0.

## Rules

| Rule | Neutral level | What counts |
|---|---|---|
| `no-invisible` | block | Every hidden character in the raw file, code included: zero-width characters, joiners, bidirectional controls, soft hyphens, tag characters. It gives the line and code point, never the text around it. |
| `term` | block | A word from an `avoid` list in `docs/terms.toml`, with the word to use. |
| `long-sentence` | warn | A sentence in a paragraph, list item or caption with more words than `sentence_words`. Keep it when a split would hide a condition. |
| `reading-grade` | warn | A paragraph of 20 words or more whose Flesch-Kincaid grade, unrounded, is above `grade_max`. |
| `no-dash` | off | An em or en dash, never a hyphen. |
| `no-banned-phrase` | off | A phrase from `banned_phrases`. |

Set a voice's levels under `[checks.levels]`: rule ID to `block`, `warn` or `off`. A rule left out keeps the neutral level. An unknown rule ID or level is a settings error.

## What it reads

- **Markdown and MDX:** front matter `title` and `description` (wrapped, quoted, folded `>` and literal `|` values too), headings, paragraphs, list items, table cells, image alt text and titles, `<figcaption>`, and `alt`, `title`, `caption` and `aria-label` attributes, quoted or not. An inline HTML element such as `<b>` or `<span>` joins the words around it; another tag breaks them. In MDX, a plain string in braces (`{"Save"}`) is text.
- **SVG:** `<text>`, `<title>`, `<desc>` and `aria-label`, CDATA included. A `<tspan>` placed with `x`, `y` or `dy` starts a new line; any other inline tag joins the words around it with no space. A placed `<tspan>` that keeps the line (no `y` or the line's own `y`, and no `dy` or `dy` 0) may only kern a word, so terms and banned phrases are also checked joined (`tic` `ket` reads `ticket`).
- **Left out:** fenced and indented code, inline code, `<code>`, URLs, link destinations, reference definitions, MDX `import` and `export` lines and other `{expressions}`, HTML comments, text inside `<q>`, and an attributed `>` blockquote. Only `no-invisible` reads these, on the raw file.
  - A quote is attributed when its last line, after at least one quoted line, is `<cite>`, or `--` and a space, an em or en dash, or `~`, then a name or source: before any comma, one to four capitalised words (`Ada Lovelace`) or `A`, `An` or `The` and one or two words (`A team`), then any title or work (`Grace Hopper, Navy`). At most 8 words, no sentence punctuation, no helping verb anywhere, and no part opening with a sentence word (`The ticket is done` and `Ada Lovelace, then link it` are read).
  - A line starting with a sentence word or verb (`Then`, `But`, `Run`, `See`) never counts, nor does a list item (`- `), an option (`--dry-run`) or a GitHub alert (`[!NOTE]`); the quote is then read. The attribution line itself is always read.

It reads source files, not words a component or template adds, so view the rendered page too.

## Matching

Terms and banned phrases match whole words in any case. Straight and curly quotes are the same, and any run of spaces matches one. A banned `delve` doesn't match `delved`, and `ticket` doesn't match `ticketId`.

## The term list

`docs/terms.toml` holds one `[[term]]` per word the project names its own way:

```toml
[[term]]
use = "issue"
avoid = ["ticket", "tickets"]
why = "GitHub calls them issues."
```

List every form to avoid, plural included. No `docs/terms.toml`? `term` reports `incomplete: no term list` once, the other rules still run, and the exit code doesn't change. A malformed file is a settings error that names it.

## What a finding proves

A banned phrase, dash or grade is a house rule for consistent copy. It proves nothing about who wrote a line. The grade guesses syllables from spelling and the sentence split guesses at abbreviations, so both stay warnings unless a project chooses to block.

## The notes check

`onrails writing check-notes` is the evidence pass for a piece with footnotes. Run it on the rendered page, or on the Markdown when there is none:

```sh
onrails writing check-notes [--footnotes] [--sources <file>] [--json] <file.md or file.html>...
```

It reads `.md`, `.markdown`, `.mdx`, `.html` and `.htm` and never opens a URL. Findings print as in `check-prose.mjs`, e.g. `post.md:3 source-in-prose: "Rainfall" in "Most beds need water twice a week. Rainfall" -> move the source to a note and leave only the note marker in the sentence`. Exit 1 when any finding blocks, 2 on a usage error or a file it can't read, else 0.

| Rule | Level | What counts |
|---|---|---|
| `source-in-prose` | block | With `--footnotes` only: a source-only link in a paragraph, list item, table cell, heading, caption or image alt text. A link is source-only when its destination is also in a note, sits in the `--sources` file (one URL per line, `#` starts a comment) or is a raw `<a data-source>`. Any other link is an action link and passes. |
| `broken-ref` | block | A `[^id]` with no note of that ID. |
| `note-no-source` | block | A note with no link out of the page and no line that starts `Source:`. |
| `note-two-sources` | block | One note ID defined twice with different sources. Two IDs sharing one source pass. |
| `unused-note` | warn | A note no reference points at, or that cites only itself. |
| `notes-unrecognised` | block | With `--footnotes`, on a page only: note markup it can't pair, such as a footnotes container with no note or never closed, CDATA outside SVG and MathML or holding markup, a link or a URL anywhere, a note with no id in one, a marked reference that leads to no note, or a back link outside any note. |

- **Notes:** Markdown footnotes, `[^id]: ...`, with the indented and lazy lines under it. IDs match in any case.
- **Links:** inline, reference-style (the destination may sit on the next line), collapsed and shortcut links, `<autolinks>`, bare `http://` and `www.` URLs, raw `<a>` elements, closed or not, links and URLs in image alt text, and URLs in a raw `<img>`'s `alt` or `title`.
- **Same source:** URLs match in any case, ignoring the scheme, `www.`, a default port, a trailing dot or slash, `index.html`, entities, needless `%`-escapes and `utm_` parameters. A link to any `#part` of a note's source is that source, but one note ID with different `#part`s points at two sources. A relative link matches by the end of its path: `/guide/lanes`, `../guide/lanes` and `lanes` all match `https://docs.example.org/guide/lanes`.
- **On a page:** references and notes in the forms of GitHub (`user-content-fn-`, `data-footnotes`), pandoc (`fn1`, `fnref1`), Hugo and Goldmark (`fn:1`, `fnref:1`), markdown-it (`footnote-item`, `footnote-ref`), endnotes (`endnotes`, `noteref`) and the kit (`fn-<id>`).
  - Inside a footnotes container (`role="doc-endnotes"`, `data-footnotes` or class `footnotes` or `endnotes`), every list item is a note, and so is any element with an id that holds no other one (an id'd wrapper is not). Outside one, only an element holding a back link is a note: a plain `<p id="fn-intro">` stays prose. A note amid a paragraph's own words is still a note, but its links count as prose for `source-in-prose`. A `[^id]` left in visible text is a reference.
  - Roles, classes and id forms match in any case; an id itself matches exactly. Script, style, template, nav, comments and CDATA are left out; a `<![CDATA[` outside SVG and MathML, which a browser ends at the first `>`, is `notes-unrecognised`. Links in figure captions, table cells, SVG `xlink:href` and image-map `<area href>`, and URLs in `alt` or `title`, are read.
  - `check-prose.mjs` doesn't use this reader, so its findings on a page don't change (decision 1152-1).
- **Left out:** front matter, fenced and indented code, code spans, comments, `<script>` and `<style>`, each read in document order, so a comment opened inside code hides nothing. A `<pre>` block is still read, since a browser follows its links.
- It can't tell whether a source proves its claim. The fresh read in step 6 checks that.
