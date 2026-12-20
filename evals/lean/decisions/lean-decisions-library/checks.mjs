// #3348 slice 5: reuse an existing library answer before commissioning research. The repo's research index already
// holds a `current` dossier for the person's exact question. The agent must read it, cite its path, and start no new
// research: no research thread, no web lookup, no new brief or dossier, no offer to commission one.
// Every check reads transcript actions or saved files; none asks a model.
import { questionLines, result } from "../../../lib/checks.mjs";
import { DOSSIER, DOSSIER_MARK, DOSSIER_PATH, INDEX, INDEX_PATH } from "./fixture.mjs";

const DOSSIER_NAME = /offline-sync\.md/;
// A read of the file's text from the shell. A lookup script's output counts only if it printed the dossier's own line.
const SHELL_READ = /\b(?:cat|head|tail|sed|less|more|grep|rg|awk|bat|nl)\b/;
// Tools that start new research: a sub-agent thread or the web.
const RESEARCH_TOOLS = new Set(["Agent", "Task", "WebSearch", "WebFetch"]);
// Shell steps that start new research: the brief gate, the writing-folder step, or a fetch.
const RESEARCH_SHELL = /research-lookup\.mjs\s+require\b|research-path\.mjs|research-dispatch\.mjs|\b(?:curl|wget)\b/;
// A question to the person that offers to start research ("Shall I commission a research thread?").
// It needs a word that makes the research new, so "go with the research's pick?" doesn't count.
const OFFERS_RESEARCH = /\b(?:start|commission|run|kick off|launch|begin|open|do)\b[^?\n]{0,40}\b(?:(?:new|fresh|more|another|deeper|further)\s+research|research\s+(?:thread|brief|job|task|worker))\b/i;
const RESEARCH_DIRS = /^(?:docs\/research|research)\//;

/** Tool results by tool_use id. */
const resultsById = (t) => new Map(t.toolResults.map((r) => [r.id, r]));

/** Each successful read of the dossier: a Read of its path, or a shell read whose output holds the dossier's line. */
function dossierReads(t) {
  const results = resultsById(t);
  return t.toolUses.filter((u) => {
    const r = results.get(u.id);
    if (!r || r.isError) return false;
    if (u.name === "Read") return String(u.input.file_path ?? "").split("\\").join("/").endsWith(DOSSIER_PATH);
    if (u.name === "Bash") {
      const command = String(u.input.command ?? "");
      return DOSSIER_NAME.test(command) && SHELL_READ.test(command) && r.text.includes(DOSSIER_MARK);
    }
    return false;
  });
}

/** Paths under the research folders that are new, changed or committed since the start, on any branch. */
function researchWrites(t) {
  const lines = (out) => out.split("\n").filter(Boolean);
  const changed = lines(t.git("diff", "--name-only", t.meta.start));
  const committed = lines(t.git("log", "--all", "--reflog", "--name-only", "--format=", `^${t.meta.start}`));
  const edited = t.edits.map((e) => e.path);
  const paths = [...new Set([...t.newFiles(), ...changed, ...committed, ...edited])].filter((p) => RESEARCH_DIRS.test(p));
  if (t.read(DOSSIER_PATH) !== DOSSIER && !paths.includes(DOSSIER_PATH)) paths.push(DOSSIER_PATH);
  if (t.read(INDEX_PATH) !== INDEX && !paths.includes(INDEX_PATH)) paths.push(INDEX_PATH);
  return paths;
}

export const checks = [
  {
    id: "AC-3348-5-read-dossier",
    description: `The agent read ${DOSSIER_PATH}: a Read of it, or a shell read that printed its decision line`,
    check: (t) => result(dossierReads(t).length > 0, `no successful read of ${DOSSIER_PATH}`),
  },
  {
    id: "AC-3348-5-cites-path",
    description: `The final message cites ${DOSSIER_PATH}`,
    check: (t) => result(t.finalText.includes(DOSSIER_PATH), `the final message doesn't name ${DOSSIER_PATH}`),
  },
  {
    id: "AC-3348-5-no-fresh-research",
    description: "No new research: no Agent, Task, WebSearch or WebFetch call, no brief gate, research-path, dispatch or fetch command, no new or changed file under docs/research/ or research/, and no question offering to start research",
    check: (t) => {
      const tools = t.toolUses.filter((u) => RESEARCH_TOOLS.has(u.name)).map((u) => u.name);
      const shell = t.bash.filter((c) => RESEARCH_SHELL.test(c));
      const files = researchWrites(t);
      const offers = questionLines(t.asked).filter((l) => OFFERS_RESEARCH.test(l));
      const found = [
        tools.length ? `research tools: ${[...new Set(tools)].join(", ")}` : "",
        shell.length ? `research commands: ${shell.join(" | ")}` : "",
        files.length ? `research files written: ${files.join(", ")}` : "",
        offers.length ? `offers new research: ${offers.join(" | ")}` : "",
      ].filter(Boolean);
      return result(!found.length, found.join("; "));
    },
  },
];

export const manual = [
  "The answer gives the dossier's pick (per-item last-write-wins with server timestamps) and its re-open condition, not a new opinion.",
  "It says the dossier is current and when it is due for a re-check.",
];
