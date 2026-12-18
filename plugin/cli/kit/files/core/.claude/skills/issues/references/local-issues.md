# Issues with no GitHub yet

Load this when the project has no GitHub remote, so issues are files. Every rule in `SKILL.md` still applies: one issue per change, every template field, and the readiness check before an issue is ready.

1. **Filename.** Write each issue as `docs/issues/NNN-short-title.md`, from the same template (`.github/ISSUE_TEMPLATE/slice.md`). `NNN` is the issue's number, zero-padded, and the title is a few lowercase words joined by hyphens: `docs/issues/012-sign-in-form.md`.
2. **A ready child.** Put a status line under the title once the issue would get `status:ready` on GitHub (`SKILL.md` step 8):

   ```text
   # Sign-in form

   Status: ready
   ```

3. **A split parent.** A parent that was split into children (`SKILL.md` step 6) is never ready and never built. Its file says `Status: blocked` until its last child is `done`:

   ```text
   # Accounts

   Status: blocked

   Size: split into #12, #13
   ```

4. **Who reads it.** `coordinate`'s local mode reads that file and its `Status:` line (`coordinate`'s `references/local-mode.md`).
5. **Later, a remote.** Move the issues to GitHub once there's a remote.
