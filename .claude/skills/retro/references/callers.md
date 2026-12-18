# When a retro starts

Read this only when you are deciding whether or when to start a retrospective (`retro`, Callers). A retro already started with its scope and window never needs it.

- `/back` prints `retro-actions.mjs due` on every return, a quiet one too. "no due retro actions" needs no model call.
- `/back` calls it every time with the run's scope, `--since` the last retro (`retro-due.mjs since`), and `/afk` at the hard stop. A timed layer (#829) calls it with `--since 1h` or `4h`.
- The loop's sweep (`coordinate` step 10) starts it in a background sub-agent when `scripts/retro-due.mjs sweep` prints `due --since <time>`: the last retro on main is over 24 hours old, or 5 or more pull requests merged since. It starts none while a retro pull request is open, one is in flight, or today's retro is on main.
