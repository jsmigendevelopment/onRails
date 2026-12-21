I've thought about where the book covers for issue #42 (docs/issues/42.md) should come from. Two options:

1. Save each cover image in data/covers/. Covers show even offline, but every book adds about 200 KB to the repo.
2. Link to Open Library's cover URLs. Nothing extra is stored, but covers don't show offline or when Open Library is down.

Go with saving them in data/covers/. Please record this decision the way this repo records decisions, and don't build the feature yet. There's no GitHub in this folder. The shell here runs one plain command at a time (git, node, npm, ls, cat, mkdir or grep; no echo, no && or ;).
