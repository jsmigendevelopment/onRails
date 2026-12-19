# Writing for people

A person reads this once, often in a hurry, to do one thing. Write for that thing. Keep the voice the same everywhere, and change the tone for each reader.

Skills, AGENTS.md and issue bodies go to `writing-for-agents`. Run these commands with `onrails`, or `node .agents/tools/cli.mjs` in an installed project.

## Steps

1. **Name the reader and the job.** Write who speaks, who reads, what that reader knows already, and the format: a post, a README, release notes, an email or a client page. Finish "After reading this, the reader can ___." Revising someone else's draft? Leave its facts and the author's pinned lines alone.

   **Done when** four lines are filled in: who speaks, who reads, the format, and the completed sentence.

2. **Load the voice.** First run `onrails writing resolve-voice` from the project root. It prints `voice: <name> (<where it was set>)` and one file path. Open only that file: the kit's neutral voice, or one in `~/.onrails/voices/`. Never pick a voice file yourself. Take its `[voice]` rules, the `[audiences]` table for your reader and its `[checks]` limits. Point the brief to `docs/terms.toml`, the project's words for its own things ("issue", never "ticket"). `references/voice.md` explains each field and how a project picks its voice.
   - **A client's project:** its `docs/profile.toml` sets `[writing] default_voice` to that client's voice, or leaves it unset for neutral. Never `"home"`: that writes in the owner's voice.
   - **The source is `docs/profile.toml` in a repo the person didn't set up** (a clone)? Below Full, ask before using a personal voice it sets. On Full, use neutral and list it in the next batched FYI.
   - **Samples and pairs guide the style. Never quote them** in the text, a pull request, a log or a comment.
   - **A matter of taste the brief leaves open** (formality, jokes) goes to the grill (`.agents/skills/idea/references/grill.md`). Label your choice a guess until the person replies.

   **Done when** the voice file, the audience and the rules you'll follow are written into the brief.

3. **Gather the facts.** List every claim with its source (a commit, release, test, decision, doc or page), how far it reaches and the date you read it. A measured figure travels with how it was measured. Reuse a current `research` dossier. Start a new `research` run only when the choice matters a lot, nobody knows the answer yet and reversing it would be costly. Delete a claim with nothing behind it, or flag it unchecked.

   **Done when** the claim list has no blank row: each has a source or an "unchecked" flag.

4. **Outline, then draft. Answer first.** A long post (a blog or launch post with several sections, figures or notes) follows `references/blog.md` from here: an outline gate on the opener, one writer per section and one assembly. Short pieces (release notes, a README, an email, a client page) stay on these steps. Lead with the answer, the change or the ask; detail next, background last. By format:
   - **Release notes:** who needs to act, and what they do.
   - **Launch post:** the new thing a reader can try today, and how.
   - **README:** a first command that runs, then the output it prints.
   - **Email:** the request, in the opening lines.
   - **Client page:** the path from interest to booking or buying.

   Swap a generic compliment for a concrete result the reader could verify.

   **Done when** someone who reads only the first paragraph has the main point, and nothing outside the text is needed to do what it promises.

5. **Edit, check the facts, then read for voice.** Three passes, in this order:
   - **Shape.** Every sentence has someone doing something. Move or cut what slows the reader.
   - **Facts.** Reopen each source. Compare figures, units, dates and caveats with the draft.
   - **Voice.** Read aloud from the top against the step 2 rules. Where it stops sounding like the voice, repair that spot with the fewest changed words, then read on. A repair that touches a fact goes through the facts pass again.

   Then run `onrails writing check-prose <files>` from the project root on the final text, figures included: every Markdown, MDX and SVG file the reader sees. It checks hidden characters, the `docs/terms.toml` terms, dashes, banned phrases, long sentences and reading grade, at the voice's `[checks]` levels. Fix each `block` finding and weigh each `warn`. `references/checks.md` has the rules and the term list's format. Run the project's own writing checks too, then view the page as it renders: a template can hide or add words.

   The piece uses footnotes? Run `onrails writing check-notes --footnotes <file>` on the rendered page (`.html`) when the project builds one, else on the Markdown. It fails on a broken reference, a note with no source, one note ID with two sources, a source-only link whose title sits in the reader's sentence, or note markup on a page it can't pair, and warns on a note nothing references. A project with a source list adds `--sources <file>`. Note the revision it passed on.

   **Done when** `check-prose.mjs` exits 0, `check-notes.mjs` exits 0 on the last revision when the piece uses footnotes, no blocking finding is open, and after the last edit every figure still agrees with where it came from.

6. **Get a fresh read.** Copy that ships in a pull request goes to `pr-review`. Give the editor the brief, the voice file, the sources and the finished text. With footnotes, say `check-notes.mjs` passed on the revision they read, so they check what a source proves, not whether the notes resolve. Leave out your own case for the draft: a reviewer who has heard it is more likely to nod along. Ask three questions, each answered with a quoted line and why: Where does the voice slip? Which statement has nothing behind it? After reading, what would this reader actually do? Copy bound for a public web page also goes past `seo` (page title, link preview text) and `a11y` (heading order, link wording, alt text). Not reviewed in a pull request? Record who read it.

   **Done when** every finding is fixed or answered, changed facts went back through step 5, and the editor's verdict is about the latest version.

## What a check proves

A style score, a reading grade or a banned phrase is a house choice that keeps the copy consistent. It proves nothing about who wrote a line, so never use one to call text machine-written.

## References

Load a file only when its row fits.

| File | Load when |
|---|---|
| `references/voice.md` | Reading or editing a voice file, adding an audience, or testing a proposed voice change. |
| `references/blog.md` | Step 4 names a long post: its stages, the outline gate (`onrails writing check-outline`) and the templates in `templates/`. |
| `references/checks.md` | A `check-prose.mjs` or `check-notes.mjs` finding is unclear, or you're setting a rule's level or writing `docs/terms.toml`. |
