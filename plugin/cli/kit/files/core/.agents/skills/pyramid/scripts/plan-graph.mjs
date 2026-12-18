// How the current pass's steps depend on each other (#2409), for check-plan.mjs. A loop, or a wait for a later pass,
// is an error: no builder can start it. A need nothing earlier makes, or two dependent steps with one try line, is a
// warning: the agent reads it and fixes the plan if it agrees.
const key = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");
const where = (step) => `step ${step.id || "?"} (line ${step.line})`;

/** Every loop in the After cells, each once, as a list of step numbers that starts and ends on the same step. */
export function cycles(steps) {
  const byId = new Map(steps.filter((s) => s.id).map((s) => [s.id, s]));
  const state = new Map(), found = [], reported = new Set();
  const visit = (id, path) => {
    state.set(id, "open");
    path.push(id);
    for (const next of byId.get(id).after) {
      if (!byId.has(next) || next === id) continue; // a missing step and a step after itself are their own errors
      if (state.get(next) === "open") {
        const loop = path.slice(path.indexOf(next));
        const seen = [...loop].sort().join(",");
        if (!reported.has(seen)) { reported.add(seen); found.push([...loop, next]); }
      } else if (!state.has(next)) visit(next, path);
    }
    path.pop();
    state.set(id, "done");
  };
  for (const id of byId.keys()) if (!state.has(id)) visit(id, []);
  return found;
}

/** Adds the dependency errors and warnings for the steps of the pass marked building (pass is its number, or null). */
export function checkGraph(steps, pass, problem, warn) {
  for (const step of steps) {
    for (const later of step.afterPasses.filter((p) => pass !== null && p > pass)) {
      problem(where(step), `comes after pass ${later}, which is later than this pass (${pass}). A step waits only for steps in this pass, or for a pass that is done`);
    }
  }
  for (const loop of cycles(steps)) problem("plan", `steps ${loop.join(" → ")} wait for each other in a loop. Cut the loop: one of them must come first`);
  const made = new Set();
  for (const step of steps) {
    for (const need of step.needs.filter((n) => !made.has(key(n)))) {
      warn(where(step), `needs "${need}", which no earlier step makes. Put the step that makes it first, and name it in that step's Makes cell`);
    }
    for (const thing of step.makes) made.add(key(thing));
  }
  for (let i = 1; i < steps.length; i++) {
    const [before, step] = [steps[i - 1], steps[i]];
    if (step.after.includes(before.id) && key(step.tryIt) && key(step.tryIt) === key(before.tryIt)) {
      warn(where(step), `waits for step ${before.id} and has the same try line. Join the two steps, or say what step ${step.id} lets a person do on its own`);
    }
  }
}
