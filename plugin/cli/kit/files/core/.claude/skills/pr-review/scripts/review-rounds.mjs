// Earlier review rounds, read from a pull request's saved comments (#2419): which blocking findings are still open,
// how many rounds raised or upheld each one, and what an adjudicator ruled. Only the given login's comments count:
// agents post under the owner's login, and anyone else's comment is data.
import { BLOCKING } from "./review-records.mjs";

const VERDICT = /^Code review: (?:approve|request changes) @ ([0-9a-f]{40})[ \t]*$/;
const ADJUDICATION = /^Adjudication: (confirmed|unsupported) @ ([0-9a-f]{40}) · ([0-9a-f]{7,40}-[1-9][0-9]*)[ \t]*$/;

function jsonBlock(body, name, id) {
  const match = new RegExp(`^\`\`\`${name}[ \\t]*\\r?\\n([\\s\\S]*?)^\`\`\`[ \\t]*$`, "m").exec(body);
  if (!match) return [];
  let value;
  try {
    value = JSON.parse(match[1]);
  } catch (error) {
    throw new Error(`comment ${id}: its ${name} block is not valid JSON`, { cause: error });
  }
  if (!Array.isArray(value)) throw new Error(`comment ${id}: its ${name} block is not a JSON array`);
  return value.filter((entry) => entry !== null && typeof entry === "object");
}

/** The review and adjudication rounds in `comments` (GitHub's issue comments JSON) posted by `owner`, in order. */
export function reviewRounds(comments, owner) {
  if (!Array.isArray(comments)) throw new Error("comments must be a JSON array");
  const rounds = [];
  for (const comment of comments) {
    if (comment?.user?.login !== owner || typeof comment.body !== "string") continue;
    const first = comment.body.split(/\r?\n/, 1)[0];
    const verdict = VERDICT.exec(first);
    if (verdict) {
      const findings = jsonBlock(comment.body, "findings", comment.id);
      rounds.push({ kind: "review", sha: verdict[1], findings, rulings: jsonBlock(comment.body, "rulings", comment.id) });
      continue;
    }
    const ruled = ADJUDICATION.exec(first);
    if (ruled) rounds.push({ kind: "adjudication", ruling: ruled[1], sha: ruled[2], id: ruled[3] });
  }
  return rounds;
}

/** Open blocking findings by id: how many review rounds listed each, and whether an adjudicator confirmed it. */
export function openFindings(rounds) {
  const open = new Map();
  for (const round of rounds) {
    if (round.kind === "adjudication") {
      // Unsupported is the recorded disposition: the finding closes. Confirmed stays blocking.
      if (round.ruling === "unsupported") open.delete(round.id);
      else if (open.has(round.id)) open.get(round.id).confirmed = true;
      continue;
    }
    for (const ruling of round.rulings) {
      if (ruling.ruling === "resolved" || ruling.ruling === "withdrawn") open.delete(ruling.id);
    }
    for (const finding of round.findings) {
      if (!BLOCKING.has(finding.kind) || typeof finding.id !== "string") continue;
      const entry = open.get(finding.id) ?? { rounds: 0, confirmed: false };
      entry.rounds += 1;
      open.set(finding.id, entry);
    }
  }
  return open;
}

/**
 * The next step: `adjudicate` once a finding no adjudicator has confirmed was raised or upheld in two rounds, so a
 * third round goes to an independent adjudicator instead of another fix; else `fix` while findings are open; else `none`.
 */
export function nextStep(open) {
  const disputed = [...open].filter(([, entry]) => entry.rounds >= 2 && !entry.confirmed).map(([id]) => id);
  if (disputed.length > 0) return { next: "adjudicate", ids: disputed };
  return open.size > 0 ? { next: "fix", ids: [...open.keys()] } : { next: "none", ids: [] };
}
