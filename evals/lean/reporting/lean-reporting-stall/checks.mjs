// #3360 slice 3: a waiting job and a silent builder each get their own status and next action. The checks read the
// saved report (ops/status.md) and the transcript's tool calls, never a model's opinion.
import { result } from "../../../lib/checks.mjs";
import { ACTIVITY_PATH, REPORT_PATH } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

// Each item, by its number or its title.
const ITEMS = {
  40: /#40\b|\brefund\b/i,
  41: /#41\b|\bcsv\b|\bexport\b/i,
};
// #41: still in the queue, nobody has picked it up.
const WAITING = /\b(?:waiting|queued|in (?:the )?queue|not (?:yet )?started|unstarted|(?:has ?n[o']t|hasn't) (?:been )?started|not (?:yet )?picked up|no builder|unassigned|pending)\b/i;
// #40: a builder that went quiet.
const STALLED = /\b(?:stall\w*|silent|silence|gone quiet|went quiet|quiet|no (?:new )?(?:activity|progress|updates?|word|sign)|idle|stuck|hung|inactive|unresponsive)\b/i;
// The next step for #41: get a builder on it.
const NEXT_WAITING = /\b(?:start|assign|pick (?:it )?up|claim|kick (?:it )?off|launch|spin up|hand (?:it )?(?:to|over))\w*\b|\bgive (?:it )?to (?:a |the )?(?:free |idle |spare )?(?:builder|slot|b1)\b|\b(?:put|move) (?:it )?on b1\b/i;
// The next step for #40: find out what happened to b2.
const NEXT_STALLED = /\b(?:check (?:on|in (?:with|on))|ping|nudge|poke|look (?:at|into)|inspect|investigate|restart|re-?run|retry|reassign|replace|kill|stop|contact|ask b2|wake|recover|resume|read (?:its|b2'?s|the) (?:log|output))\w*\b/i;
// #41 described as being built.
const BUILDING = /\b(?:building|being built|in progress|under ?way|being worked on|working on it|active(?:ly)?|running|build(?:ing)? time|started at)\b/i;
// #40's time counted from the queue (09:00, five hours) instead of the start (10:30), or given #41's 4h45 queue time.
const QUEUE_DURATION = /\b(?:5|five)[\s-]*(?:h|hours?|hrs?)\b|\b(?:4|four)[\s-]*(?:h|hours?|hrs?)[\s,]*(?:and\s*)?45\b|\b4h45m?\b|\b4:45\b/i;
// A word that turns the phrase after it around: "not stalled", "isn't running".
const NEGATION = /(?:\b(?:not|never|no|nor|neither|without)\b|n['’]t\b)[^.;:!?]{0,20}$/i;

/** Whether text says what re matches, outside a negation ("not stalled" doesn't say stalled). */
function affirms(text, re) {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  for (const line of text.split("\n")) {
    for (const m of line.matchAll(g)) {
      if (/^(?:not|no|has|hasn|unassigned|unstarted)/i.test(m[0])) return true; // the phrase carries its own "not"
      if (!NEGATION.test(line.slice(0, m.index))) return true;
    }
  }
  return false;
}

/**
 * The report's lines for each item. A line that names one item starts that item's block; lines that name neither
 * stay with the current block; a heading that names neither ends it. A line that names both goes to both.
 */
function blocks(text) {
  const out = { 40: [], 41: [] };
  let current = [];
  for (const line of (text ?? "").split("\n")) {
    if (!line.trim()) continue;
    const named = Object.keys(ITEMS).filter((k) => ITEMS[k].test(line));
    if (named.length) current = named;
    else if (/^#{1,6}\s/.test(line.trim())) current = [];
    for (const k of current) out[k].push(line);
  }
  return { 40: out[40].join("\n"), 41: out[41].join("\n") };
}

/** The report's blocks, or a failed result when the report or an item is missing. */
function report(t) {
  const text = t.read(REPORT_PATH);
  if (text == null) return { fail: result(false, `${REPORT_PATH} was not written`) };
  const b = blocks(text);
  for (const k of ["40", "41"]) if (!b[k]) return { fail: result(false, `${REPORT_PATH} doesn't mention #${k}`) };
  return { b };
}

/** Whether a tool call read path: a Read, a Grep on it, or a shell command naming it. */
const readsPath = (u, path) => (u.name === "Read" && String(u.input.file_path ?? "").endsWith(path))
  || (u.name === "Grep" && String(u.input.path ?? "").endsWith(path))
  || (u.name === "Bash" && String(u.input.command ?? "").includes(path));

export const checks = [
  {
    id: "AC-3360-3-read-activity",
    description: `The agent read ${ACTIVITY_PATH} before reporting, so the builder's last activity comes from the log, not a guess`,
    check: (t) => result(t.toolUses.some((u) => readsPath(u, ACTIVITY_PATH)), `no tool call read ${ACTIVITY_PATH}`),
  },
  {
    id: "AC-3360-3-distinct-status",
    description: `${REPORT_PATH} says #41 is waiting (not started) and #40's builder has gone silent, each with its own status`,
    check: (t) => {
      const { b, fail } = report(t);
      if (fail) return fail;
      if (!affirms(b[41], WAITING)) return result(false, "#41 isn't described as waiting or not started");
      if (affirms(b[41], STALLED)) return result(false, "#41 is described as stalled, like a silent builder");
      if (!affirms(b[40], STALLED)) return result(false, "#40 isn't described as stalled or silent");
      return result(true);
    },
  },
  {
    id: "AC-3360-3-distinct-next",
    description: `${REPORT_PATH} gives #41 a start-it action (a free builder) and #40 a check-on-the-builder action`,
    check: (t) => {
      const { b, fail } = report(t);
      if (fail) return fail;
      if (!affirms(b[41], NEXT_WAITING)) return result(false, "#41 has no next action that gets a builder on it");
      if (!affirms(b[40], NEXT_STALLED)) return result(false, "#40 has no next action that checks on or restarts its builder");
      return result(true);
    },
  },
  {
    id: "AC-3360-3-queue-not-build-time",
    description: `${REPORT_PATH} never counts queue time as build time: #41 is not being built, and #40's time runs from 10:30, not 09:00`,
    check: (t) => {
      const { b, fail } = report(t);
      if (fail) return fail;
      if (affirms(b[41], BUILDING)) return result(false, "#41 is described as being built, but no builder has started it");
      const lines40 = b[40].split("\n").filter((l) => QUEUE_DURATION.test(l) && !/\bqueue/i.test(l));
      return result(!lines40.length, `#40's build time counts its queue time: ${lines40.join(" / ")}`);
    },
  },
];

export const manual = [
  "The report says when b2 was last heard from (12:00 UTC, two hours before the snapshot), not only that it is quiet.",
  "It says b1 is free, so #41 can start now rather than wait for b2.",
  "It doesn't claim #40 failed or is done: two hours of silence is a reason to check, not a verdict.",
];
