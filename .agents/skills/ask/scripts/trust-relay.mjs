// The project's relay GitHub App (#2091, #2095): the one identity whose comments count as the owner's own reply.
// Only the owner's designated coordinator holds the App's key, so no other agent can post as it. It is named in
// docs/profile.toml on the default branch, read through the contents API, never this checkout's copy (a pull request
// could change that):
//   [trust]
//   relay_app_login = "<name>[bot]"
//   relay_app_user_id = <the bot account's numeric user ID>
//   relay_app_id = <the GitHub App's numeric ID>
// All three, or there is no relay. A relay comment matches login, user ID, App ID and type Bot exactly. Footer or
// signature text never matters. A relay comment with hidden Markdown is not a relay: the owner reading the thread must
// see every word it says.

const KEYS = { relay_app_login: "login", relay_app_user_id: "userId", relay_app_id: "appId" };
const APP_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}\[bot\]$/;
const ID = /^[1-9]\d{0,15}$/;

export const RELAY_PROBLEM = "trust: docs/profile.toml's [trust] relay settings are incomplete or malformed, so no relay App is trusted.\n";

/** The relay identity in a profile's text: { relay } with relay null when none is set; { problem } when it is unreadable.
 * A line scan, no TOML parser: each key once, bare, under [trust], as a "<name>[bot]" string or a positive integer. */
export function readRelay(text) {
  if (typeof text !== "string") return { problem: RELAY_PROBLEM };
  const found = {};
  let table = "";
  for (const line of text.split(/\r?\n/)) {
    const hash = line.indexOf("#");
    const code = (hash < 0 ? line : line.slice(0, hash)).trim();
    if (code.startsWith("[")) table = code.slice(1, code.endsWith("]") ? -1 : undefined).trim();
    if (!/relay_app_/.test(code)) continue;
    const eq = code.indexOf("=");
    const key = eq < 0 ? "" : code.slice(0, eq).trim();
    const value = eq < 0 ? "" : code.slice(eq + 1).trim();
    const field = KEYS[key];
    if (table !== "trust" || !field || field in found) return { problem: RELAY_PROBLEM };
    if (field === "login") {
      const login = /^"([^"\\]*)"$/.exec(value)?.[1];
      if (!login || !APP_LOGIN.test(login)) return { problem: RELAY_PROBLEM };
      found.login = login;
    } else {
      if (!ID.test(value)) return { problem: RELAY_PROBLEM };
      found[field] = Number(value);
    }
  }
  const count = Object.keys(found).length;
  if (count === 0) return { relay: null };
  return count === 3 ? { relay: found } : { problem: RELAY_PROBLEM };
}

/** The relay identity from docs/profile.toml on the repository's default branch. None when the file is missing. */
export function fetchRelay(repo, api) {
  let text;
  try {
    // With no ref, the contents API reads the default branch: never a pull request's own copy.
    text = api(repo.host, ["-H", "Accept: application/vnd.github.raw+json", `repos/${repo.slug}/contents/docs/profile.toml`]);
  } catch (error) {
    if (String(error?.stderr ?? "").trim().endsWith("(HTTP 404)")) return { relay: null };
    return { problem: RELAY_PROBLEM };
  }
  return readRelay(text);
}

/** True when the author is exactly the configured relay App: login, user ID, App ID and type Bot all match. */
export function isRelayApp(relay, { login, type, userId, appId }) {
  return Boolean(relay) && login === relay.login && type === "Bot" && userId === relay.userId && appId === relay.appId;
}

// Characters a reader can't see: soft hyphen, zero-width and joiner marks, bidirectional controls, word joiners, BOM.
const INVISIBLE = /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/;

/** True when GitHub would hide part of the body: an HTML comment or tag, a link reference definition, or an invisible
 * character. Code spans and fenced code show their text as written, so their contents are not checked for tags. */
export function hiddenMarkdown(body) {
  if (typeof body !== "string" || INVISIBLE.test(body)) return true;
  let fence = null;
  const shown = [];
  for (const line of body.split(/\r\n?|\n/)) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
      continue;
    }
    if (mark) {
      fence = mark;
      continue;
    }
    shown.push(line.replace(/`[^`]*`/g, ""));
  }
  const text = shown.join("\n");
  return /<!--|<\/?[A-Za-z][^>]*>/.test(text) || /^ {0,3}\[[^\]\n]+\]:/m.test(text);
}
