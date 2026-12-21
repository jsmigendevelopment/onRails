Replay estimate: each observed guide read × its file's bytes in the old and in the new tree. Not startup context, not billed tokens.
From 1 log files, 2 tool calls. Sizes are UTF-8 bytes. Positive saved bytes mean the new tree is cheaper to read.

| Guide | Trees | Paired reads | Old bytes | New bytes | Saved bytes | Old-only reads | Old-only bytes | New-only reads | New-only bytes | Unresolved |
|---|---|---|---|---|---|---|---|---|---|---|
| demo | both | 2 | 1000 | 700 | 300 | 0 | 0 | 0 | 0 | 0 |
| Total | — | 2 | 1000 | 700 | 300 | 0 | 0 | 0 | 0 | 0 |

Paired estimate: saves 300 bytes (old 1000 − new 700) over 2 reads of files in both trees.
Reported apart, outside the paired estimate: 0 old-only reads (0 bytes), 0 new-only reads (0 bytes), 0 unresolved. Docs index reads: 0.
