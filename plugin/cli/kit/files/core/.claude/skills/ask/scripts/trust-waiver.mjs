// Proof for one opening REST issue body. Nothing from this path becomes edit metadata.
import { MAX_INPUT_BYTES, sh } from "./trust-io.mjs";
import { sameRepository, writersStatement } from "./trust-writers.mjs";

const positiveId = (value) => Number.isSafeInteger(value) && value > 0;
const nodeId = (value) => typeof value === "string" && value.length > 0 && !/[^a-z0-9_+=/-]/i.test(value);
const sha = (value) => typeof value === "string" && value.length === 40 && !/[^a-f0-9]/.test(value);
const apiRoot = (host) => host === "github.com" ? "https://api.github.com/" : `https://${host}/api/v3/`;

// gh --include and curl --include each frame one response with its status and headers.
function httpResponse(raw) {
  const boundary = raw.startsWith("HTTP/") && /\r?\n\r?\n/.exec(raw);
  if (!boundary) return null;
  const [line, ...headers] = raw.slice(0, boundary.index).split(/\r?\n/);
  const status = /^HTTP\/\d(?:\.\d)? ([1-5]\d\d)(?: [^\r\n]*)?$/.exec(line)?.[1];
  return status && headers.every((header) => /^[!#$%&'*+.^_\x60|~\w-]+:[^\r\n]*$/.test(header)) ? { status: Number(status), headers, body: raw.slice(boundary.index + boundary[0].length) } : null;
}

export function issueIdentity(record, target) {
  const { host, slug, number } = target;
  if (!sameRepository(target, { host, full_name: slug }) || !positiveId(record.number) || String(record.number) !== String(number) ||
      !positiveId(record.id) || !nodeId(record.node_id) ||
      record.pull_request != null || record.head != null ||
      typeof record.body !== "string" || !record.body.isWellFormed()) return null;
  const root = `${apiRoot(host)}repos/`;
  const scoped = (url, suffix) => typeof url === "string" && url.startsWith(root) && url.endsWith(suffix) &&
    url.slice(root.length, url.length - suffix.length).toLowerCase() === slug.toLowerCase();
  const { user } = record;
  if (!scoped(record.url, `/issues/${number}`) || !scoped(record.repository_url, "") ||
      !positiveId(user?.id) || !nodeId(user.node_id) || typeof user.login !== "string" || !["User", "Bot", "Organization"].includes(user.type)) return null;
  return JSON.stringify([record.id, record.node_id, record.body, record.comments, user.id, user.node_id, user.login,
    user.type, user.is_bot, user.__typename, record.performed_via_github_app?.id]);
}

function pageLinks(headers, url, alias, page) {
  const links = headers.filter((header) => /^link:/i.test(header));
  if (links.length > 1) throw new Error("ambiguous timeline links");
  const expected = { first: 1, prev: page - 1, next: page + 1 };
  const pages = {};
  for (const value of links[0]?.slice(5).split(",") ?? []) {
    const match = /^\s*<(https:\/\/[^<>?#\s]+)\?(?:per_page=100&page=([1-9]\d*)|page=([1-9]\d*)&per_page=100)>;\s*rel="(first|prev|next|last)"\s*$/.exec(value);
    if (!match) throw new Error("invalid timeline link");
    const [, path, forward, reverse, rel] = match;
    const num = Number(forward ?? reverse);
    if (![url, alias].includes(path.toLowerCase()) || !positiveId(num) || Object.hasOwn(pages, rel) ||
        (rel !== "last" && num !== expected[rel])) throw new Error("invalid timeline target");
    pages[rel] = num;
  }
  return pages;
}

function timelineEvents(read, root, repo, number, byId) {
  const route = `${byId}/issues/${number}/timeline`;
  const seen = new Set();
  const ordered = [];
  let last;
  for (let page = 1; page <= 20; page++) {
    const { json, headers } = read(`${route}?per_page=100&page=${page}`);
    if (!Array.isArray(json) || json.length === 0 || json.length > 100) return null;
    for (const entry of json) {
      if (typeof entry?.event !== "string" || !/^[a-z][a-z_-]*(?![\s\S])/.test(entry.event) || entry.event === "transferred") return null;
      const key = positiveId(entry.id) ? entry.id : nodeId(entry.node_id) ? entry.node_id
        : entry.event === "cross-referenced" && positiveId(entry.source?.issue?.id) ? JSON.stringify(entry)
        : entry.event === "committed" && sha(entry.sha) ? entry.sha : null;
      const ids = [key, ...(positiveId(entry.id) && nodeId(entry.node_id) ? [entry.node_id] : [])];
      if (key === null || ids.some((id) => seen.has(id))) return null;
      for (const id of ids) seen.add(id);
      ordered.push(JSON.stringify([key, entry.id, entry.node_id, entry.event]));
    }
    const links = pageLinks(headers, `${root}${route}`, `${root}${repo}/issues/${number}/timeline`.toLowerCase(), page);
    if (links.last !== undefined && last !== undefined && links.last !== last) return null;
    last ??= links.last;
    if (links.next === undefined) return last === undefined || last === page ? ordered : null;
    if (json.length !== 100 || (last !== undefined && links.next > last)) return null;
  }
  return null;
}

export function issueBodyWaiver(record, target, owner) {
  if (process.env.NODE_DEBUG !== undefined) return false;
  try {
    const { host, slug, number } = target;
    const identity = issueIdentity(record, target);
    if (!identity) return false;
    const root = apiRoot(host);
    const repo = `repos/${slug}`;
    const deadline = Date.now() + 10000;
    const token = sh("gh", ["auth", "token", "--hostname", host], { timeout: 5000 }).trim();
    if (!/^[a-z0-9_.-]+$/i.test(token)) return false;
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(GH|GITHUB)_(ENTERPRISE_)?TOKEN$/i.test(name)));
    let total = 0;
    const read = (path) => {
      const timeout = deadline - Date.now();
      if (timeout <= 0) throw new Error("proof timed out");
      // Skip curlrc and never enable redirects. Suppress the proxy CONNECT headers, so status is the first origin response.
      const raw = sh("curl", ["--disable", "--no-location", "--silent", "--include", "--globoff", "--suppress-connect-headers",
        "--proto", "=https", "--header", "@-", "--", root + path], {
        env, timeout, input: `Authorization: Bearer ${token}\nAccept: application/vnd.github+json\nCache-Control: no-cache\n`,
        countBytes: (bytes) => { if ((total += bytes) > MAX_INPUT_BYTES) throw new Error("proof too large"); },
      });
      const response = httpResponse(raw);
      if (response?.status !== 200) throw new Error("proof request failed");
      return { headers: response.headers, json: JSON.parse(response.body) };
    };
    const { json: repository } = read(repo);
    const repositoryId = repository.id;
    if (!sameRepository(target, { full_name: repository.full_name, host, redirected: false }) ||
        repository.owner?.login?.toLowerCase() !== slug.split("/")[0].toLowerCase() ||
        repository.owner.login.toLowerCase() !== owner.toLowerCase() || !positiveId(repositoryId)) return false;
    const byId = `repositories/${repositoryId}`;
    if (identity !== issueIdentity(read(`${byId}/issues/${number}`).json, target)) return false;
    // Offset pages can shift while a timeline is being read.
    const first = timelineEvents(read, root, repo, number, byId);
    const second = first && timelineEvents(read, root, repo, number, byId);
    if (!second || first.length !== second.length || first.some((event, i) => event !== second[i])) return false;
    // Read the default tip on both sides of the no-ref Contents read and pin the tree to that tip.
    const tip = () => {
      const { json } = read(byId);
      if (json.id !== repositoryId || !sameRepository(target, { full_name: json.full_name, host })) return null;
      return read(`${byId}/commits?per_page=1`).json?.[0];
    };
    const before = tip();
    const treeSha = before?.commit?.tree?.sha;
    if (!sha(before?.sha) || !sha(treeSha)) return false;
    const { json: contents } = read(`${byId}/contents/docs/profile.toml`);
    const { json: tree } = read(`${byId}/git/trees/${treeSha}?recursive=1`);
    const after = tip();
    const entries = tree.tree?.filter((entry) => entry?.path === "docs/profile.toml");
    return before.sha === after?.sha && treeSha === after.commit?.tree?.sha && tree.sha === treeSha &&
      tree.truncated === false && entries?.length === 1 && writersStatement(contents, target, entries[0]);
  } catch {
    return false;
  }
}
