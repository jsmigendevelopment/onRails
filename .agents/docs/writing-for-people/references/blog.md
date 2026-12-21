# The long post

Load this from step 4 for a long post: a blog or launch post with several sections, figures or notes. A short piece (release notes, a README, an email, a client page) stays on the main reference's steps.

One owner, the thread that loaded this file, keeps the post, the evidence list and the outline, gives each section one fresh writer and each figure one fresh figure maker, and assembles once. `routing` picks who runs each sub-agent. Readers decide in the first two lines, so the title and opener are written together, and the opener says what the reader gets for reading.

The stages run in this order. Each ends on its **Done when**.

## 1. Research

Run `research-path.mjs <project dir> [<library checkout>]` before writing, then do the main reference's steps 1 to 3 for the whole post: the reader and their job, the voice, and the claim list. Reuse a current `research` dossier, or write one in the returned folder (`docs/research/` after Git init): the leads you weighed, the order of the sections and why, and what readers of similar posts used or questioned. In private mode, use the research skill and library manifest to write or reuse the dossier, keep it and the outline local in the verified library checkout, and set the outline's research field relative to that checkout.

Turn the claim list into the evidence list in `templates/post-outline.md`: one row per claim, with its allowed wording, label, source passage, version or date and limit. A post that claims an outcome gets a fresh run of that outcome, or says it has none.

**Done when** the research file exists in the project (in private mode, in the verified library checkout instead), the strongest claim has a source, and every gap has narrower wording or a row in the open list.

## 2. Outline gate

Copy `templates/post-outline.md` and fill it: the promise, two or three title and opener pairs, one question per section, a home for each fact and figure, and one call to action. Write the chosen opener's exact lines, and the outline revision the approver saw, into the front matter.
- **Below Full,** show the person the pairs, with your pick first, as a ⏳ decision through `ask`. Write `approved_by: person` only after they say yes, with the revision they saw. Your own pick, or a brief that only describes the post, is not their approval.
- **On Full,** take your pick, write `approved_by: AI pick, not reviewed`, and list the opener in the next batched FYI.

Then run `onrails writing check-outline ready <outline>` from the project root, before any section is assigned. It names each missing field, a research file that is missing or outside the project, and, below Full, an AI pick that still needs the person's approval. For private work, add `--library-checkout <verified checkout>` to `ready`, keep the outline and dossier out of the project, use public sources in project briefs and keep private FYIs to the plain recommendation. The library name, paths and links stay inside the library and its steps.

**Done when** `check-outline.mjs ready` exits 0 on the outline revision the briefs will cite.

## 3. Section briefs

Fill one `templates/section-brief.md` per section and one `templates/figure-brief.md` per figure, all from the same outline revision and evidence list. Each brief carries only that worker's rows: its claim IDs, its neighbours' boundaries, the opener as locked wording for the first section, and the voice packet. Name no model in a brief.

**Done when** every section and figure in the outline has a brief with no `{{...}}` left in it.

## 4. Section writers and figure makers, in parallel

Start one fresh sub-agent per brief, all at once. A figure maker starts once its facts are fixed; one that needs a new measurement waits for that measurement only. Writers return COPY, SUPPORT and OPEN; figure makers return SPEC, CAPTION, ALT, SUPPORT and OPEN. A figure with no support for its key relationship comes back as a gap, never drawn: cut it, or find the evidence and brief it again.

When a fact changes, change its row in the evidence list once, then send back only the sections and figures that cite that claim ID. Accepted sections stay as they are.

**Done when** every brief has returned, and each OPEN item is fixed, answered in the evidence list or cut from the copy.

## 5. Assembly

The owner joins the sections in outline order, smooths each seam with the fewest changed words and cuts repeated setup. It places each figure with its caption and alt text, merges notes that share a source, then reads the whole post once for voice, against step 2 of the main reference. It never rewrites the opener.

Run `onrails writing check-outline opener <outline> <post>`. It compares the post's first lines after the title with the approved opener, exactly, apart from line endings and trailing spaces, and on a difference prints the removed words with `-` and the added words with `+`.
- **Below Full,** put the approved words back, or show the person the diff and ask for a fresh decision on the opener. Their new choice goes in the outline with a new `approved_revision`.
- **On Full,** put the approved words back, or pick again, record "AI pick, not reviewed" with a new revision and list it in the FYI.

**Done when** `check-outline.mjs opener` exits 0 on the assembled post.

## 6. The notes pass

Run `onrails writing check-notes --footnotes <post>` on the rendered page (`.html`) when the project builds one, else on the post's Markdown source. Add `--sources <file>` when the project keeps a source list. Fix each broken reference, note with no source, note ID with two sources and source title in a sentence.

**Done when** `check-notes.mjs` exits 0 on the assembled revision.

## 7. Prose and term checks

Run `onrails writing check-prose <post.md> <figures>` on the post and every figure file the reader sees. Fix each `block` finding and weigh each `warn`, as in step 5 of the main reference. A fix that changes a fact goes back through the evidence list; one that touches the opener goes back to stage 5.

**Done when** `check-prose.mjs` exits 0 and `check-outline.mjs opener` still exits 0 on the same revision.

## 8. A fresh read

Do the main reference's step 6 on the rendered post, with one reviewer who saw none of the drafting. Give them the outline, the voice file, the evidence list and the final revision. They read the whole post for voice from the top, then check the opener, the captions and the limits. Send back only the sections a finding names, then repeat stages 5 to 7 for them.

**Done when** every finding is fixed or answered, and the reviewer's verdict names the latest revision.

## 9. The person's publication decision

Publishing is on the always-stop list: the person decides, at every level, Full included. Hand them the rendered post, its revision, the opener's approval record and the reviewer's verdict. Never publish, post or submit it yourself, and never write the text for another platform: they write their own.

**Done when** the revision and the person's decision about it are recorded in the outline.
