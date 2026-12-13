// #1990: stands in for evidence.mjs in the differential and fence tests when evidence-claims-split.test.mjs runs them.
// Each body they read goes to the live claims() and to main's, and the result they check is the live one.
import { claims as live } from "../../../.agents/skills/coordinate/scripts/evidence.mjs";
import { claims as main } from "./evidence-claims-main.mjs";

/** Every body the tests read, and those where the live claims() and main's differ. */
export const seen = [];
export const differ = [];

export function claims(body) {
  const got = live(body);
  seen.push(body);
  if (JSON.stringify(got) !== JSON.stringify(main(body))) differ.push(body);
  return got;
}
