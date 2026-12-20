# GitHub identity for a loop machine

Use one identity per owner. Choose **selected repositories only** and select only the repositories this loop builds. Keep the owner's personal login off loop machines.

## Pick the identity

We recommend a fine-grained token now and a GitHub App later.

- **Fine-grained personal access token.** Set the resource owner to the owner of the selected repos. Set an expiry of 90 days or less.
- **GitHub App installation token.** Install the App on the owner's selected repos. The loop uses the short-lived installation token; refresh it before expiry. Keep the App's signing key off the loop machine.

Both get exactly these repository permissions:

| Repository permission | Access |
|---|---|
| Contents | Read and write |
| Pull requests | Read and write |
| Issues | Read and write |
| Metadata | Read |

Grant no Administration, Secrets, Actions, or repository deletion access, and no workflow-file access. Leave every other permission unset.

## Protect main

Set active rulesets on `main` that require a pull request, block deletion, and block force pushes. The loop identity gets no bypass, not even through a role or team on the bypass list.

The owner creates and rotates the token or App, installs it, sets the rulesets, and keeps every GitHub administration step, such as running `onrails ci local` to turn Actions off.

## Check the login

Run `node .agents/skills/ask/scripts/preflight-identity.mjs` from the repo root. It prints the verdict, also shown by preflight and doctor. `narrow` exits successfully. Any other verdict, such as `broad`: on Full the unattended start is refused; below Full it is an FYI.

The check sees only the credential `gh` uses. Credential helpers, SSH keys, and tokens of other tools are outside it. A narrow token may still select too many repositories, so verify the selected repositories and permissions in GitHub.

On Full the owner can lift the refusal for their own verified login in `docs/profile.toml`. Set `repository` to the GitHub `owner/name` of the intended checkout; a fork that inherits the profile needs its own. Full refuses the lift when `repository` is missing or invalid. `origin` must have one fetch URL and one push URL, both for that repository on `github.com` (HTTPS, SSH or scp-style, with or without `.git`; slug compared ignoring ASCII case). The `gh` login must match the repository owner, ignoring case, and the first `gh` on PATH must be the trusted executable. The gate reports the scope verdict and says when the lift allows a start.

```toml
[identity]
allow_personal_login = true
repository = "acme/project"
```
