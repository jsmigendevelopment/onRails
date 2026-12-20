# Microsoft Entra ID sign-in for Cloudflare Access

Last checked: 2026-11-23. Official docs:
- https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/entra-id/
- https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app
- https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-redirect-uri
- https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials

How: the sites were blocked, so read from the docs repos `cloudflare/cloudflare-docs` and `MicrosoftDocs/entra-docs` (commits of 2026-11-22). `[V]` = matches them (rows rechecked 2026-11-26). `[U]` = not checked.

**What it's for.** Work accounts (Microsoft 365) on the Access page. Fills, in `.env.cloudflare.local` (git-ignored):

```text
ACCESS_ENTRA_CLIENT_ID=
ACCESS_ENTRA_CLIENT_SECRET=
ACCESS_ENTRA_TENANT_ID=
```

Before you start: `[V]`
- your **team domain**, `<team>.cloudflareaccess.com` (setup-cloudflare prints it);
- at least the **Application Developer** role in your tenant, and an admin for the consent.

**Already set up and it fails?** Read only the next section. Setting up: start at "Set up".

## Why / if it goes wrong

- **"Needs admin approval":** consent is missing, not the secret. Don't make a new secret: someone with admin rights must click **Grant admin consent** (**API permissions**, step 4).
- **Sign-in stops one day:** the client secret expired, not the consent. Make a new one (step 3; the person presses **Add**), update the file, run setup-cloudflare. `[V]`
- **Copied the secret's ID, not its Value:** sign-in fails. The Value is the long one.
- **Groups:** Cloudflare's tested set also adds `Directory.Read.All` and `GroupMember.Read.All` so Access can read groups. setup-cloudflare uses no groups: add them only if you need them. `[V]`
- Microsoft rates client secrets less safe than certificates for production; Cloudflare documents a secret for Access. `[V]`

## Set up

**For `pnpm connect`.** The block below gives the script each name, where it goes and the page to open; the script prints the steps short. Format: the `secrets` skill.

```json connect
{
  "title": "Microsoft Entra ID sign-in for Cloudflare Access",
  "order": 60,
  "url": "https://entra.microsoft.com",
  "steps": "## Walkthrough",
  "vars": {
    "ACCESS_ENTRA_CLIENT_ID": {"secret": false, "scope": ["local"], "to": [".env.cloudflare.local"]},
    "ACCESS_ENTRA_CLIENT_SECRET": {"secret": true, "scope": ["local"], "to": [".env.cloudflare.local"]},
    "ACCESS_ENTRA_TENANT_ID": {"secret": false, "scope": ["local"], "to": [".env.cloudflare.local"]}
  }
}
```

## Make each key

For an agent driving the browser once the person has signed in (`secrets`, "Keys on Full"). Open the page and fill in what the row says. The button that makes or shows a secret value, and any code after it, are the person's. Prerequisites: "Before you start" above.

| Variable | Open | Pick |
|---|---|---|
| `ACCESS_ENTRA_CLIENT_ID`, `ACCESS_ENTRA_TENANT_ID` | https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade | **New registration**. A **Name**. **Supported account types:** **Single tenant only**. **Redirect URI:** **Web**, `https://<team>.cloudflareaccess.com/cdn-cgi/access/callback`. **Register**. Both IDs are on **Overview**, and neither is secret. `[V]` steps, `[U]` the deep link (else **Entra ID** → **App registrations**). |
| `ACCESS_ENTRA_CLIENT_SECRET` | https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade | The app, then **API permissions** → **Add a permission** → **Microsoft Graph** → **Delegated permissions**: `email`, `offline_access`, `openid`, `profile`, `User.Read`, **Add permissions**, **Grant admin consent**. Then **Certificates & secrets** → **Client secrets** → **New client secret**, a description and an expiry of 12 months or less (Microsoft's advice; 24 at most). Stop there: the person presses **Add**. The value shows once, and hides once they leave the page. `[V]` |

## Walkthrough · about 15 minutes

1. Open https://entra.microsoft.com → **Entra ID** → **App registrations** → **New registration**. Enter a **Name**. **Supported account types:** **Single tenant only**. **Redirect URI:** platform **Web**, then paste: `[V]`
   ```text
   https://<team>.cloudflareaccess.com/cdn-cgi/access/callback
   ```
   Click **Register**.
2. On **Overview**, copy the **Application (client) ID** and the **Directory (tenant) ID** into `.env.cloudflare.local`. `[V]`
3. **Certificates & secrets** → **Client secrets** → **New client secret**. Add a description and an expiry (24 months at most), **Add**. Copy its **Value** now: it's never shown again. Paste it as `ACCESS_ENTRA_CLIENT_SECRET`. `[V]`
4. **API permissions** → **Add a permission** → **Microsoft Graph** → **Delegated permissions**. Tick: `[V]`
   ```text
   email  offline_access  openid  profile  User.Read
   ```
   Click **Add permissions**, then **Grant admin consent**. `[V]`
5. Put the secret's expiry date in your calendar.

When it worked: setup-cloudflare says `exists  Microsoft Entra ID login`, and **Test** in **Zero Trust → Integrations → Identity providers** signs you in. `[V]`

## Free tier

Every Entra tenant has app registrations. Plan limits: `[U]`.
