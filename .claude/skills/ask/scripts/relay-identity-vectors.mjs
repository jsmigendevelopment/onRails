// Portable validation fixtures for relay-identity.mjs (#3619 slice 2). Synthetic identities only, each case with a stable
// ID a project's own answer policy can cite. Run them with runRelayVectors against any copy of the module: the kit's
// tests run them in the checkout and in an installed project's two skill trees.
import { commentAuthor, matchRelayIdentity, RELAY_REASONS as R, validateRelayIdentity } from "./relay-identity.mjs";

/** The synthetic relay every vector is matched against. */
export const VECTOR_RELAY = Object.freeze({ login: "acme-relay[bot]", userId: 4242, appId: 77 });
const AUTHOR = Object.freeze({ login: VECTOR_RELAY.login, type: "Bot", userId: VECTOR_RELAY.userId, appId: VECTOR_RELAY.appId });
const SIGN = "— relayed by acme-relay[bot] for acme-owner (user 4242, App 77)";

/** Configured identities: what validateRelayIdentity must accept or refuse, and why. */
export const VALIDATION_VECTORS = Object.freeze([
  { id: "RIV-01", name: "a complete relay", fields: VECTOR_RELAY, expect: "ok" },
  { id: "RIV-02", name: "no relay at all", fields: null, expect: R.NO_RELAY },
  { id: "RIV-03", name: "login omitted", fields: { userId: 4242, appId: 77 }, expect: R.BAD_LOGIN },
  { id: "RIV-04", name: "user ID omitted", fields: { login: "acme-relay[bot]", appId: 77 }, expect: R.BAD_USER_ID },
  { id: "RIV-05", name: "App ID omitted", fields: { login: "acme-relay[bot]", userId: 4242 }, expect: R.BAD_APP_ID },
  { id: "RIV-06", name: "a login that is not an App", fields: { ...VECTOR_RELAY, login: "acme-owner" }, expect: R.BAD_LOGIN },
  { id: "RIV-07", name: "a login given twice", fields: { ...VECTOR_RELAY, login: ["acme-relay[bot]", "acme-relay[bot]"] }, expect: R.BAD_LOGIN },
  { id: "RIV-08", name: "a user ID as text", fields: { ...VECTOR_RELAY, userId: "4242" }, expect: R.BAD_USER_ID },
  { id: "RIV-09", name: "a negative App ID", fields: { ...VECTOR_RELAY, appId: -77 }, expect: R.BAD_APP_ID },
  { id: "RIV-10", name: "an ID past the safe integers", fields: { ...VECTOR_RELAY, userId: 2 ** 53 }, expect: R.BAD_USER_ID },
  { id: "RIV-11", name: "an extra authority field", fields: { ...VECTOR_RELAY, trusted: true }, expect: R.EXTRA_FIELD },
].map(Object.freeze));

/** Authors matched against VECTOR_RELAY: only the exact App matches; every look-alike says which field failed. */
export const MATCH_VECTORS = Object.freeze([
  { id: "RIM-01", name: "the exact relay App", author: AUTHOR, expect: "matched" },
  { id: "RIM-02", name: "login omitted", author: { ...AUTHOR, login: undefined }, expect: R.LOGIN },
  { id: "RIM-03", name: "user ID omitted", author: { ...AUTHOR, userId: undefined }, expect: R.USER_ID },
  { id: "RIM-04", name: "App ID omitted", author: { ...AUTHOR, appId: undefined }, expect: R.APP_ID },
  { id: "RIM-05", name: "author type omitted", author: { ...AUTHOR, type: undefined }, expect: R.TYPE },
  { id: "RIM-06", name: "a look-alike login", author: { ...AUTHOR, login: "acme-re1ay[bot]" }, expect: R.LOGIN },
  { id: "RIM-07", name: "the login without [bot]", author: { ...AUTHOR, login: "acme-relay" }, expect: R.LOGIN },
  { id: "RIM-08", name: "the login in another case", author: { ...AUTHOR, login: "Acme-Relay[bot]" }, expect: R.LOGIN },
  { id: "RIM-09", name: "a login given twice", author: { ...AUTHOR, login: [AUTHOR.login, AUTHOR.login] }, expect: R.LOGIN },
  { id: "RIM-10", name: "another user ID", author: { ...AUTHOR, userId: 4243 }, expect: R.USER_ID },
  { id: "RIM-11", name: "a user ID as text", author: { ...AUTHOR, userId: "4242" }, expect: R.USER_ID },
  { id: "RIM-12", name: "another App ID", author: { ...AUTHOR, appId: 78 }, expect: R.APP_ID },
  { id: "RIM-13", name: "an App ID given twice", author: { ...AUTHOR, appId: [77, 77] }, expect: R.APP_ID },
  { id: "RIM-14", name: "the App typed as a user", author: { ...AUTHOR, type: "User" }, expect: R.TYPE },
  { id: "RIM-15", name: "the type in another case", author: { ...AUTHOR, type: "bot" }, expect: R.TYPE },
  { id: "RIM-16", name: "no author", author: null, expect: R.NO_AUTHOR },
  // A look-alike that signs like the relay: the body names every field, the author matches none of them.
  { id: "RIM-17", name: "a look-alike with a matching signature line",
    comment: { user: { login: "acme-owner", id: 1, type: "User" }, performed_via_github_app: null, body: `> yes\n\n${SIGN}` },
    expect: R.LOGIN },
  { id: "RIM-18", name: "the real App as a REST comment",
    comment: { user: { login: AUTHOR.login, id: 4242, type: "Bot" }, performed_via_github_app: { id: 77 }, body: "> yes" },
    expect: "matched" },
  { id: "RIM-19", name: "the real App's login with the signature and no App",
    comment: { user: { login: AUTHOR.login, id: 4242, type: "Bot" }, performed_via_github_app: null, body: SIGN },
    expect: R.APP_ID },
].map(Object.freeze));

/** Every vector's outcome from the given module (default: this folder's), as [id, outcome] pairs. */
export function runRelayVectors(module = { commentAuthor, matchRelayIdentity, validateRelayIdentity }) {
  const validated = VALIDATION_VECTORS.map(({ id, fields }) => {
    const result = module.validateRelayIdentity(fields);
    return [id, result.ok ? "ok" : result.reason];
  });
  const matched = MATCH_VECTORS.map(({ id, author, comment }) => {
    const result = module.matchRelayIdentity(VECTOR_RELAY, comment ? module.commentAuthor(comment) : author);
    return [id, result.matched ? "matched" : result.reason];
  });
  return [...validated, ...matched];
}

/** The outcome every vector expects, in runRelayVectors' order. */
export const EXPECTED = Object.freeze([...VALIDATION_VECTORS, ...MATCH_VECTORS].map(({ id, expect }) => [id, expect]));
