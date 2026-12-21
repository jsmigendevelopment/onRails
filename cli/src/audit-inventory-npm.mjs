// npm adapter for audit-inventory.mjs (#3634 slice 2): walks one workspace's manifest through package-lock.json's
// `packages` map the way Node resolves a require, so each use carries the version actually installed and its route.
// Pure: it reads the parsed manifests and lock it is given and never runs a package script or touches the network.

/** Manifest fields in walk order, with the use each one gives its packages. */
const FIELDS = [["dependencies", "production"], ["optionalDependencies", "optional"], ["peerDependencies", "peer"], ["devDependencies", "development"]];

/** The folder Node searches next: out of the enclosing node_modules package, else up one path segment. */
function up(base) {
  const m = base.match(/^(.*?)\/?node_modules\/(?:@[^/]+\/)?[^/]+$/);
  if (m) return m[1];
  const i = base.lastIndexOf("/");
  return i < 0 ? "" : base.slice(0, i);
}

/** The lock key Node would load `name` from when required inside `from`, or null when the lock has none. */
export function locate(packages, from, name) {
  for (let base = from; ; base = up(base)) {
    const key = `${base ? `${base}/` : ""}node_modules/${name}`;
    if (Object.hasOwn(packages, key)) return key;
    if (!base) return null;
  }
}

/** npm `overrides` as flat rules: the parents a use must be reached through, the package name and the forced spec. */
export function overrideRules(overrides, parents = []) {
  const rules = [];
  for (const [key, value] of Object.entries(overrides ?? {})) {
    const name = key.replace(/(?<=.)@.*$/, "");
    if (typeof value === "string") rules.push({ parents, name, spec: value });
    else if (value && typeof value === "object") {
      if (typeof value["."] === "string") rules.push({ parents, name, spec: value["."] });
      rules.push(...overrideRules(Object.fromEntries(Object.entries(value).filter(([k]) => k !== ".")), [...parents, name]));
    }
  }
  return rules;
}

/** The override that forced this use, when its parents appear in order along the route. */
function overrideFor(rules, route, name) {
  const above = route.slice(1, -1);
  const rule = rules.filter((r) => r.name === name).reverse().find((r) => {
    let i = 0;
    for (const step of above) if (step === r.parents[i]) i++;
    return i === r.parents.length;
  });
  return rule ? { kind: "override", spec: rule.spec } : null;
}

/** A child's use: anything under a development route stays development; else the field decides, dependencies inherit. */
const childUse = (parent, field) => (parent === "development" ? "development" : field === "dependencies" ? parent : FIELDS.find(([f]) => f === field)[1]);

/** The declared dependencies of one manifest or lock entry, as [name, spec, field, optional] rows. */
function declared(entry) {
  const rows = [];
  for (const [field] of FIELDS) {
    for (const [name, spec] of Object.entries(entry?.[field] ?? {})) {
      const optional = field === "optionalDependencies" || entry.peerDependenciesMeta?.[name]?.optional === true;
      rows.push([name, spec, field, optional]);
    }
  }
  return rows;
}

/**
 * The uses, gaps and exclusions of one npm target: its workspace manifest walked through the lock.
 * `npm` is { manifests: { [workspacePath]: package.json }, lock: package-lock.json }; "" is the root manifest.
 */
export function npmUses(target) {
  const { manifests = {}, lock } = target.npm ?? {};
  const where = target.workspace ?? "";
  const out = { uses: [], gaps: [], exclusions: [], reached: new Set() };
  if (!lock || typeof lock.packages !== "object" || lock.packages === null) {
    out.gaps.push({ target: target.name, ecosystem: "npm", reason: `unsupported lock format: lockfileVersion ${lock?.lockfileVersion ?? "none"} has no packages map` });
    return out;
  }
  const manifest = Object.hasOwn(manifests, where) ? manifests[where] : null;
  if (!manifest) {
    out.gaps.push({ target: target.name, ecosystem: "npm", reason: `no manifest supplied for workspace "${where}"` });
    return out;
  }
  const { packages } = lock;
  const rules = overrideRules(manifests[""]?.overrides);
  const top = manifest.name ?? (where || "root");
  const seen = new Set();
  const queue = declared(manifest).filter(([, , field]) => field !== "devDependencies" || target.dev !== false)
    .map(([name, spec, field, optional]) => ({ from: where, name, spec, use: FIELDS.find(([f]) => f === field)[1], optional, route: [top] }));
  while (queue.length) {
    const step = queue.shift();
    const route = [...step.route, step.name];
    let key = locate(packages, step.from, step.name);
    if (!key) {
      const row = { target: target.name, ecosystem: "npm", name: step.name, requested: step.spec, use: step.use, route };
      if (step.optional) out.exclusions.push({ ...row, reason: `optional ${step.use} not installed` });
      else out.gaps.push({ ...row, reason: "no lock entry for this dependency" });
      continue;
    }
    if (seen.has(`${key}\0${step.use}`)) continue;
    seen.add(`${key}\0${step.use}`);
    out.reached.add(key);
    let entry = packages[key];
    if (entry.link && typeof entry.resolved === "string") {
      key = entry.resolved;
      out.reached.add(key);
      entry = { ...(Object.hasOwn(packages, key) ? packages[key] : {}), ...(Object.hasOwn(manifests, key) ? manifests[key] : {}) };
    }
    out.uses.push({
      ecosystem: "npm", target: target.name, workspace: where, name: step.name, requested: step.spec,
      resolved: { version: entry.version ?? null, source: entry.resolved ?? null, integrity: entry.integrity ?? null, location: key },
      replacement: overrideFor(rules, route, step.name), route, use: step.use, form: entry.inBundle ? "vendored" : "installed",
    });
    for (const [name, spec, field, optional] of declared(entry)) {
      if (field === "devDependencies") continue; // an installed package's own dev tools are never installed
      queue.push({ from: key, name, spec, use: childUse(step.use, field), optional, route });
    }
  }
  return out;
}
