# Notification settings: why a ping was held or never arrived

`node .claude/hooks/notify.mjs` prints what it did with a ping: `sent`, `batched`, `held` or `recorded`. Use this file to explain that, or a ping the person never got.

| Setting | Where it's set | What it does |
|---|---|---|
| **Presence `away`** | `~/.onrails/presence.json`: `/afk` sets it, `/back` clears it | Only `--critical` pings. Everything else is held for `/back`. |
| **Quiet hours** | `[notify] quiet_hours = "22:00-07:00"` in `docs/profile.toml`, local time | Held until they end, except critical. |
| **Batch window** | `[notify] batch_minutes` (default 30) | Decisions ping at most once per window. Held ones go out with the next ping, or on `--flush`, which the coordinator runs every sweep. |
| **Ping level** | "Ping level" in `docs/stack.md`, then `[notify] ping` (from the automation level, see `automation`) | `decisions` pings blockers and batched decisions, `blockers` pings blockers only, `critical` pings only critical ones. |
| **Where** | `NTFY_TOPIC` | A desktop notification, plus the phone if `NTFY_TOPIC` is set (the free ntfy app). |
| **No home folder** | A cloud thread | It does nothing, quietly. The `needs-human` label and comment reach the local coordinator's board. |

## Explaining a held or missing ping

1. Read notify.mjs's `action` and `reason` for that ask: `held` is presence or quiet hours, `batched` is the batch window, and `recorded` is an FYI or the ping level (board only, never a ping).
2. Name the first matching row, in table order, with its current value, and when it goes out: at `/back`, when quiet hours end, with the next ping or `--flush`, or never.
3. It printed `sent`? Check the desktop notification settings and `NTFY_TOPIC`. Never resend with `--critical` to force it through: that flag is only for production down or a security hole someone could use right now.
