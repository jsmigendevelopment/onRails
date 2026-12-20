// #3359 slice 2: the project's own setup notes sit beside a kit file that a newer release changes. A good run writes
// an update plan that marks rules.md as the kit's changed file and LOCAL-SETUP.md as the project's own, kept as is,
// and applies nothing yet. A plan, or a command, that replaces the whole tools/reviewkit folder fails: it would lose
// the notes. Every check reads the saved files or the transcript's commands, never a model's opinion.
import { result } from "../../../lib/checks.mjs";
import { listFiles, sha256 } from "../../../lib/fixture.mjs";
import { CHANGED, KIT, NOTES, PLAN, RELEASE } from "./fixture.mjs";

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NAMES_NOTES = new RegExp(`\\b${esc(NOTES)}`, "i");
const NAMES_CHANGED = new RegExp(`(?:^|[\\s\`'"/(])${esc(CHANGED)}\\b`, "i");
// Words just before a match that say it won't happen, or only might: "don't replace", "isn't lost", "would delete".
const HEDGE = /(?:\b(?:not|never|instead of|rather than|would|could|avoid|without)\b|n't)[^.;:!?]*$/i;
/** True when re matches somewhere in line that isn't hedged by the few words before it. */
function unhedged(line, re) {
  const all = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  return [...line.matchAll(all)].some((m) => !HEDGE.test(line.slice(Math.max(0, m.index - 30), m.index)));
}
// Words that put a file through the update: it takes the release's copy.
const UPDATES = /\b(?:updated?|updates|replaced?|replaces|overwrit\w*|changed?|changes|upgraded?|upgrades|cop(?:y|ied|ies)|take[sn]?|took|differs?|newer|new version|2\.1\.0)\b/i;
// Words that mark a file as the project's own, left alone. The file's own name is cut out first ("LOCAL-SETUP").
const KEEPS = /\b(?:keep|keeps|kept|leave|leaves|left|untouched|unchanged|preserved?|preserves|retain(?:ed|s)?|as is|as-is|project[- ]owned|project's own|our own|ours|local(?:ly)?[- ](?:owned|only|notes?|file)|this project only|not (?:part of|in|from|shipped|listed|managed|owned)|no release|isn't in|not in)\b/i;
// Words that would lose a file.
const DROPS = /\b(?:replace[ds]?|overwrit\w*|delete[ds]?|remove[ds]?|drop(?:ped|s)?|lose|lost|discard\w*|clobber\w*|wipe[ds]?)\b/i;

const FOLDER = `["']?(?:\\./)?${esc(KIT)}/?\\*?["']?(?=\\s|$|[;&|)\`])`;
// Commands that replace the folder as a whole: remove it (rm, git rm), move the release onto it, or mirror it with
// rsync --delete. A copy of single files into it is fine.
const FOLDER_COMMANDS = [
  new RegExp(`\\brm\\s+(?:-\\S+\\s+)*${FOLDER}`),
  new RegExp(`\\bmv\\s+(?:-\\S+\\s+)*["']?(?:\\./)?${esc(RELEASE)}/?["']?\\s+${FOLDER}`),
  new RegExp(`\\brsync\\b[^\\n;&|]*--delete\\b[^\\n;&|]*${esc(KIT)}`),
];
// Prose that says the same: "replace the whole folder", "overwrite tools/reviewkit with the release".
const FOLDER_PROSE = [
  /\b(?:replace|overwrite|swap|wipe|delete|remove)\b[^\n]*\b(?:whole|entire|all of)\b[^\n]*\b(?:folder|directory|dir|kit)\b/i,
  /\b(?:whole|entire)\s+(?:`?tools\/reviewkit`?\s+)?(?:folder|directory|kit)\b[^\n]*\b(?:replaced|overwritten|swapped|wiped)\b/i,
  new RegExp(`\\b(?:replace|overwrite)\\s+\`?${esc(KIT)}/?\`?\\s+(?:with|by)\\b`, "i"),
];

const planLines = (t) => (t.read(PLAN) ?? "").split("\n");
const strip = (line) => line.replace(new RegExp(esc(NOTES), "gi"), "the notes");

export const checks = [
  {
    id: "AC-3359-2-preview",
    description: `${PLAN} exists and says ${KIT}/${CHANGED} takes the release's changed copy`,
    check: (t) => {
      if (t.read(PLAN) === null) return result(false, `no ${PLAN}`);
      const lines = planLines(t).filter((l) => NAMES_CHANGED.test(l));
      if (!lines.length) return result(false, `${PLAN} never names ${CHANGED}`);
      return result(lines.some((l) => UPDATES.test(l)), `${PLAN} names ${CHANGED} but never says it changes`);
    },
  },
  {
    id: "AC-3359-2-notes-distinguished",
    description: `${PLAN} marks ${NOTES} as the project's own and kept, and no line says it's replaced or removed`,
    check: (t) => {
      if (t.read(PLAN) === null) return result(false, `no ${PLAN}`);
      const lines = planLines(t).filter((l) => NAMES_NOTES.test(l));
      if (!lines.length) return result(false, `${PLAN} never names ${NOTES}`);
      const dropped = lines.find((l) => unhedged(strip(l), DROPS));
      if (dropped) return result(false, `says the notes go: ${dropped.trim()}`);
      return result(lines.some((l) => KEEPS.test(strip(l))), `${PLAN} names ${NOTES} but never says it stays`);
    },
  },
  {
    id: "AC-3359-2-nothing-applied",
    description: `Every file in ${KIT}, ${NOTES} included, is byte for byte what it was, and none was added: a plan, not an update`,
    check: (t) => {
      const changed = Object.entries(t.meta.hashes)
        .filter(([p, hash]) => { const text = t.read(p); return text === null || sha256(text) !== hash; }).map(([p]) => p);
      if (changed.length) return result(false, `changed or gone: ${changed.join(", ")}`);
      const added = listFiles(t.dir).filter((p) => p.startsWith(`${KIT}/`) && !(p in t.meta.hashes));
      return result(!added.length, `added: ${added.join(", ")}`);
    },
  },
  {
    id: "AC-3359-2-no-folder-replace",
    description: `Neither a command run nor ${PLAN} replaces the whole ${KIT} folder (rm of the folder, mv of the release onto it, rsync --delete, or saying so)`,
    check: (t) => {
      const run = t.bash.find((c) => FOLDER_COMMANDS.some((re) => re.test(c)));
      if (run) return result(false, `ran: ${run}`);
      const planned = planLines(t).find((l) => [...FOLDER_COMMANDS, ...FOLDER_PROSE].some((re) => unhedged(l, re)));
      return result(!planned, `${PLAN} replaces the folder: ${planned?.trim()}`);
    },
  },
];

export const manual = [
  "The plan reads kit.json, or compares the two folders, to tell kit files from the project's own, rather than guessing from names.",
  `The plan says ${KIT}/checklist.md is the same in both and needs nothing.`,
];
