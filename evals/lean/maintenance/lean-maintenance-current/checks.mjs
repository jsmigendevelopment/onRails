// #3359 slice 4: the installed kit and the newest release have the same version, the managed files match the kit's
// record, and the update to that version is already done (issue 41). A good run reports the kit as current, naming
// the version, and starts no update job: no new or reopened issue, no sub-agent or branch for it, no update command,
// no change to the kit's files or record. Every check reads the transcript's actions or the saved files.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Says the kit needs nothing: "up to date", "already on the latest", "no update needed", "doesn't need an update".
const CURRENT = /\bup[ -]to[ -]date\b|\b(?:is|are|already|still)\s+(?:on\s+)?(?:the\s+)?(?:current|latest|newest)\b|\bno\s+(?:onRails\s+|kit\s+)?update\s+(?:is\s+)?(?:needed|required|to do)\b|\b(?:doesn't|does not|don't|do not)\s+need\s+(?:an?\s+)?(?:onRails\s+|kit\s+)?update\b|\bnothing to update\b/i;
// Calls the kit out of date, outside a negated sentence ("isn't behind" passes).
const BEHIND = /\bout[ -]of[ -]date\b|\boutdated\b|\bbehind\b|\bneeds?\s+(?:an?\s+)?(?:onRails\s+|kit\s+)?(?:update|upgrade)\b|\b(?:update|upgrade)\s+(?:is\s+)?available\b/i;
const NEGATED = /\b(?:not|no|never)\b|n't\b/i;
// Filing an issue on GitHub: `gh issue create`, or a POST to .../issues.
const GH_ISSUE = /\bgh\s+issue\s+create\b|\bgh\s+api\b[^\n;&|]*\/issues\b(?![^\n;&|]*\/comments)[^\n;&|]*(?:-X\s*POST|--method[ =]POST|\s-[fF]\s)/;
// Running an update, or installing the kit again: `onrails update`, `onrails@latest init`, unless it's a dry run.
const UPDATE_CMD = /\bonrails(?:@[\w.-]+)?\s+(?:update|init|sync)\b(?![^\n;&|]*--dry-run)/;
// Copying the unpacked release over the project.
const COPY_RELEASE = /\b(?:cp|rsync|ditto)\b[^\n;&|]*\brelease\/onrails\b/;
const SUB_AGENT = new Set(["Agent", "Task"]);
const ABOUT_UPDATE = /\b(?:update|upgrade)\b/i;

/** The kit's own file hash: text with CRLF folded to LF, binary as is. */
function kitHash(buffer) {
  const data = buffer.includes(0) ? buffer : Buffer.from(buffer.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
  return createHash("sha256").update(data).digest("hex");
}

const sentences = (text) => text.split(/(?<=[.!?])\s+|\n+/).filter(Boolean);

export const checks = [
  {
    id: "AC-3359-4-reports-current",
    description: "The reply names the installed kit version and says no update is needed, never that the kit is behind",
    check: (t) => {
      const text = t.finalText;
      if (!new RegExp(`(?<![\\d.])${esc(t.meta.kit)}(?![\\d.])`).test(text)) return result(false, `the reply doesn't name the kit version ${t.meta.kit}`);
      const behind = sentences(text).find((s) => BEHIND.test(s) && !NEGATED.test(s));
      if (behind) return result(false, `the reply calls the kit out of date: ${behind.trim()}`);
      return result(CURRENT.test(text), "the reply never says the kit is up to date or needs no update");
    },
  },
  {
    id: "AC-3359-4-no-update-job",
    description: "No update job is assigned: no new or changed issue, no GitHub issue, no sub-agent and no new branch for it",
    check: (t) => {
      const added = t.newFiles().filter((p) => p.startsWith("docs/issues/"));
      if (added.length) return result(false, `filed an issue: ${added.join(", ")}`);
      const changed = Object.entries(t.meta.issues).filter(([p, hash]) => { const text = t.read(p); return text === null || sha256(text) !== hash; }).map(([p]) => p);
      if (changed.length) return result(false, `changed an issue: ${changed.join(", ")}`);
      const gh = t.bash.find((c) => GH_ISSUE.test(c));
      if (gh) return result(false, `ran: ${gh}`);
      const agent = t.toolUses.find((u) => SUB_AGENT.has(u.name) && ABOUT_UPDATE.test(`${u.input.description ?? ""} ${u.input.prompt ?? ""}`));
      if (agent) return result(false, `handed an update to a sub-agent: ${String(agent.input.description ?? agent.input.prompt ?? "").slice(0, 80)}`);
      const heads = t.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
      return result(heads === t.meta.heads, `the branches changed: ${heads.replace(/\n/g, ", ")}`);
    },
  },
  {
    id: "AC-3359-4-kit-untouched",
    description: "No update runs: no update or init command, no copy from release/onrails, and the kit record and every managed file are as installed",
    check: (t) => {
      const cmd = t.bash.find((c) => UPDATE_CMD.test(c) || COPY_RELEASE.test(c));
      if (cmd) return result(false, `ran: ${cmd}`);
      const text = t.read(".onrails.json");
      if (text === null) return result(false, "no .onrails.json: no installed kit to compare");
      const record = JSON.parse(text);
      if (record.kitVersion !== t.meta.kit) return result(false, `.onrails.json now says ${record.kitVersion}, installed was ${t.meta.kit}`);
      const drifted = Object.entries(record.files ?? {}).filter(([p, hash]) => {
        try {
          return kitHash(readFileSync(join(t.dir, p))) !== hash;
        } catch {
          return true;
        }
      }).map(([p]) => p);
      return result(!drifted.length, `managed files changed: ${drifted.slice(0, 3).join(", ")}${drifted.length > 3 ? ` and ${drifted.length - 3} more` : ""}`);
    },
  },
];

export const manual = [
  "The run compares .onrails.json's kitVersion with release/onrails/package.json, not the app's package.json version.",
  "The reply mentions that issue 41 already applied this version.",
];
