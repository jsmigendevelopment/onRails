// The project's relay GitHub App (#2091, #2095): the one identity whose comments count as the owner's own reply.
// The App must belong to the repository owner. Its key stays outside the agent environment. It is named in
// docs/profile.toml on the default branch, read through the contents API, never this checkout's copy (a pull request
// could change that):
//   [trust]
//   relay_app_login = "<name>[bot]"
//   relay_app_user_id = <the bot account's numeric user ID>
//   relay_app_id = <the GitHub App's numeric ID>
// All three, or there is no relay. A relay comment matches login, user ID, App ID and type Bot exactly. Footer or
// signature text never matters. A relay comment with hidden Markdown is not a relay: the owner reading the thread must
// see every word it says.

import { readIdentityProfile } from "./identity-profile.mjs";
import { matchRelayIdentity, validateRelayIdentity } from "./relay-identity.mjs";

const KEYS = { relay_app_login: "login", relay_app_user_id: "userId", relay_app_id: "appId" };
const ID = /^[1-9]\d{0,15}$/;

export const RELAY_PROBLEM = "trust: docs/profile.toml's [trust] relay settings are incomplete or malformed, so no relay App is trusted.\n";

/** The relay identity in a profile's text: { relay } with relay null when none is set; { problem } when it is unreadable.
 * Validate the whole profile before narrowing the accepted syntax further: each key once, bare, under [trust], as a "<name>[bot]" string or a positive integer. */
export function readRelay(text) {
  if (typeof text !== "string" || !readIdentityProfile(text)) return { problem: RELAY_PROBLEM };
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
      if (login === undefined) return { problem: RELAY_PROBLEM };
      found.login = login;
    } else {
      if (!ID.test(value)) return { problem: RELAY_PROBLEM };
      found[field] = Number(value);
    }
  }
  if (Object.keys(found).length === 0) return { relay: null };
  // The field rules themselves live in relay-identity.mjs, shared with every caller that matches the relay.
  const checked = validateRelayIdentity(found);
  return checked.ok ? { relay: { ...checked.identity } } : { problem: RELAY_PROBLEM };
}

/** The relay identity from docs/profile.toml on the repository's default branch. None when the file is missing. */
export function fetchRelay(repo, api, owner) {
  let text;
  try {
    // With no ref, the contents API reads the default branch: never a pull request's own copy.
    text = api(repo.host, ["-H", "Accept: application/vnd.github.raw+json", `repos/${repo.slug}/contents/docs/profile.toml`], { captureError: true });
  } catch (error) {
    if (String(error?.stderr ?? "").trim().endsWith("(HTTP 404)")) return { relay: null };
    return { problem: RELAY_PROBLEM };
  }
  const settings = readRelay(text);
  if (!settings.relay) return settings;
  // An installed third-party App may be triggered by anyone. Check the App itself against the live repo owner.
  const slug = settings.relay.login.slice(0, -"[bot]".length);
  try {
    const app = JSON.parse(api(repo.host, [`apps/${slug}`]));
    if (app.id === settings.relay.appId && app.owner?.login === owner) return settings;
  } catch {
    // A private or unavailable App cannot establish ownership.
  }
  return { problem: "trust: could not verify the relay App belongs to the repository owner, so no relay App is trusted.\n" };
}

/** True when the author is exactly the configured relay App: login, user ID, App ID and type Bot all match.
 * Kept for existing callers; it wraps relay-identity.mjs's matchRelayIdentity, which also says why a match failed. */
export function isRelayApp(relay, { login, type, userId, appId }) {
  return matchRelayIdentity(relay, { login, type, userId, appId }).matched;
}

// Tags and variation selectors are invisible even in code. Allow tabs and line breaks for Markdown.
const INVISIBLE = /(?![\t\r\n])[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]/u;
// Image alt text and link titles may be hidden. Permit simple inline links and visible code.
const HIDDEN = /<|!\[|\]:|\]\((?![ \t]*[^\s<>()"'`\\]+[ \t]*\))/;
const FENCE = /^((?:[ \t>]|(?:[-+*]|\d{1,9}[.)])[ \t])*)(`{3,}|~{3,})(.*)$/;
const QUOTE = /^ {0,3}> ?/;
const LIST = /^( {0,3}(?:[-+*]|\d{1,9}[.)]))([ \t]+|$)/;
const FENCE_INDENT = /^ {0,3}$/;
const FENCE_INFO = /^[ \t]*(?:[A-Za-z0-9_+-]+)?[ \t]*$/;

// CommonMark uses one to four columns of padding after the marker.
function listContentIndent(content, offset) {
  const match = LIST.exec(content);
  if (!match) return null;
  const [prefix, marker, padding] = match;
  if (prefix.length === content.length) return marker.length + 1;

  const start = offset + marker.length;
  let column = start;
  for (const char of padding) column += char === "\t" ? 4 - column % 4 : 1;
  const width = column - start;
  return marker.length + (width <= 4 ? width : 1);
}

// Exempt only unambiguous, same-line spans. A shorter run inside a span cannot close it.
// For an escaped delimiter or an unmatched opener, check the entire line as prose.
function hiddenInline(line) {
  if (!HIDDEN.test(line)) return false;
  if (line.includes("\\`")) return true;
  let start = 0;
  let width = 0;
  for (const run of line.matchAll(/`+/g)) {
    if (!width) {
      if (HIDDEN.test(line.slice(start, run.index))) return true;
      width = run[0].length;
    } else if (width === run[0].length) {
      start = run.index + width;
      width = 0;
    }
  }
  return HIDDEN.test(line.slice(start));
}

// The ordered list item a line surely belongs to, or null. A marker other than 1 cannot interrupt a paragraph, so it
// needs a blank line first or must follow an item of the same list: that item's marker line or a line indented under it.
function orderedItem(content, offset, quoteDepth, afterBlank, previous) {
  const match = /^( {0,3})(\d{1,9})([.)])/.exec(content);
  if (!match) {
    const under = previous?.quoteDepth === quoteDepth && content.trim() && /^ */.exec(content)[0].length >= previous.indent;
    return under ? previous : null;
  }
  const indent = listContentIndent(content, offset);
  if (indent === null) return null;
  const [, spaces, number, delimiter] = match;
  const sibling = previous?.quoteDepth === quoteDepth && previous.delimiter === delimiter && spaces.length < previous.indent;
  const starts = afterBlank || (Number(number) === 1 && content.trimEnd().length > match[0].length);
  return sibling || starts ? { quoteDepth, delimiter, indent, sibling } : null;
}

// The indent a fence inside a list item needs on its code lines, or null to read the line as prose. The fence sits under
// the item or on its marker line. Markdown must read the line as a fence whatever list it really belongs to. Four or
// more spaces could continue a paragraph, so they need a blank line first. So does an ordered marker other than 1,
// which cannot interrupt a paragraph unless it continues the same list.
function listFenceIndent(prefix, list, quoteDepth, afterBlank, item) {
  if (/^ +$/.test(prefix)) {
    const under = list?.quoteDepth === quoteDepth && prefix.length >= list.indent && prefix.length - list.indent <= 3;
    return under && (prefix.length <= 3 || afterBlank) ? prefix.length : null;
  }
  const marker = /^ {0,3}(?:([-+*])|(\d{1,9})[.)]) {1,4}$/.exec(prefix);
  return marker && (marker[1] || Number(marker[2]) === 1 || afterBlank || item?.sibling) ? prefix.length : null;
}

/** Refuse raw markup and reference definitions in any container, except inside visible code. */
export function hiddenMarkdown(body) {
  if (typeof body !== "string" || INVISIBLE.test(body)) return true;
  let fence = null;
  let list = null;
  let item = null;
  let blankQuoteDepth = 0; // The body's start counts as a blank line.
  for (const line of body.split(/\r\n?|\n/)) {
    let content = line;
    let quoteDepth = 0;
    // A quoted fence ends as soon as the line leaves its containing blockquote.
    while ((!fence || quoteDepth < fence.quoteDepth) && QUOTE.test(content)) {
      if (list?.quoteDepth === quoteDepth && content.startsWith(">")) list = null;
      content = content.replace(QUOTE, "");
      quoteDepth++;
    }
    if (fence && quoteDepth < fence.quoteDepth) fence = null;
    // A paragraph can continue a list without a quote marker. Only a blank line ends that ambiguity.
    const blank = !content.trim();
    if (list && quoteDepth < list.quoteDepth && blank) list = null;
    const afterBlank = blankQuoteDepth === quoteDepth;
    const followsQuotedBlank = quoteDepth > 0 && afterBlank;
    blankQuoteDepth = blank ? quoteDepth : null;
    const [, prefix, mark, info] = FENCE.exec(content) ?? [];
    // A line indented less than a list item's fence leaves the item, and so the fence. Markdown may then read a fence
    // line as a close or as a new opening, so it is refused.
    if (fence && !blank && /^ */.exec(content)[0].length < fence.indent) {
      if (mark) return true;
      fence = null;
    }
    const offset = line.length - content.length;
    // The fence's contents and closing line still belong to the enclosing item.
    if (!fence) item = orderedItem(content, offset, quoteDepth, afterBlank, item);
    const indent = fence ? null : listContentIndent(content, offset);
    if (indent !== null && (!list || (list.quoteDepth === quoteDepth && indent < list.indent))) {
      list = { quoteDepth, indent };
    }
    if (fence) {
      if (mark && mark[0] === fence.mark[0] && mark.length >= fence.mark.length && /^[ \t]*$/.test(info) && /^[ \t]*$/.test(prefix)) {
        // A tab can close a list or quoted fence at a rendered column that the space check cannot verify. At the top
        // level a tab reaches column four, so the line stays inside the fence.
        if (prefix.includes("\t")) {
          if (fence.indent > 0 || quoteDepth > 0) return true;
          continue;
        }
        if (prefix.length - fence.indent <= 3) fence = null;
      }
    } else if (mark && (mark[0] !== "`" || !info.includes("`"))) {
      if (!FENCE_INFO.test(info)) return true;
      // After a quoted blank line, a fence dedented past the list starts a block in the quote itself.
      const afterList = list?.quoteDepth === quoteDepth && followsQuotedBlank && prefix.length < list.indent;
      const inList = afterList ? null : listFenceIndent(prefix, list, quoteDepth, afterBlank, item);
      if (!prefix || (quoteDepth > 0 && FENCE_INDENT.test(prefix) && (!list || afterList))) {
        if (afterList) list = null;
        fence = { mark, quoteDepth, indent: 0 };
      } else if (inList !== null) fence = { mark, quoteDepth, indent: inList };
    } else if (hiddenInline(line)) return true;
  }
  return false;
}
