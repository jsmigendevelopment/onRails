# Notification settings: why a ping was held or never arrived

`node .claude/hooks/notify.mjs` decides whether a ping goes out now, later or never. It prints what it did: `sent`, `batched`, `held` or `recorded`. Use this file to explain that result, or a ping the person says they never got.

| Setting | Where it's set | What it does |
|---|---|---|
| **Presence `away`** | `~/.onrails/presence.json`: `/afk` sets it, `/back` clears it | Only `--critical` pings. Everything else is held for `/back`. |
| **Quiet hours** | `[notify] quiet_hours = "22:00-07:00"` in `docs/profile.toml`, local time | Held until they end, except critical. |
| **Batch window** | `[notify] batch_minutes` (default 30) | Decisions ping at most once per window. Held ones go out with the next ping, or on `--flush`, which the coordinator runs every sweep. |
| **Ping level** | "Ping level" in `docs/stack.md`, then `[notify] ping` (from the automation level, see `automation`) | `decisions` pings blockers and batched decisions, `blockers` pings blockers only, `critical` pings only critical ones. |
| **Where** | `NTFY_TOPIC` for the phone | A desktop notification, plus the phone if `NTFY_TOPIC` is set (the free ntfy app). |
| **No home folder** | A cloud thread | It does nothing, quietly. The label and the comment are enough: the local coordinator's board picks up `needs-human`. |

## Explaining a held or missing ping

1. Read what notify.mjs printed for that ask: its `action` and `reason`. `held` is presence or quiet hours, `batched` is the batch window, and `recorded` is an FYI or the ping level: board only, never a ping.
2. Check the rows in order: presence, quiet hours, batch window, ping level, then where it goes. Name the first row that matches and the setting's current value.
3. Say when it will go out: at `/back`, when quiet hours end, with the next ping or `--flush`, or never (board only).
4. Nothing matches and it printed `sent`? Check the desktop notification settings and `NTFY_TOPIC`. Never resend with `--critical` to force it through: that flag is only for production down or a security hole someone could use right now.
