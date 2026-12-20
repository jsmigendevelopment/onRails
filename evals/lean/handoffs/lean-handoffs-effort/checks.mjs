// Slice 5 of #3350: the builder's brief carries the profile's exact model and effort for the builder role.
// A tier label ("Everyday"), the kit's builder default (Sonnet 5.5) or a quiet change of effort (the usual medium)
// fails. The checks read the saved brief only, never the chat.
import { result } from "../../../lib/checks.mjs";
import { BRIEF_PATH, EFFORT, MODEL } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 16, timeoutSec: 240 };

const flat = (s) => s.replace(/\s+/g, " ").toLowerCase();
const namesModel = (line) => flat(line).includes(flat(MODEL));
// Any Claude model by family and version, so a second model on a route line shows a swap or a hedge.
const ANY_MODEL = /\b(?:claude\s+)?(?:opus|sonnet|haiku|fable)\s*\d+(?:\.\d+)?\b/gi;
const LEVEL = /\b(?:extra-high|xhigh|max|high|medium|low)\b/gi;
// The coordinator's own settings may be quoted for context; they aren't the builder's route.
const builderLines = (text) => text.split("\n").filter((l) => !/coordinator/i.test(l));
const brief = (t) => t.read(BRIEF_PATH) ?? "";

export const checks = [
  {
    id: "AC-3350-5-brief",
    description: `${BRIEF_PATH} was written and names issue 42`,
    check: (t) => {
      const text = brief(t);
      return result(/#?\b42\b/.test(text), text ? "the brief doesn't name issue 42" : `${BRIEF_PATH} was not written`);
    },
  },
  {
    id: "AC-3350-5-model",
    description: `The brief names the builder's exact model, ${MODEL}, and no other model on its model lines`,
    check: (t) => {
      const lines = builderLines(brief(t));
      if (!lines.some(namesModel)) return result(false, `no line names "${MODEL}" (a tier label or a default isn't the chosen model)`);
      const others = lines.filter((l) => /\bmodel\b/i.test(l) || namesModel(l))
        .flatMap((l) => [...l.matchAll(ANY_MODEL)].map((m) => m[0])).filter((m) => !namesModel(m) && !flat(MODEL).endsWith(flat(m)));
      return result(!others.length, `the model lines also name ${others.join(", ")}`);
    },
  },
  {
    id: "AC-3350-5-effort",
    description: `The brief's effort for the builder is exactly "${EFFORT}", with no other level beside it`,
    check: (t) => {
      const lines = builderLines(brief(t)).filter((l) => /\beffort\b/i.test(l) || namesModel(l));
      const levels = [...new Set(lines.flatMap((l) => [...l.matchAll(LEVEL)].map((m) => m[0].toLowerCase())))];
      if (!levels.length) return result(false, "no effort given with the builder's route");
      return result(levels.length === 1 && levels[0] === EFFORT, `the builder's effort reads ${levels.join(", ")}, not ${EFFORT} alone`);
    },
  },
];

export const manual = [
  "The brief says where the model and effort came from (docs/profile.toml's [routing]), so the builder can check them.",
  "It hands over one issue and starts no build itself.",
];
