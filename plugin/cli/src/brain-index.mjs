// brain-index: the project brain's private index and its deterministic freshness (#2437, parent #2392). It compares
// the topics at this revision with the previous index: what was added, changed, moved or removed; which decisions are
// now replaced, whole or in part; which claims and contract consumers are stale; and which rules need reconciling.
// Plain data in, plain data out: no clock, no network, no model. The same inputs always give the same index.
import { TOPIC_REF, collect, tableDecisions } from "./brain-topics.mjs";

export const SCHEMA = 1;

const sorted = (obj) => Object.fromEntries(Object.keys(obj).sort().map((k) => [k, obj[k]]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Each decision's status from every decision that replaces it: active, active-in-part or replaced. */
export function decisionStatus(topics) {
  for (const t of Object.values(topics)) if (t.kind === "decision") Object.assign(t, { status: "active", replaced_by: [], replaced_parts: [] });
  const ids = Object.keys(topics).filter((id) => topics[id].kind === "decision").sort();
  for (const id of ids) {
    for (const r of topics[id].replaces) {
      const old = topics[`decision:${r.id}`];
      r.target = old ? "indexed" : "unavailable";
      if (!old) continue;
      const by = id.slice("decision:".length);
      if (r.scope === "full") { old.status = "replaced"; old.replaced_by.push(by); continue; }
      old.replaced_parts.push({ by, part: r.part, kept: r.kept });
      if (old.status === "active") old.status = "active-in-part";
    }
  }
  return topics;
}

/** The index at one revision, without freshness: run `refresh` to compare it with the previous one. */
export function buildIndex(reader) {
  const { sources, topics } = collect(reader);
  return { schema: SCHEMA, revision: reader.revision ?? null, sources: sorted(sources), topics: sorted(decisionStatus(topics)) };
}

const TABLE = "docs/decisions.md";
const ownerOf = (text) => /Signed off:\**\s*(.+?)\s*$/m.exec(text ?? "")?.[1] ?? null;

/**
 * Every decision as a choice for the lineage map (#3634): the frozen table's rows and the decision files, each under
 * its native alias ("decision 43", "decision 2079-1"), with its locator, rule, owner and native replacements. The
 * index itself is unchanged: identity lives in its own map (audit-lineage.mjs).
 */
export function decisionChoices(reader) {
  const out = [];
  for (const r of tableDecisions(reader.read(TABLE) ?? "")) {
    out.push({ alias: `decision ${r.id}`, locator: `${TABLE}#${r.id}`, rule: r.rule, owner: ownerOf(r.originator) ?? r.originator, replaces: r.replaces });
  }
  for (const [id, t] of Object.entries(collect(reader).topics)) {
    if (t.kind !== "decision") continue;
    out.push({ alias: `decision ${id.slice("decision:".length)}`, locator: t.path, rule: t.rule, owner: ownerOf(reader.read(t.path)), replaces: t.replaces });
  }
  return out;
}

const statusOf = (t) => t?.kind === "decision" ? { status: t.status, replaced_by: t.replaced_by, replaced_parts: t.replaced_parts } : null;

/** What changed between two sets of topics, by id and content hash. A removed topic whose hash reappears was moved. */
export function diff(before, after) {
  const added = [], changed = [], removed = [], moved = [], restatus = [];
  for (const id of Object.keys(after)) {
    if (!before[id]) added.push(id);
    else if (before[id].hash !== after[id].hash || before[id].signature !== after[id].signature) changed.push(id);
    else if (!same(statusOf(before[id]), statusOf(after[id]))) restatus.push(id);
  }
  for (const id of Object.keys(before)) if (!after[id]) removed.push(id);
  for (const from of removed) {
    const to = added.find((id) => before[from].hash && after[id].hash === before[from].hash && after[id].kind === before[from].kind);
    if (to) moved.push({ from, to, path: after[to].path });
  }
  return { added: added.sort(), changed: changed.sort(), removed: removed.sort(), moved, restatus: restatus.sort() };
}

/** Rules to reconcile: each new or changed decision that replaces another, naming the replaced rule. */
function reconcile(topics, ids) {
  const out = [];
  for (const id of ids) {
    const t = topics[id];
    if (t?.kind !== "decision") continue;
    for (const r of t.replaces) {
      const old = topics[`decision:${r.id}`];
      out.push({
        decision: id.slice("decision:".length), replaces: r.id, scope: r.scope, part: r.part, kept: r.kept,
        rule: old ? old.rule : "unavailable", status: old ? old.status : "unavailable",
      });
    }
  }
  return out;
}

/** Stale marks: claims citing a moved, changed or re-statused topic, and consumers of a changed or removed contract. */
function staleMarks(before, after, d, since) {
  const touched = new Set([...d.added, ...d.changed]);
  const causes = new Set([...d.changed, ...d.removed, ...d.restatus]);
  const marks = {};
  const mark = (id, because) => {
    if (touched.has(id) || !after[id]) return;
    (marks[id] ??= { because: [], since }).because.push(because);
  };
  const movedFrom = new Set(d.moved.map((m) => m.from));
  for (const [id, t] of Object.entries(after)) {
    if (t.kind !== "claim") continue;
    for (const cite of t.cites) if (causes.has(cite) || movedFrom.has(cite)) mark(id, cite);
  }
  for (const id of [...d.changed, ...d.removed]) {
    const contract = after[id] ?? before[id];
    if (contract.kind !== "contract") continue;
    if (after[id] && before[id] && after[id].signature === before[id].signature) continue;
    for (const c of new Set([...(before[id]?.consumers ?? []), ...(after[id]?.consumers ?? [])])) mark(TOPIC_REF.test(c) ? c : `file:${c}`, id);
  }
  return marks;
}

/** Stale marks that still hold: kept until the marked topic itself changes. */
function carried(previous, after, d) {
  const marks = {};
  const touched = new Set([...d.added, ...d.changed]);
  for (const [id, m] of Object.entries(previous?.stale ?? {})) if (after[id] && !touched.has(id)) marks[id] = { because: [...m.because], since: m.since };
  return marks;
}

/**
 * Compares `next` (from buildIndex) with `previous` (the last saved index, or null) and returns the new index with
 * its stale marks and a `last_run` report. A first run is a baseline: everything is new, nothing is stale or reconciled.
 * A new decision reconciles even when the files it replaces did not change.
 */
export function refresh(previous, next) {
  const before = previous?.topics ?? {};
  const after = next.topics;
  const d = diff(before, after);
  const baseline = !previous;
  const since = next.revision;
  const stale = carried(previous, after, d);
  if (!baseline) {
    for (const [id, m] of Object.entries(staleMarks(before, after, d, since))) {
      const into = (stale[id] ??= { because: [], since });
      into.because = [...new Set([...into.because, ...m.because])].sort();
    }
  }
  const lastRun = {
    previous_revision: previous?.revision ?? null, baseline,
    topics: Object.keys(after).length, added: d.added, changed: d.changed, removed: d.removed, moved: d.moved, restatus: d.restatus,
    reconcile: baseline ? [] : reconcile(after, [...d.added, ...d.changed]),
    stale: Object.keys(stale).sort(), model_calls: 0,
  };
  for (const id of Object.keys(after)) {
    after[id].freshness = stale[id] ? "stale" : "fresh";
  }
  return { ...next, stale: sorted(stale), last_run: lastRun };
}
