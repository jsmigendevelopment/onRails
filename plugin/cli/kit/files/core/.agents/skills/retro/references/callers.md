# When a retro starts

Read this only when you are deciding whether or when to start a retrospective (`retro`, Callers).

- `/back`, on every return (a quiet one too), prints `retro-actions.mjs due` ("no due retro actions" needs no model call) and calls the retro with the run's scope, `--since` the last retro (`retro-due.mjs since`).
- `/afk` calls it at the hard stop; a timed layer (#829) with `--since 1h` or `4h`.
- The loop's sweep (`coordinate` step 10) starts it in a background sub-agent when `scripts/retro-due.mjs sweep` prints `due --since <time>`: the last retro on main is over 24 hours old, or 5 or more pull requests merged since. None while a retro pull request is open, one is in flight, or today's retro is on main.
