// Go adapter for audit-inventory.mjs (#3634 slice 2): the selected build list comes only from a trusted offline
// `go list -m -json all` export. go.mod, go.work, go.sum, `go mod graph` and vendor/modules.txt add the request,
// the replace directive's source, integrity, route and vendoring, and never stand in for the selection.
// Pure: it parses the text it is given and runs no go command.

/** The objects of a `go list -m -json` stream (concatenated JSON objects), or of a JSON array. */
export function parseModules(text) {
  if (Array.isArray(text)) return text;
  const out = [];
  let depth = 0, start = -1, inString = false, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{" && depth++ === 0) start = i;
    else if (ch === "}" && --depth === 0) out.push(JSON.parse(text.slice(start, i + 1)));
  }
  if (depth !== 0 || inString) throw new Error("unterminated module export");
  return out;
}

/** The directive lines of a go.mod or go.work file, block or single form, as [verb, words] rows. */
function directives(text = "") {
  const rows = [];
  let block = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\/\/.*$/, "").trim();
    if (!line) continue;
    if (block) {
      if (line === ")") block = null;
      else rows.push([block, line.split(/\s+/)]);
      continue;
    }
    const [verb, ...rest] = line.split(/\s+/);
    if (rest[0] === "(" && rest.length === 1) block = verb;
    else rows.push([verb, rest]);
  }
  return rows;
}

/** require and replace lines of one go.mod or go.work: { requires: Map(path → version), replaces: Set(path) }. */
function declaredGo(text) {
  const requires = new Map(), replaces = new Set();
  for (const [verb, words] of directives(text)) {
    if (verb === "require" && words.length >= 2) requires.set(words[0], words[1]);
    if (verb === "replace" && words.includes("=>")) replaces.add(words[0]);
  }
  return { requires, replaces };
}

/** go.sum hashes by "path version" (module zip lines only, not /go.mod lines). */
function sums(text = "") {
  const map = new Map();
  for (const line of text.split("\n")) {
    const [path, version, hash] = line.trim().split(/\s+/);
    if (path && version && hash && !version.endsWith("/go.mod")) map.set(`${path} ${version}`, hash);
  }
  return map;
}

/** Shortest route from the target's main module, over `go mod graph` edges that leave a selected version only. */
function routes(graph, main, selected) {
  if (!graph) return new Map();
  const edges = new Map();
  for (const line of graph.split("\n")) {
    const [from, to] = line.trim().split(/\s+/);
    if (!from || !to) continue;
    const [fromPath, fromVersion] = from.split("@");
    if (fromVersion !== undefined && selected.get(fromPath) !== fromVersion) continue;
    const toPath = to.split("@")[0];
    if (!edges.has(fromPath)) edges.set(fromPath, []);
    edges.get(fromPath).push(toPath);
  }
  const found = new Map([[main, [main]]]);
  const queue = [main];
  while (queue.length) {
    const at = queue.shift();
    for (const next of edges.get(at) ?? []) {
      if (found.has(next)) continue;
      found.set(next, [...found.get(at), next]);
      queue.push(next);
    }
  }
  return found;
}

/** "path version" pairs vendor/modules.txt lists (its "# path version" lines). */
function vendored(text = "") {
  return new Set(text.split("\n").filter((l) => l.startsWith("# ")).map((l) => l.slice(2).trim().split(/\s+/).slice(0, 2).join(" ")));
}

/**
 * The uses, gaps and exclusions of one Go target. `go` is { modules, gomod, gowork, gosum, graph, vendor }: the
 * `go list -m -json all` export (text or array) and the text of each file; `target.module` is its main module path.
 */
export function goUses(target) {
  const go = target.go ?? {};
  const out = { uses: [], gaps: [], exclusions: [] };
  const gap = (reason) => out.gaps.push({ target: target.name, ecosystem: "go", reason });
  if (go.modules === undefined) {
    gap("no trusted go list -m -json all export: go.mod minimums and go.sum entries are not the selected build");
    return out;
  }
  let modules;
  try {
    modules = parseModules(go.modules);
  } catch (err) {
    gap(`unreadable go list -m -json all export: ${err.message}`);
    return out;
  }
  const mains = new Set(modules.filter((m) => m.Main).map((m) => m.Path));
  const main = target.module ?? [...mains][0];
  const selected = new Map(modules.filter((m) => !m.Main).map((m) => [m.Path, m.Version]));
  const mod = declaredGo(go.gomod), work = declaredGo(go.gowork);
  const hashes = sums(go.gosum), inVendor = vendored(go.vendor);
  const route = routes(go.graph, main, selected);
  const used = new Set();
  for (const m of modules) {
    if (m.Main) continue;
    if (go.graph && !route.has(m.Path)) {
      out.exclusions.push({ target: target.name, ecosystem: "go", name: m.Path, version: m.Version, reason: "selected in the workspace but not reached from this target" });
      continue;
    }
    const r = m.Replace;
    const built = r ? `${r.Path} ${r.Version ?? ""}`.trim() : `${m.Path} ${m.Version}`;
    used.add(built);
    out.uses.push({
      ecosystem: "go", target: target.name, workspace: target.workspace ?? "", name: m.Path, requested: mod.requires.get(m.Path) ?? null,
      resolved: { version: m.Version ?? null, source: r ? (r.Version ? r.Path : `dir:${r.Path}`) : m.Path, integrity: (r ? r.Sum : m.Sum) ?? hashes.get(built) ?? null },
      replacement: r ? { kind: "replace", path: r.Path, ...(r.Version ? { version: r.Version } : { dir: true }), declaredIn: work.replaces.has(m.Path) ? "go.work" : mod.replaces.has(m.Path) ? "go.mod" : "export" } : null,
      route: route.get(m.Path) ?? null, use: "production", form: inVendor.has(`${m.Path} ${m.Version}`) ? "vendored" : "module",
    });
  }
  for (const pair of hashes.keys()) {
    if (!used.has(pair)) {
      const [name, version] = pair.split(" ");
      out.exclusions.push({ target: target.name, ecosystem: "go", name, version, reason: "go.sum entry for a version this build does not select" });
    }
  }
  return out;
}
