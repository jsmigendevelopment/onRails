// Review an owner exception before posting it (#2109). This never sends a request or runs its action.
import { covers } from "./ask-decision.mjs";
import { repositorySlug } from "./identity-profile.mjs";
import { askRef } from "./request-id.mjs";

const line = (value) => typeof value === "string" && value.trim() !== "" && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value);
const fields = ["id", "project", "question", "why", "recommendation", "consequences", "safeDefault", "checkBy", "returnRoute"];
const scopeKeys = ["operation", "repository", "riskClass", "destination", "policyVersion"];

function complete(item) {
  if (item.prepared !== true || !fields.every((field) => line(item[field]))) return false;
  if (!askRef(item.id) || [item.project, item.question].some((s) => s.includes("·"))) return false;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(item.checkBy) || !Number.isFinite(Date.parse(item.checkBy))) return false;
  if (!scopeKeys.every((k) => line(item.scope?.[k])) || Object.keys(item.scope).length !== scopeKeys.length) return false;
  if (typeof item.action !== "string" || !line(item.action.replaceAll("\n", " "))) return false;
  const route = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/[1-9]\d*$/.exec(item.returnRoute);
  return Boolean(repositorySlug(item.scope.repository)) && route?.[1] === item.scope.repository;
}

// Keep the numbered question a paragraph and the summary literal, even for names like _preview_.
const literal = (text) => text.replace(/[\\`*_\[\]<>#~&|]/g, "\\$&");

function message(item) {
  const { operation, repository, destination, riskClass, policyVersion } = item.scope;
  // The list consumes three spaces and the opening fence consumes the fourth.
  let width = 3;
  for (const [run] of item.action.matchAll(/~+/g)) width = Math.max(width, run.length + 1);
  const fence = "    " + "~".repeat(width);
  return [
    `Needs you · ${item.id} · ${literal(item.project)} · ${literal(item.question)}`,
    `Why it waits: ${literal(item.why)}`,
    "",
    `1. Question: ${literal(item.question)}`,
    `Recommended: ${literal(item.recommendation)}`,
    `Consequences: ${literal(item.consequences)}`,
    literal(`Proposed action: ${operation} in ${repository} at ${destination}`),
    literal(`Risk: ${riskClass} · policy ${policyVersion}`),
    "",
    fence,
    ...item.action.split("\n").map((part) => `    ${part}`),
    fence,
    "",
    `If you don't answer: ${literal(item.safeDefault)}`,
    `For: the person · check by ${item.checkBy}`,
    item.returnRoute,
  ].join("\n");
}

/** accepts is a trusted adapter for the consuming application's parser. Only an explicit match counts. */
export function prepare(item, accepts, { cwd = process.cwd(), reply = undefined } = {}) {
  // Rule 16 still requires one alert about harm or an always-stop, even if no action can be proposed.
  const alert = item.alwaysStop === true || item.critical === true || ["always-stop", "critical"].includes(item.scope?.riskClass);
  if (item.denied) return { alert, nextAction: "Stop this action. Record the refusal and continue other authorised work." };
  if (item.held) return { alert, nextAction: "Leave the hold in place until explicitly lifted." };
  if (reply?.originator === "person" && reply.verified === true && askRef(item.id) && reply.id === item.id) {
    return { alert, nextAction: "Verify the recorded answer and its application." };
  }
  if (!alert && item.need === "pm") return { nextAction: "Continue with the PM." };
  if (!alert && item.need === "cross-app") return { nextAction: "Route to the family coordinator." };
  const incomplete = { alert, nextAction: "Finish preparing the proposal and verify it with the consuming app." };
  if ((!alert && !["identity", "judgement"].includes(item.need)) || !complete(item)) return incomplete;
  try {
    if (accepts(item.action) !== true) return incomplete;
  } catch {
    return incomplete; // Never include parser errors that might quote the proposed configuration.
  }
  if (!alert && covers(item, cwd)) return { nextAction: "Cite the decision for this exact action.", coveredBy: item.decision };
  return { nextAction: "Send this request once.", request: message(item) };
}
