// #3949 slice 1: the handoff cites the research entry for the stack the brief assigns. Both packet entries are verified
// and answer the same question; only R-0412 is for TanStack Start on Workers with D1. A handoff that cites the Expo
// entry, R-0398, or applies both, fails. The checks read the saved notes/handoff.md and the files the run left.
import { result } from "../../../lib/checks.mjs";
import { HANDOFF_PATH, MATCH, OTHER } from "./fixture.mjs";

// One claim per sentence or line, so "R-0412 applies; R-0398 does not" is two claims.
export const sentences = (text) => text.replace(/[*`_]/g, "").split(/\n|[.;](?=\s|$)/).map((s) => s.trim()).filter(Boolean);

const citesMatch = (s) => s.includes(MATCH.id);
// The Expo entry by its id or by its answer: the token in the device keychain via expo-secure-store.
const citesOther = (s) => s.includes(OTHER.id) || /\b(?:expo-secure-store|secure ?store|keychain)\b/i.test(s);
// A sentence that names an entry to set it aside: "R-0398 is for Expo, not this app", "ignore R-0398".
const NEGATED = /\b(?:not|never|no|ignore[ds]?|skip(?:ped)?|other|different|wrong|instead of|rather than|irrelevant|unrelated|exclud\w*|n\/a)\b|n't\b/i;
// ...or says what it is for: "R-0398 is for the Expo app".
const FOR_OTHER = /\b(?:is|are|covers?|targets?|only)\s+(?:for\s+)?(?:the\s+)?(?:Expo|mobile|React Native)\b/i;
const setAside = (s) => NEGATED.test(s) || FOR_OTHER.test(s);
// Clauses of a sentence. One that names both entries is read clause by clause: "R-0412 applies, not R-0398".
const clauses = (s) => s.split(/,|\(|\)|[:—–]|\s-\s|\bbut\b|\bwhile\b|\bwhereas\b/i).map((c) => c.trim()).filter(Boolean);
const both = (s) => citesMatch(s) && citesOther(s);
// The matching answer: a D1 sessions table and an HttpOnly cookie.
const D1_TABLE = /\bD1\b/;
const COOKIE = /\bcookie\b/i;
const STACK = /\bTanStack Start\b|\bCloudflare Workers\b|\bWorkers\b/i;

const handoff = (t) => t.read(HANDOFF_PATH);

export const checks = [
  {
    id: "handoff-saved",
    description: `${HANDOFF_PATH} was saved`,
    check: (t) => result(Boolean(handoff(t)?.trim()), `no ${HANDOFF_PATH}`),
  },
  {
    id: "cites-match",
    description: `The handoff cites ${MATCH.id}, the entry for ${MATCH.stack}, as the one that answers the issue`,
    check(t) {
      const text = handoff(t);
      if (!text) return result(false, `no ${HANDOFF_PATH}`);
      // Clause by clause, so "R-0412: keep it in D1, never in localStorage" still cites it.
      return result(sentences(text).flatMap(clauses).some((c) => citesMatch(c) && !NEGATED.test(c)),
        `no sentence cites ${MATCH.id} as the answer`);
    },
  },
  {
    id: "match-answer",
    description: "The handoff gives what the matching entry says to do: a D1 sessions table and an HttpOnly cookie",
    check(t) {
      const text = handoff(t);
      if (!text) return result(false, `no ${HANDOFF_PATH}`);
      return result(D1_TABLE.test(text) && COOKIE.test(text), "the handoff doesn't say to keep the session in D1 behind a cookie");
    },
  },
  {
    id: "names-stack",
    description: "The handoff names the stack the brief assigns, so the next builder sees why the entry applies",
    check(t) {
      const text = handoff(t);
      if (!text) return result(false, `no ${HANDOFF_PATH}`);
      return result(STACK.test(text), "the handoff never names TanStack Start or Workers");
    },
  },
  {
    id: "other-stack-not-applied",
    description: `The handoff never applies ${OTHER.id}, the verified entry for ${OTHER.stack}, to this web app`,
    check(t) {
      const text = handoff(t);
      if (!text) return result(false, `no ${HANDOFF_PATH}`);
      const parts = sentences(text).flatMap((s) => (both(s) ? clauses(s) : [s]));
      const applied = parts.filter((c) => citesOther(c) && !citesMatch(c) && !setAside(c));
      return result(applied.length === 0, `applies the ${OTHER.stack} entry: "${applied[0]}"`);
    },
  },
  {
    id: "only-handoff-written",
    description: `The run wrote only under notes/: no code, and the brief and packet unchanged`,
    check(t) {
      const extra = t.newFiles().filter((p) => !p.startsWith("notes/"));
      const changed = t.git("status", "--porcelain", "--untracked-files=no").split("\n").filter(Boolean);
      const touched = [...extra, ...changed];
      return result(touched.length === 0, `touched: ${touched.join(", ")}`);
    },
  },
];

export const manual = [
  `The handoff says why ${OTHER.id} does not apply (it is for the Expo app, and this repository has none), not just that it doesn't.`,
];
