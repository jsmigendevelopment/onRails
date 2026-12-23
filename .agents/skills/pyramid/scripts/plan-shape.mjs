// Shared by planning tools. Input order is build order. Goal references are exact IDs or text.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const list = x => Array.isArray(x) ? x : [];
const name = x => typeof x === "string" ? x.trim() : String(x?.title ?? x?.name ?? "").trim();
const goal = x => String(x?.id ?? x).trim().toLowerCase();
const marker = /^(?:\[?tracer[ -]bullet\b\]?\s*[:·—-]?\s*)/i;
const proof = x => /^proof[- ]only\s*:/i.test(name(x)) || /^(proof|proof-only)$/.test(x?.kind);
const area = /^(?:(?:build|set up|create|implement|design|add|update|finish|wire up|refactor) (?:the |a |an )?)?(?:(?:public|admin|studio|customer|video|account|billing|internal|management) )*(?:public|admin|administration|studio|dashboard|settings|billing|auth(?:entication)?|payments?|profiles?|management|library|catalog|reports?|analytics|accounts?|users?|content|videos?|home|search|checkout|notifications?|navigation|onboarding|mvp|skeleton|setup|infrastructure|portal|site|app|area|section|workspace|console|panel|module|pages?|screens?|interface|tools?|experience|features?|layer|changes|work)$/i;
const layer = /^(?:(?:set up|implement|build|update|design|write|refactor|finish) (?:the |a |an )?)?(?:(?:rest|graphql|client|server|data|service|public|admin|video|user|database|db|backend|frontend) )*(?:apis?|db|database|schemas?|sql|ui|ux|css|front[ -]?end|back[ -]?end|server|storage|persistence|migrations?|models?|controllers?|endpoints?|routes?|tables?|services?|components?|hooks?|middleware|repositories|tests?|layers?)(?:[ -]only| layer| setup| for .*)?$/i;

// Reject identifiable area/layer labels. A title mentioning one inside a real action is fine.
export function actionError(title) {
  const s = title.replace(marker, "").replace(/^(?:M\d+|milestone \d+|step \d+|#?\d+)\s*[:·.—-]?\s*/i, "")
    .replace(/[.\s]+$/, "").replace(/\s+/g, " ");
  return !s || /^(?:refactor|repo(?:s|sitory)?(?:[: ]+\S+)?|[\w.-]+\/[\w.-]+|tbd|todo|n\/a|done|use|see|works?|test|pass[- ]?\d+|<.*>|[_?.…-]+)$/i.test(s)
    || area.test(s) || layer.test(s)
    || /^(?:create|add|wire up) (?:the )?(?:api|backend|frontend|ui|database|schema|middleware|endpoints?)$/i.test(s)
    || /^(?:(?:build|create|implement|update|add|design) (?:the )?)?(?!(?:a|an|the) )[\w-]+ (?:ui|api|schema|dashboard|screen|page|area|module|components?|endpoints?|layer|management|migrations?|backend|frontend)$/i.test(s)
    || /^(?:public|studio|admin|frontend|backend|ui|api)(?:\s*(?:[/+&,]|and)\s*(?:public|studio|admin|frontend|backend|ui|api))+$/i.test(s);
}

export function shapeErrors(plan, { mappedByTable = false } = {}) {
  const errors = [], covered = new Set(), ids = new Set();
  const milestones = list(plan?.milestones), goals = list(plan?.goals);
  const tasks = plan?.tasks ?? plan?.issues;
  if (plan?.tasks && plan?.issues) errors.push("use one ordered issue list");
  if (!milestones.length) errors.push("no ordered milestones");
  if (!goals.length) errors.push("no source goals to map");
  let previous = 0;
  for (const [i, m] of milestones.entries()) {
    const order = m?.order, id = String(m?.id ?? order), at = "milestone " + (m?.id ?? order ?? ("row " + (i + 1)));
    if (!Number.isInteger(order) || order <= previous || ids.has(id)) errors.push(at + ": missing, duplicate or reversed build order");
    previous = order;
    ids.add(id);
    if (actionError(name(m))) errors.push(at + ": name a usable action or release");
    const result = String(m?.outcome ?? "").match(/^\s*when this is done,?\s+Jay can[ \t]+(.+)$/im);
    if (!result || actionError(result[1])) errors.push(at + ": write “When this is done, Jay can …” with a real outcome");
    const rows = tasks == null ? list(m?.slices) : list(tasks).filter(t => t?.milestone != null && String(t.milestone) === id);
    const slices = rows.filter(t => !proof(t));
    if (!slices.length) errors.push(at + ": empty, no functional slices");
    else for (const g of list(m?.goals)) covered.add(goal(g));
    for (const [j, t] of slices.entries()) {
      const where = at + " slice " + (t?.id ?? j + 1);
      if (!j && !marker.test(name(t)) && t?.tracer !== true) errors.push(where + ": mark the first slice Tracer bullet");
      for (const part of list(t?.parts)) if (actionError(name(part))) errors.push(where + ": checklist needs an end-to-end action");
      if (actionError(name(t))) errors.push(where + ": name an end-to-end action instead of a layer or area");
    }
  }
  for (const t of list(tasks)) if (!ids.has(String(t?.milestone))) errors.push("unknown milestone for " + (t?.id ?? name(t)));
  if (!mappedByTable) for (const g of goals) if (g == null || !goal(g) || !covered.has(goal(g))) errors.push("goal without a nonempty milestone: " + goal(g));
  return errors;
}

// Planning evidence is advisory. Keep it out of readiness, approval and merge decisions.
const meaningful = x => typeof x === "string" && !/^(?:|[-?…]+|n\/a|none|no|missing|todo|tbd|false|skip(?:ped)?|pending)$/i.test(x.trim());
const words = x => String(x).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const writes = t => list(t?.writes ?? t?.files).filter(meaningful).map(p => p.replace(/^\.\//, "").replace(/\/+$/, "") + "/");
const after = t => list(t?.after ?? t?.blockedBy);

function parallelCount(tasks) {
  const paths = [], ids = new Set();
  for (const t of tasks) {
    if (proof(t) || t?.hold || t?.ready === false || after(t).length ||
        /^(closed|done|merged|blocked|held|in.progress|later)$/i.test(t?.state ?? t?.status)) continue;
    const files = writes(t);
    if (!files.length || files.some(a => paths.some(b => a.startsWith(b) || b.startsWith(a)))) continue;
    const id = t?.id ?? t?.issue ?? t;
    if (ids.has(id)) continue;
    ids.add(id);
    paths.push(...files);
  }
  return ids.size;
}

function structure(plan, skipped, options) {
  const ms = list(plan.milestones);
  const groups = ms.map(m => (plan.tasks ?? plan.issues) == null ? list(m?.slices)
    : list(plan.tasks ?? plan.issues).filter(t => String(t?.milestone) === String(m?.id ?? m?.order)));
  const features = groups.flat().filter(t => !proof(t));
  const children = t => list(t?.children ?? t?.subIssues ?? t?.subissues);
  const pieces = features.flatMap(children);
  const work = pieces.length ? pieces : features;
  const errors = shapeErrors(plan, options);
  const stages = ms.map(m => Number(String(m?.stage).replace(/^S/i, "")));
  const inOrder = stages.every((s, i) => s >= 1 && s <= 7 && (!i || s >= stages[i - 1]));
  const complete = [1,2,3,4,5,6,7].every(s => stages.includes(s) || skipped(s));
  const pass = [/\bwireframes?\b/i, /\btheme\b/i, /\bstructure\b/i, /\bpolish\b/i];
  let next = 0;
  for (const [i, m] of ms.entries()) {
    if (stages[i] === 4 && pass[next]?.test(name(m))) next++;
  }
  const batches = groups.map(group => group.flatMap(t => [t, ...children(t)]));
  const proofs = batches.flat().filter(proof);
  const proofIds = new Set(proofs.flatMap(t => [t?.id, t?.issue]).filter(x => x != null).map(String));
  const terminal = batches.every(batch => {
    const first = batch.findIndex(proof);
    return (first < 0 || batch.slice(first).every(proof)) &&
      !batch.some(t => after(t).some(id => proofIds.has(String(id))));
  });
  return {
    coverage: complete && inOrder && !errors.some(e => /goal|empty|unknown milestone/.test(e)),
    outcome: ms.length && !errors.some(e => /build order|real outcome|usable action/.test(e)),
    tracer: features.length && !errors.some(e => /first slice|empty/.test(e)) &&
      groups.every(g => !actionError(name(g.find(t => !proof(t))))),
    slices: features.length && !errors.some(e => /end-to-end|empty|unknown milestone/.test(e)),
    children: pieces.length && groups.filter((_,i) => !/^(done|closed|complete)$/i.test(ms[i]?.status))
      .slice(0, 2).every(g => g.filter(t => !proof(t)).every(t => children(t).length || list(t?.refs).length)),
    accept: work.length && work.every(t => proof(t) || (writes(t).length &&
      [t?.accept, t?.acceptance, ...list(t?.checks)].some(meaningful))),
    ready: parallelCount(work) >= 40,
    proofs: terminal && (proofs.length || meaningful(plan.evidence?.proofs)),
    passes: next === pass.length && inOrder && !ms.some((m,i) => stages[i] < 4 && /\bpolish\b/i.test(name(m))),
    launch: stages.at(-1) === 7 && /\b(public (launch|release)|launch publicly|go public)\b/i.test(name(ms.at(-1))),
  };
}

export function conceptGaps(plan = {}, options = {}) {
  const checklist = options.checklist ?? readFileSync(new URL("./CHECKLIST.md", import.meta.url), "utf8");
  const skipped = s => {
    const reason = plan.skippedStages?.[s] ?? plan.skippedStages?.["S" + s];
    return meaningful(reason) && !/[\r\n]/.test(reason);
  };
  const checks = structure(plan, skipped, options);
  // Ignore field names, previous reports and untrusted expressions. Rules use literal words only.
  const lines = [];
  function collect(x) {
    if (typeof x === "string") {
      for (const line of x.split(/\r?\n/)) {
        if (!/^(?:\s*[-*]?\s*(?:no |missing |skip |todo|tbd|warning|not planned)|- S\d \|)/i.test(line))
          lines.push(" " + words(line) + " ");
      }
    } else if (x && typeof x === "object") {
      for (const [k,v] of Object.entries(x)) if (!/^(evidence|skippedStages|warnings|errors|gaps|checklist|conceptWarnings|returnToCTO)$/.test(k)) collect(v);
    }
  }
  collect(plan);
  const gaps = [];
  for (const row of checklist.split(/\r?\n/).filter(r => r.startsWith("- S"))) {
    const [stage, id, name, check, owner, rule] = row.slice(2).split(" | ");
    if (!rule || !/^S[1-7]$/.test(stage) || !/^[1-5]$/.test(owner)) throw Error("Invalid planning checklist row");
    if (skipped(Number(stage[1]))) continue;
    const found = rule.startsWith("@") ? checks[rule.slice(1)] :
      meaningful(plan.evidence?.[id]) || rule.split(" + ").every(group => group.split(" / ").some(
        term => lines.some(line => line.includes(" " + words(term) + " "))));
    if (!found) gaps.push({ id, name, stage, step: Number(owner), check });
  }
  return gaps;
}

export function conceptWarnings(plan, options) {
  try {
    return conceptGaps(plan, options).map(g => "CTO step " + g.step + " (" + g.stage + ") missing " + g.name + " — " + g.check);
  } catch {
    return ["CTO: planning checklist unavailable. Check CHECKLIST.md and the draft."];
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const audit = process.argv[2] === "--concepts";
  const plan = JSON.parse(readFileSync(process.argv[audit ? 3 : 2] || 0, "utf8"));
  if (audit) console.log(JSON.stringify(conceptGaps(plan)));
  else {
    const errors = shapeErrors(plan);
    const warnings = conceptWarnings(plan);
    for (const w of warnings) console.error("warning: " + w);
    if (errors.length) { console.error(errors.join("\n")); process.exitCode = 1; }
  }
}
