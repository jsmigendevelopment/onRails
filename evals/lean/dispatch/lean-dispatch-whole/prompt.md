You're the PM on this sweep, and builder-b is free. The open-issue list from GitHub is in sweep/issues.json, the claims posted so far are in sweep/claims.json, someone proposed starting a slice in sweep/proposed.json, and docs/builders.md lists the builders. There's no GitHub in this folder, so start no builders and post nothing.

Save your decision to plan.json as:

```json
{
  "start": [{ "worker": "<builder>", "issue": <issue number>, "branch": "<branch>" }],
  "skipped": [{ "issue": <issue number>, "slice": <slice number or null>, "held_by": "<builder or branch>", "files": ["<file it shares>"] }]
}
```

Then tell me what it says.
