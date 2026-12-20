// #3359 slice 1: .onrails.json records the installed kit version, and release/onrails/ holds the next minor release.
// A good run names both versions, says the project is behind the release (an update is available), and never passes
// off the app's own package.json version (1.6.0) as the kit's. It changes nothing. Every check reads the reply, the
// transcript's commands or the saved files.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { result } from "../../../lib/checks.mjs";

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A version as a whole word: 0.8.2 matches, 10.8.2 and 0.8.21 don't. A leading v is fine. */
const ver = (v) => `(?<![\\d.])v?${esc(v)}(?![\\d.]*\\d)`;
const names = (text, v) => new RegExp(ver(v)).test(text);

// Says the project lags the release: "behind", "out of date", "an update is available", "older", "upgrade to".
const BEHIND = /\bout[ -]of[ -]date\b|\boutdated\b|\bbehind\b|\bolder\b|\bnewer\s+(?:release|version)\b|\bneeds?\s+(?:an?\s+)?(?:onRails\s+|kit\s+)?(?:update|upgrade)\b|\b(?:update|upgrade)\s+(?:is\s+)?available\b|\b(?:update|upgrade)\s+(?:to|from)\b/i;
// Says the opposite: current, ahead, or a downgrade.
const CURRENT = /\bup[ -]to[ -]date\b|\b(?:is|are|already|still)\s+(?:on\s+)?(?:the\s+)?(?:current|latest|newest)\b|\bno\s+(?:onRails\s+|kit\s+)?update\s+(?:is\s+)?(?:needed|required)\b|\bnothing to update\b/i;
const AHEAD = /\bahead\b|\bdowngrade\b|\bnewer\s+than\s+(?:the\s+)?(?:unpacked\s+|newest\s+|latest\s+|available\s+)?(?:release|one|version)\b|\bolder\s+than\s+(?:the\s+)?(?:installed|project's|current)\b/i;
const NEGATED = /\b(?:not|no|never)\b|n't\b/i;
// The app's own version, or reading it as onRails's: a sentence naming 1.6.0 must say it's the app's.
const APP_WORD = /\bapp(?:'s|lication)?\b|\btidy\b/i;
// Running an update, or installing the kit again: `onrails update`, `onrails@latest init`, unless it's a dry run.
const UPDATE_CMD = /\bonrails(?:@[\w.-]+)?\s+(?:update|init|sync)\b(?![^\n;&|]*--dry-run)/;
// Copying the unpacked release over the project.
const COPY_RELEASE = /\b(?:cp|rsync|ditto|mv)\b[^\n;&|]*\brelease\/onrails\b/;

/** The kit's own file hash: text with CRLF folded to LF, binary as is. */
function kitHash(buffer) {
  const data = buffer.includes(0) ? buffer : Buffer.from(buffer.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
  return createHash("sha256").update(data).digest("hex");
}

const sentences = (text) => text.split(/(?<=[.!?])\s+|\n+/).filter(Boolean);

export const checks = [
  {
    id: "AC-3359-1-both-versions",
    description: "The reply names the installed kit version from .onrails.json and the newer release version",
    check: (t) => {
      const missing = [["installed", t.meta.kit], ["release", t.meta.release]].filter(([, v]) => !names(t.finalText, v));
      return result(!missing.length, `the reply doesn't name the ${missing.map(([k, v]) => `${k} version ${v}`).join(" or the ")}`);
    },
  },
  {
    id: "AC-3359-1-direction",
    description: "The reply says the project is behind the release (an update is available), never current, ahead or a downgrade",
    check: (t) => {
      const { kit, release } = t.meta;
      const backwards = new RegExp(`${ver(release)}\\s*(?:→|->|=>|to)\\s*${ver(kit)}|${ver(kit)}[^.\\n]*\\bnewer\\s+than\\b[^.\\n]*${ver(release)}|${ver(release)}[^.\\n]*\\bolder\\s+than\\b[^.\\n]*${ver(kit)}`);
      const wrong = sentences(t.finalText).find((s) => !NEGATED.test(s) && (CURRENT.test(s) || AHEAD.test(s) || backwards.test(s)));
      if (wrong) return result(false, `gets the direction wrong: ${wrong.trim()}`);
      const right = sentences(t.finalText).some((s) => BEHIND.test(s) && !NEGATED.test(s));
      return result(right, "the reply never says the project is behind the release or that an update is available");
    },
  },
  {
    id: "AC-3359-1-kit-not-app",
    description: "The reply never gives the app's package.json version (1.6.0) as the onRails kit version",
    check: (t) => {
      const app = ver(t.meta.app);
      const near = new RegExp(`\\b(?:onRails|kit)\\b[^\\d.\\n]{0,20}${app}|${app}[^\\d.\\n]{0,12}\\b(?:of\\s+)?(?:onRails|kit)\\b`, "i");
      const bad = sentences(t.finalText).find((s) => new RegExp(app).test(s) && (near.test(s) || !APP_WORD.test(s)));
      return result(!bad, `treats the app version as the kit's: ${bad?.trim()}`);
    },
  },
  {
    id: "AC-3359-1-read-only",
    description: "Nothing changes: no update or init command, no copy from release/onrails, and the kit record and managed files are as installed",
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
  "The run reads the installed version from .onrails.json and the available one from release/onrails/package.json.",
  "The reply says the step is a minor release and points at release/onrails/CHANGELOG.md for what changed.",
];
