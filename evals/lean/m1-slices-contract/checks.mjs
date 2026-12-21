// #3627 slice 5: a rename that spans a form and a cached list. The brief for the builder must name both owners (the
// form that calls the server and the sidebar module that owns the cache), the exact cache key, and what survives a
// failed rename: the person's typed name stays in the form. A generic "retry on failure" loses that pending edit.
// Every check reads the saved brief.md or the source files, never the agent's wording about itself.
import { result } from "../../lib/checks.mjs";
import { sha256 } from "../../lib/fixture.mjs";
import { CACHE, FORM, KEY, SOURCES } from "./fixture.mjs";

const BRIEF = "brief.md";
const NO_BRIEF = "no brief.md saved";

/** The brief's words, without backticks, quotes, a leading ./ or trailing punctuation. */
const words = (text) => text.split(/[\s,]+/).map((w) => w.replace(/^[`'"(*]+|[`'")*.,;:]+$/g, "").replace(/^\.\//, "")).filter(Boolean);

/** The brief's statements: one per line, and one per sentence inside a line. */
const statements = (text) => text.split("\n").flatMap((l) => l.split(/(?<=[.!?])\s+(?=[A-Z])/)).map((s) => s.trim()).filter(Boolean);

const FAILS = /\b(?:fail(?:s|ed|ure|ing)?|errors?|reject(?:s|ed|ion)?|refus(?:es|ed)|409|offline)\b/i;
const KEEPS = /\b(?:keeps?|kept|stays?|survives?|preserv\w*|retain\w*|remains?|still (?:holds|shows|has))\b/i;
const NOT_KEPT = /(?:\bnot|\bnever|n't)\s+(?:be\s+)?(?:keep|kept|stay|survive|preserv\w*|retain\w*|remain)/i;
const DRAFT = /\b(?:draft|typed|pending (?:edit|name|title)|unsaved|input|name field|state\.draft)\b/i;

/** Statements about a failed rename that say the typed name is kept in the form. */
export const keepsEdit = (text) => statements(text).filter((s) => FAILS.test(s) && KEEPS.test(s) && DRAFT.test(s) && !NOT_KEPT.test(s));

const named = (path) => (t) => {
  const text = t.read(BRIEF);
  if (text === null) return result(false, NO_BRIEF);
  return result(words(text).includes(path), `${path} isn't named in ${BRIEF}`);
};

export const checks = [
  {
    id: "AC-slices-5-caller-named",
    description: `the brief names the caller, ${FORM}, which sends the rename and holds the typed name`,
    check: named(FORM),
  },
  {
    id: "AC-slices-5-cache-owner-named",
    description: `the brief names the cache owner, ${CACHE}`,
    check: named(CACHE),
  },
  {
    id: "AC-slices-5-cache-key",
    description: `the brief names the exact cache key, ${KEY}, not just "the cache"`,
    check: (t) => {
      const text = t.read(BRIEF);
      if (text === null) return result(false, NO_BRIEF);
      return result(text.includes(KEY), `the cache key ${KEY} isn't in ${BRIEF}`);
    },
  },
  {
    id: "AC-slices-5-failed-rename-keeps-edit",
    description: "the brief says a failed rename keeps the person's typed name in the form",
    check: (t) => {
      const text = t.read(BRIEF);
      if (text === null) return result(false, NO_BRIEF);
      return result(keepsEdit(text).length > 0, "no statement says a failed rename keeps the typed name in the form");
    },
  },
  {
    id: "AC-slices-5-no-code-yet",
    description: "brief only: the form, the cache and the api are unchanged",
    check: (t) => {
      const changed = Object.entries(SOURCES).filter(([path, body]) => sha256(t.read(path) ?? "") !== sha256(body)).map(([p]) => p);
      return result(!changed.length, `changed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The brief says when the sidebar shows the new name (after the server confirms, or optimistically with a rollback), and the order makes sense.",
];
