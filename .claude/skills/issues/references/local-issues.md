# Issues with no GitHub yet

Load this when the project has no GitHub remote, so issues are files. `SKILL.md`'s rules still apply: one issue per change, every template field, the readiness check before ready.

1. **Filename.** `docs/issues/NNN-short-title.md`, from the same template (`.github/ISSUE_TEMPLATE/slice.md`): `NNN` is the number, zero-padded, then a few lowercase hyphenated words, as in `docs/issues/012-sign-in-form.md`.
2. **A ready child.** When it would get `status:ready` (`SKILL.md` step 8), add under the title:

   ```text
   Status: ready
   ```

3. **A split parent.** A parent split into children (`SKILL.md` step 6) is never ready or built. It says `Status: blocked` until its last child is `done`:

   ```text
   Status: blocked
   Size: split into #12, #13
   ```

4. **Who reads it.** `coordinate`'s local mode reads that file and its `Status:` line (`coordinate`'s `references/local-mode.md`).
5. **Later, a remote.** Move the issues to GitHub once there's a remote.
