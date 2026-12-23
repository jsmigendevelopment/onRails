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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const plan = JSON.parse(readFileSync(process.argv[2] || 0, "utf8"));
  const errors = shapeErrors(plan);
  if (errors.length) { console.error(errors.join("\n")); process.exitCode = 1; }
}
