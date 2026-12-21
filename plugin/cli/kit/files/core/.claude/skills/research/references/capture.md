# Capture a new dossier (research step 9)

Load this for a new dossier in `repo` mode below Full, once it passes step 7's check.

Deciding whether to capture? Read only this intro and "What is captured". "What to do" is the recording, for a new dossier in `repo` mode below Full only.

## What is captured

Every run of the `research` skill, every research on the strongest tier, and every "deep research", "research properly" or "dig into". A new dossier in `repo` mode below Full goes on to "What to do". Skip these, as `SKILL.md` step 9 says, and read no further:
- a quick lookup (a version, a doc link) or a reused dossier: nothing new to capture;
- `private` mode: the dossier is already in the library (step 2);
- Full: no offer, no capture, `offered` left unset.

## What to do

Find the library as `library.md` says ("Find the library"), then:
- **`[research] library` set** in the personal profile (`~/.onrails/profile.toml`, never `docs/profile.toml`): check that the repo is private and refuse a public one, read its `research-library.json`, write the entry where it says, run its checks, and open a pull request. Don't ask. Steps: "Capture" in `library.md`.
- **No library, `offered = false`:** offer once to make a private one. Record the answer, so you never offer again. The offer and both answers: "No library yet" in `library.md`.
- **No library, `offered = true`:** skip the capture silently.

Keep the library private, as "Privacy" in `library.md` says: its name and link stay out of the project, the board, issues and FYIs. Tell the person the pull request link in the conversation.

Done when the library's checks pass and the pull request is open, or the refusal or the "no" is recorded.
