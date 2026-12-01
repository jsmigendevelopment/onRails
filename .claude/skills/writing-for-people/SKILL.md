---
name: writing-for-people
description: Use when writing or editing text a person reads ("write a launch post", "draft release notes", "write a blog post", "update the README for users", "write this email", "write copy for the client site") - names the reader's job, loads the voice, checks each claim against its source, puts the answer first and gets a fresh read. Skills, AGENTS.md and issue bodies go to writing-for-agents.
---

# Writing for people

A person reads this once, often in a hurry, to do one thing. Write for that thing. Keep the voice the same everywhere, and change the tone for each reader.

## Steps

1. **Name the reader and the job.** Finish the line "After reading this, the reader can ___." Then note who is speaking, who is reading, what that reader knows already, and the format: a post, a README, release notes, an email or a client page. Revising someone else's draft? Leave its facts alone, and don't touch lines the author pinned.

   **Done when** four lines are filled in: who speaks, who reads, the format, and the completed sentence.

2. **Load the voice.** First run `node .agents/skills/writing-for-people/scripts/resolve-voice.mjs` from the project root. It prints `voice: <name> (<where it was set>)` and one file path. Open only that file: the kit's neutral voice, or one in `~/.onrails/voices/`. Never pick a voice file yourself. Take its `[voice]` rules, the `[audiences]` table that matches your reader, and its `[checks]` limits. Point the brief to the project's term list, `docs/terms.toml`: the words the project uses for its own things, such as "issue" and never "ticket". `references/voice.md` explains each field and how a project picks its voice.
   - **A client's project:** its `docs/profile.toml` sets `[writing] default_voice` to a voice made for that client, or leaves it unset for neutral. Never `"home"`: that writes in the owner's voice.
   - **The source says `docs/profile.toml` in a repo the person didn't set up** (a clone)? Below Full, ask before using a personal voice that a cloned repo's profile sets. On Full, use the neutral voice instead and list it in the next batched FYI.
   - **Samples and pairs guide the style. Never quote them** in the text, a pull request, a log or a comment.

   When the brief leaves a matter of taste open, such as formality or jokes, take it to `grill`, and label your choice a guess until the person replies.

   **Done when** the voice file, the audience and the rules you'll follow are written into the brief.

3. **Gather the facts.** List every claim the piece will make. Beside each, write where it comes from (a commit, release, test, decision, doc or page), how far it reaches and the date you read it. A figure someone measured travels with how they measured it. Reuse a `research` dossier that is still current. Open a new `research` run only when the choice matters a lot, nobody knows the answer yet and reversing it would be costly. A claim with nothing behind it is deleted or flagged as unchecked.

   **Done when** the claim list has no blank row: each has a source or an "unchecked" flag.

4. **Outline, then draft. Answer first.** A long post (a blog or launch post with several sections, figures or notes) follows `references/blog.md` from here. It adds an outline gate on the opener, one writer per section and one assembly. Short pieces (release notes, a README, an email, a client page) stay on these steps. Lead with the answer, the change or the ask. Supporting detail comes next, background last. Then by format:
   - **Release notes:** open with who needs to act, and what they do.
   - **Launch post:** the new thing a reader can try today, and how.
   - **README:** a first command that runs, followed by the output it prints.
   - **Email:** the request, in the opening lines.
   - **Client page:** the path from interest to booking or buying.

   Swap a generic compliment for a concrete result the reader could verify.

   **Done when** someone who reads only the first paragraph has the main point, and nothing outside the text is needed to do what it promises.

5. **Edit, check the facts, then read for voice.** Three passes, in this order:
   - **Shape.** Every sentence has someone doing something. Move or cut what slows the reader down.
   - **Facts.** Reopen each source. Compare figures, units, dates and caveats with the draft.
   - **Voice.** Read aloud from the top against the step 2 rules. Where it stops sounding like the voice, repair that spot with as few changed words as you can, then read on. A repair that touches a fact sends it through the facts pass again.

   Then run `node .agents/skills/writing-for-people/scripts/check-prose.mjs <files>` from the project root on the final text, figures included: every Markdown, MDX and SVG file the reader sees. It checks hidden characters, the terms in `docs/terms.toml`, dashes, banned phrases, long sentences and reading grade, at the levels in the voice's `[checks]`. Fix each `block` finding and weigh each `warn`. `references/checks.md` has the rules and the term list's format. The project has writing checks of its own? Run them too. Then view the page as it renders, since a template can hide or add words.

   The piece uses footnotes? Run `node .agents/skills/writing-for-people/scripts/check-notes.mjs --footnotes <file>` on the rendered page (`.html`) when the project builds one, else on the Markdown. It fails on a broken reference, a note with no source, one note ID with two sources, a source-only link whose title sits in the reader's sentence, or note markup on a page it can't pair, and warns on a note nothing references. A project with a source list adds `--sources <file>`. Note the revision it passed on.

   **Done when** `check-prose.mjs` exits 0, `check-notes.mjs` exits 0 on the last revision when the piece uses footnotes, no blocking finding is open, and after the last edit every figure still agrees with where it came from.

6. **Get a fresh read.** Copy that ships in a pull request goes to `pr-review`. The editor gets four things: the brief, the voice file, the sources and the finished text. A piece with footnotes also tells them that `check-notes.mjs` passed on the revision they read, so the read checks what a source proves, not whether the notes resolve. Leave out your own case for the draft: a reviewer who has heard it is more likely to nod along. Put three questions to them. Where does the voice slip? Which statement has nothing behind it? After reading, what would this reader actually do? They answer each with a quoted line and why. Copy bound for a public web page also goes past `seo` (page title, link preview text) and `a11y` (heading order, link wording, alt text). Not reviewed in a pull request? Record who read it.

   **Done when** every finding is fixed or answered, changed facts went back through step 5, and the editor's verdict is about the latest version.


## What a check proves

A style score, a reading grade or a banned phrase is a house choice. It keeps the copy consistent. It proves nothing about who wrote a line, so never use one to call text machine-written.

## References

Load a file only when its row fits.

| File | Load when |
|---|---|
| `references/voice.md` | Reading or editing a voice file, adding an audience, or testing a proposed voice change. |
| `references/blog.md` | Step 4 names a long post: its stages, the outline gate (`scripts/check-outline.mjs`) and the templates in `templates/`. |
| `references/checks.md` | A `check-prose.mjs` or `check-notes.mjs` finding is unclear, or you're setting a rule's level or writing `docs/terms.toml`. |
