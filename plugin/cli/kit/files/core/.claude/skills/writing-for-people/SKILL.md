---
name: writing-for-people
description: Use when writing or editing text a person reads ("write a launch post", "draft release notes", "write a blog post", "fix this README for new users", "draft the email", "rewrite the client page") - names the reader's job, loads the voice, checks each claim against its source, puts the answer first and gets a fresh read. Skills, AGENTS.md and issue bodies go to writing-for-agents.
---

# Writing for people

A person reads this once, often in a hurry, to do one thing. Write for that thing. Keep the voice the same everywhere, and change the tone for each reader.

## Steps

1. **Name the reader and the job.** Finish the line "After reading this, the reader can ___." Write down who speaks, who reads, what they already know and the format: a post, a README, release notes, an email or a client page. Rewriting someone's text? Keep their facts and any wording they asked to keep.

   **Done when** a short brief names the speaker, the reader, the format and the result the reader gets.

2. **Load the voice.** Use the kit's neutral voice, `voices/neutral.toml` in this skill's folder: its `[voice]` rules, the `[audiences]` table that fits the brief, and its `[checks]` limits. The file's fields are in `references/voice.md`. A taste question the brief can't settle (how formal, how much humour)? Ask it through `grill`, and mark your guess as one until the person answers.

   **Done when** the brief names the voice file, the audience table and the rules you will follow.

3. **Gather the facts.** Tie each claim to its source: a commit, a release, a test, a decision, a doc or a page. Note the source, what it covers and its date. A measured number keeps its method. A current `research` dossier can supply facts. A crucial choice that is unsettled and costly to undo needs new `research`, not a guess. No source? Cut the claim, or say what is still unchecked.

   **Done when** every claim traces to a source, or names its limit.

4. **Outline, then draft. Answer first.** Lead with the answer, the change or the ask. Supporting detail comes next, background last. Then by format:
   - **Release notes:** open with who needs to act, and what they do.
   - **Launch post:** what a person can do now that they couldn't before.
   - **README:** the first step that works, and what the reader should see.
   - **Email:** one clear ask, near the top.
   - **Client page:** how a customer gets the service.

   Show a result the reader can check, not praise that would fit any product.

   **Done when** the opening answers the reader's question, and the reader can take the promised action from the text alone.

5. **Edit, check the facts, then read for voice.** First the structure: name who acts and what happens. Then open each source again and match every number, unit, date and limit. Then read for voice against the rules from step 2. Find the first line that sounds wrong and make the smallest fix. A voice fix that changes a fact sends that fact back through the check. Run the project's writing checks on the final copy, if it has any, and look at the rendered page, not only the source.

   **Done when** each fact still matches its source after the last edit, and every hard finding from the checks is fixed.

6. **Get a fresh read.** Send a draft that ships in a pull request through `pr-review`. Give the editor the brief, the voice, the sources and the final copy, never your pitch for the draft: an editor who hears the pitch tends to agree with it. Ask which line sounds wrong, which claim lacks support, and what the reader would do next. Each finding comes with the line and a reason. A public web page also gets `seo` for its title and share text, and `a11y` for its headings, links and image text. A private draft? Name who read it back.

   **Done when** the fixes are rechecked against their sources and the fresh read's verdict covers the final revision.

## What a check proves

A style score, a reading grade or a banned phrase is a house choice. It keeps the copy consistent. It proves nothing about who wrote a line, so never use one to call text machine-written.

## References

Load a file only when its row fits.

| File | Load when |
|---|---|
| `references/voice.md` | Reading or changing a voice file, adding an audience, or reviewing a change in taste. |
