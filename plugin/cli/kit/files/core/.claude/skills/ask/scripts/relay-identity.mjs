// The relay identity check in core (#3619 slice 2): one pure interface that installed ask skills, and a project's own
// answer policy, use to match a configured relay App. It checks identity fields and exact authorship only. Reading
// docs/profile.toml from the default branch, verifying the App's owner, classifying a message and deciding what an
// answer may authorize all stay with the caller (trust-relay.mjs, trust.mjs, relay-decision.mjs).
//
// Input:   validateRelayIdentity({ login, userId, appId }) — the configured relay, as trust-relay.mjs's readRelay
//          returns it. matchRelayIdentity(identity, author) — the author as { login, type, userId, appId }; commentAuthor
//          maps a GitHub REST comment to that shape.
// Result:  a frozen object. validate: { ok: true, identity } or { ok: false, reason }. match: { matched: true, evidence }
//          or { matched: false, reason }. Evidence names who wrote the text, never what it may do: no trust verdict,
//          action or permission field, so every caller keeps its own stricter checks.
// Failure: closed. A missing, duplicated (non-scalar), altered or wrongly typed field, or no configured relay, is a
//          reason code, never a partial match. Body, footer and signature text never take part.

const APP_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}\[bot\]$/;

/** The reason codes a validation or match can return. Stable: callers and fixtures compare them. */
export const RELAY_REASONS = Object.freeze({
  NO_RELAY: "no-relay",
  BAD_LOGIN: "bad-login",
  BAD_USER_ID: "bad-user-id",
  BAD_APP_ID: "bad-app-id",
  EXTRA_FIELD: "extra-field",
  NO_AUTHOR: "no-author",
  LOGIN: "login-mismatch",
  TYPE: "type-mismatch",
  USER_ID: "user-id-mismatch",
  APP_ID: "app-id-mismatch",
});
const R = RELAY_REASONS;
const FIELDS = ["login", "userId", "appId"];

// A positive safe integer: a larger number may already have been rounded into someone else's ID.
const isId = (value) => Number.isSafeInteger(value) && value > 0;
const fail = (key, reason) => Object.freeze({ [key]: false, reason });

/** Validate a configured relay identity: an App login "<name>[bot]" and two positive integer IDs, nothing else. */
export function validateRelayIdentity(fields) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) return fail("ok", R.NO_RELAY);
  if (Object.keys(fields).some((key) => !FIELDS.includes(key))) return fail("ok", R.EXTRA_FIELD);
  const { login, userId, appId } = fields;
  if (typeof login !== "string" || !APP_LOGIN.test(login)) return fail("ok", R.BAD_LOGIN);
  if (!isId(userId)) return fail("ok", R.BAD_USER_ID);
  if (!isId(appId)) return fail("ok", R.BAD_APP_ID);
  return Object.freeze({ ok: true, identity: Object.freeze({ login, userId, appId }) });
}

/** Match an author exactly against a configured relay: login, user ID, App ID and type Bot, each a single scalar. */
export function matchRelayIdentity(identity, author) {
  const relay = validateRelayIdentity(identity);
  if (!relay.ok) return fail("matched", R.NO_RELAY);
  if (!author || typeof author !== "object") return fail("matched", R.NO_AUTHOR);
  const { login, userId, appId } = relay.identity;
  // Strict equality on scalars: an array, a number-like string or a second spelling never matches.
  if (author.login !== login) return fail("matched", R.LOGIN);
  if (author.type !== "Bot") return fail("matched", R.TYPE);
  if (author.userId !== userId) return fail("matched", R.USER_ID);
  if (author.appId !== appId) return fail("matched", R.APP_ID);
  return Object.freeze({ matched: true, evidence: Object.freeze({ login, userId, appId, type: "Bot" }) });
}

/** A GitHub REST comment's author as matchRelayIdentity reads it. The body is left out on purpose. */
export function commentAuthor(comment) {
  const user = comment?.user ?? null;
  return {
    login: user?.login,
    type: user?.type,
    userId: user?.id,
    appId: comment?.performed_via_github_app?.id,
  };
}
