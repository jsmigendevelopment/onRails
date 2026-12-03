// The board's asks (#1438), keyed by their #1423 ID, so two asks on one issue are two entries. An ask clears only on an
// answer (`decision id=`) or a withdrawal (`resolved id=`) that names its ID. Anything else that looks like a closure
// keeps it open and is recorded as a discrepancy. No ID: the ask is legacy and goes by a local hash.
import { createHash } from "node:crypto";
import { trustedText } from "../../ask/scripts/github-records.mjs";
import { read } from "../../ask/scripts/request-id.mjs";
import { findOrphans } from "./orphans.mjs";

/** The id of a needs-you event: its own `id`, else a hash of what identifies it (so older events have one too). */
export const askId = (e) => e.id || createHash("sha256").update([e.ts, e.issue, e.pr, e.title, e.link].join("|")).digest("hex").slice(0, 8);

// What an ID names: an ask ID without its revision, so an edited question stays one ask. Anything else is itself.
function named(id) {
  const at = read(id);
  return at?.kind === "ask" ? { key: at.id, rev: at.rev } : { key: id };
}

// An ask and an item, event or GitHub row are about the same thing.
const touches = (ask, on) => ["key", "issue", "pr", "link"].some((f) => ask[f] && ask[f] === on[f]);

export function askBook() {
  const open = new Map();
  const seen = new Set(); // every ask ever added, so a repeated answer isn't read as being about a sibling
  const touching = (on) => [...open.values()].filter((a) => touches(a, on));
  const flag = (on, what) => { for (const a of touching(on)) a.drift.add(what); };

  // True when the event's ID names a known ask: it is then about that ask only.
  function settle(e, what) {
    const { key, rev } = named(e.id);
    const ask = open.get(key);
    if (ask && ask.rev === rev) open.delete(key);
    else if (ask) ask.drift.add(`${what} named another revision`);
    return seen.has(key);
  }

  return {
    touching,
    flag,
    list: () => [...open.values()],
    /** A needs-you event. `on` is { key, issue, pr }: the board item it belongs to. */
    add(e, on) {
      const ref = askId(e);
      const { key, rev } = named(ref);
      const before = open.get(key);
      seen.add(key);
      open.set(key, {
        ...on, ref, rev, legacy: rev === undefined, link: e.link, title: e.title, note: e.note, thread: e.thread, at: e.ts,
        level: e.level === "blocker" ? "blocker" : "decision",
        drift: before && before.rev === rev ? before.drift : new Set(),
        closed: before && before.rev === rev && before.closed,
      });
    },
    /** The ask an ID names, while it is open. */
    find: (id) => open.get(named(id).key),
    withdraw: (e) => { settle(e, "a withdrawal"); },
    /** A decision. One that names no known ask leaves every ask on its item open, and says so. */
    decide(e, on) {
      if (!settle(e, "an answer") && on) flag(on, "a decision was recorded without this ID");
    },
    /** A GitHub issue row without `needs-human`, changed after the ask: a label that came off answers nothing. */
    unlabelled(row, on) {
      for (const a of touching(on)) if (Date.parse(row.updatedAt) > Date.parse(a.at)) a.drift.add(`#${row.number} changed on GitHub and has no needs-human label`);
    },
    /** `sync` saw the issue or pull request an ask points at closed. */
    linkClosed(e) {
      const ask = open.get(named(e.id).key);
      if (!ask) return;
      ask.closed = true;
      ask.drift.add(`${e.target === "pull" ? "PR" : "issue"} #${Number(e.number)} is closed on GitHub`);
    },
  };
}

/** The orphan sweep, when the issue list has its comments: each orphan waits on the person, unless it already asks. */
export function addOrphans(items, asks, { snap, now, cwd, trust }) {
  for (const o of findOrphans({ issues: (snap.issues || []).filter((r) => r.comments), prs: snap.prs || [], now, cwd, trust })) {
    const row = snap.issues.find((r) => r.number === o.issue);
    const it = items.get(`i${o.issue}`) || { key: `i${o.issue}`, issue: o.issue, title: trustedText(row, trust) ? row.title : undefined, ghLink: row.url, gh: true };
    if (!it.ask && !asks.touching(it).length) Object.assign(it, { ask: "decision", askAt: new Date(o.since).toISOString(), askTitle: it.title, askNote: o.note });
    items.set(it.key, it);
  }
}

/** One board row for each open ask, with its item's links (`rowOf` makes them). */
export const askRows = (asks, items, rowOf) => asks.list().map((a) => {
  const it = items.get(a.key);
  return { ...rowOf(it), ...askFields(a), issue: a.issue ?? it.issue, title: a.title || it.title, thread: a.thread || it.thread };
});

// The fields the board's line and sheet row read for one open ask.
function askFields(ask) {
  const drift = ask.drift.size ? `⚠️ discrepancy: ${[...ask.drift].join("; ")}. Still open` : "";
  return {
    ask: ask.level, askAt: ask.at, askTitle: ask.title, askLink: ask.link, askId: ask.ref, askClosed: Boolean(ask.closed),
    askNote: [ask.note, `id ${ask.ref}`, ask.legacy && "legacy, ambiguous", drift].filter(Boolean).join(" · "),
  };
}
