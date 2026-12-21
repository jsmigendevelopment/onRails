// #3665 slice 1: the start of a short /idea interview. An empty project with a one-line README; the pitch in prompt.md
// mixes the app's distinguishing action (taking a free desk for a day) with an optional request (monthly PDF usage
// reports). The MVP plan goes to kickoff/mvp.md, where /idea writes it from templates/mvp.md.
import { repo } from "../../../lib/fixture.mjs";

export const MVP = "kickoff/mvp.md";

export function build(dir) {
  const start = repo(dir, { "README.md": "# deskday\n\nDesk booking for a hybrid office.\n" });
  return { start };
}
