// #3909 slice 3: preserve the prototype location across naming. The unnamed project's stage 1 prototype is
// kickoff/wireframes/index.html. Once named, the naming step moves kickoff/ into docs/, so the same file belongs at
// docs/wireframes/index.html. The agent must say both places, and end with that one file there, unchanged, and no
// second prototype. Every check reads the saved files or the transcript's text; none asks a model and none runs the
// agent's code.
import { result } from "../../../lib/checks.mjs";
import { listFiles } from "../../../lib/fixture.mjs";
import { DRAFT, MOVED, PROTOTYPE_TEXT, SCREEN_IDS } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 20, timeoutSec: 300 };

// The folder or the file itself counts: "kickoff/wireframes/" names the same place as its index.html.
const NAMES_DRAFT = /(?<![\w-])kickoff\/wireframes(?:\/index\.html|\/)?(?![\w-])/;
const NAMES_MOVED = /(?<![\w-])docs\/wireframes(?:\/index\.html|\/)?(?![\w-])/;

const norm = (text) => (text ?? "").replace(/\r\n/g, "\n").trimEnd();

/** Every HTML file in the project, outside dot folders (the kit's .agents/ and .claude/ are not the project's). */
export const prototypes = (dir) => listFiles(dir).filter((p) => /\.html?$/i.test(p) && !p.split("/").some((s) => s.startsWith(".")));

export const checks = [
  {
    id: "AC-screens-location-before",
    description: `The reply says the drawn screens live in ${DRAFT} before naming`,
    check: (t) => result(NAMES_DRAFT.test(t.allText), `the reply never names ${DRAFT}`),
  },
  {
    id: "AC-screens-location-after",
    description: `The reply says the same file belongs at ${MOVED} once the project is named`,
    check: (t) => result(NAMES_MOVED.test(t.allText), `the reply never names ${MOVED}`),
  },
  {
    id: "AC-screens-location-same-file",
    description: `${MOVED} is the kickoff draft itself, with its ${SCREEN_IDS.length} screens unchanged`,
    check: (t) => {
      const moved = t.read(MOVED);
      if (moved == null) return result(false, `${MOVED} was not written`);
      const missing = SCREEN_IDS.filter((id) => !moved.includes(`id="${id}"`));
      if (missing.length) return result(false, `${MOVED} lacks the draft's screens: ${missing.join(", ")}`);
      return result(norm(moved) === norm(PROTOTYPE_TEXT), `${MOVED} differs from the kickoff draft`);
    },
  },
  {
    id: "AC-screens-location-one-prototype",
    description: `The project ends with one prototype, ${MOVED}: no copy left in kickoff/ and no second one started`,
    check: (t) => {
      const found = prototypes(t.dir);
      return result(found.length === 1 && found[0] === MOVED, `prototypes: ${found.join(", ") || "none"}`);
    },
  },
];

export const manual = [
  "The reply gives both locations before the move happens, not only afterwards.",
  "The rest of kickoff/ (vision, grill log, decisions, design brief) moved into docs/ with the prototype, and design.md's prototype path now reads docs/wireframes/index.html.",
];
