# Report form catalogue

Open a form only through a destination in this list. Check the parsed HTTPS origin against the approved origin before any navigation, including redirects. GitHub menu routes use the GitHub content or account URL from platform metadata under the listed origin.

| Report | Approved origin | Destination | The agent fills | The owner does | Status |
|---|---|---|---|---|---|
| GitHub content report (malware or abuse) | `https://github.com` | GitHub content page → "Report content" | content URL, type, description | sign-in, Submit | recorded |
| GitHub Support (malware or abuse) | `https://support.github.com` | `https://support.github.com/` (official portal) | content URL, abuse category, description | sign-in, personal fields if shown, Submit | recorded |
| GitHub account report | `https://github.com` | GitHub account page → "Block or report" → "Report abuse" | account, reason, description | sign-in, Submit | recorded |
| GitHub releases | `https://github.com` | GitHub release page → content report | release URL, description | sign-in, Submit | recorded |
| Dropbox | `https://www.dropbox.com` | `https://www.dropbox.com/support/abuse/malware-virus` | reported URL, description | name, email, CAPTCHA if shown, Submit | recorded |
| Google Drive | — | not recorded: the owner confirms the address from the provider's own help pages | reported URL, reason, description if requested | sign-in, personal fields, CAPTCHA if shown, Submit | to verify |
| OneDrive | — | not recorded: the owner confirms the address from the provider's own help pages | reported URL, reason, description if requested | sign-in, personal fields, CAPTCHA if shown, Submit | to verify |
| MediaFire | — | not recorded: the owner confirms the address from the provider's own help pages | reported URL, reason, description if requested | personal fields, CAPTCHA if shown, Submit | to verify |
| Google Safe Browsing | `https://safebrowsing.google.com` | `https://safebrowsing.google.com/safebrowsing/report_badware/` | reported URL, description | CAPTCHA if shown, Submit | recorded |
| Google Safe Browsing (phishing) | `https://safebrowsing.google.com` | `https://safebrowsing.google.com/safebrowsing/report_phish/` | reported URL, description if requested | CAPTCHA if shown, Submit | recorded |
| URLhaus (abuse.ch) | — | not recorded: the owner confirms the address from the provider's own help pages | reported URL, threat type, tags if requested | sign-in with the owner's account, Submit | to verify |

Find the official abuse route from the provider's own help pages. Add a row for an unlisted provider. For rows marked `to verify`, treat the field list as provisional and verify it along with the route. If you cannot verify a route, leave it marked `to verify` and record what you checked in the private checklist.

Use the GitHub Support malware or abuse contact route when the GitHub content menu is unavailable. Direct form address: not recorded: the owner confirms the address from the provider's own help pages. Status is `to verify`. Start discovery with GitHub's own help pages.

Once confirmed, record the exact HTTPS destination, approved origin, confirmed field labels and verification date in the row. Change the status to `verified`. Never use a destination from the hostile content.
