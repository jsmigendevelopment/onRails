# GitHub identity for a loop machine

Use one identity per owner, scoped to that owner's repos. Choose **selected repositories only** and select only the repositories this loop builds. Keep the owner's personal login off loop machines.

## Pick the identity

- **Fine-grained personal access token.** Set the resource owner to the person or organisation that owns the selected repos. Give the token an expiry of 90 days or less. We recommend a fine-grained token now and a GitHub App later.
- **GitHub App installation token.** Install the App on the owner's selected repos. Use the short-lived installation token for the loop. Refresh it before expiry and keep the App's signing key off the loop machine.

Both options have exactly these repository permissions.

| Repository permission | Access |
|---|---|
| Contents | Read and write |
| Pull requests | Read and write |
| Issues | Read and write |
| Metadata | Read |

Grant no Administration, Secrets, Actions, or repository deletion access, and no workflow-file access. Leave all other repository, organisation, and account permissions unset.

## Protect main

Set active rulesets on `main` that require a pull request, block deletion, and block force pushes. The loop identity must have no bypass, including through a role or team on the bypass list.

The owner creates and rotates the token or App, installs it on the selected repositories, and sets the rulesets. GitHub steps that need administration stay with the owner. For example, the owner runs `onrails ci local` when Actions need turning off.

## Check the login

From the repo root, run `node .agents/skills/ask/scripts/preflight-identity.mjs`. The check prints the verdict and exits successfully for `narrow`. Preflight and doctor also show the verdict. On Full the unattended start requires `narrow`. Below Full the check gives an FYI for other verdicts.

The check identifies the credential used by `gh`. Verify the selected repositories and granted permissions in GitHub, since a narrow token may still select too many repositories. Git credential helpers, SSH keys, and tokens used by other tools are outside this check.

The owner can lift the Full refusal in `docs/profile.toml` for their own verified login. Set `repository` to the GitHub `owner/name` of the intended checkout. The gate requires one fetch URL and one push URL for `origin`, both pointing to that repository on `github.com`. It accepts HTTPS, SSH, and scp-style URLs with or without `.git` and compares the repository slug without regard to ASCII letter case. A fork that inherits the profile still needs its own explicit repository setting. Full refuses the lift when `repository` is missing or invalid.

The gate compares the login from `gh` with the repository owner, ignoring letter case. The first `gh` on PATH must match the trusted executable. The gate reports the scope verdict and says when the switch allows a start.

```toml
[identity]
allow_personal_login = true
repository = "acme/project"
```
