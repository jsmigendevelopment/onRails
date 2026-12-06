// The exfil check's `host` family (#1482): an added web address, IP address, or host given to a socket, DNS or network
// command, whose host is new to main. Every added text line is read, Markdown too: skill text is instruction an agent
// runs. A host is old when main's root allowed-domains.txt allows it, or when the same reader finds that exact name in
// a non-test file at the merge base. Only the closing issue's `Allows: host <name>` (or `*.<domain>`, its subdomains)
// allows a new one. Host rules are the pack's `check:domains` rules (stacks/tanstack-start/scripts/domains/hosts.ts),
// read by exfil-hosts-read.mjs, except the names no server answers: only the issue's list, so `*.example.net` counts.
// Not seen: a host built at run time, and a bare name outside a host position (prose such as "see README.md" would
// read as one). The pr-security review reads every added host for those.
import { NOT_BASE, LOCAL_ONLY, hunks, locate, printable } from "./exfil.mjs";
import { addresses, hasDomainDot, parse, readHost } from "./exfil-hosts-read.mjs";
import { localMergeBase } from "./lane-evidence.mjs";
import { checkoutRoot, git } from "./pr-size-trust.mjs";

/** Names no server answers (RFC 2606 and 6761), and the machine itself. */
const EXEMPT = ["localhost", "invalid", "example", "test", "example.com"];
const LOOPBACK = /^(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|::1)$/;
const UNREADABLE = "unreadable host";
const IGNORE_FILE = /(?:^|\/)\.(?:git|docker|npm|prettier|eslint)ignore$/;

/** True when `host` (as the parser reads it) needs no allow-line. */
export const exempt = (host) => LOOPBACK.test(host) || EXEMPT.some((s) => host === s || host.endsWith(`.${s}`));

/** A host as printed: only letters, digits and `.-_:*[]` stay; cut at 60 characters (as hosts.ts prints one). */
const shown = (host) => host.slice(0, 60).replace(/[^\w.:*[\]-]/gu, (c) => `\\u{${c.codePointAt(0).toString(16)}}`);

// What a protocol-relative host outside a string may hold, so a regex literal is not read as one (hosts.ts).
const LOOSE_HOST = /^(?:[\w.%:[\],;)-]|\P{ASCII})+$/u;

function hostShaped(text) {
  if (text.startsWith("[")) return true;
  try {
    return hasDomainDot(new URL(`https://${text}`).hostname);
  } catch {
    return hasDomainDot(text); // The parser refuses it: a dotted name is still reported, as unreadable.
  }
}

/** The hosts one address names, as [{ host, dynamic }] or "unreadable" (the judge in hosts.ts, without the list). */
function addressHosts(address) {
  const { host } = address;
  if (address.relative && !address.joined && !hostShaped(host.replaceAll("\\.", "."))) return [];
  if (address.loose && !LOOSE_HOST.test(host)) return [];
  if (address.tooLong || address.joined) return "unreadable";
  const named = readHost(host);
  if (named === "unreadable" || named.some((n) => n.hidden)) return "unreadable";
  return named;
}

const IPV4 = /(?<![\w.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\w.])/g;
// Calls that take a host: node's net, tls and dns, Python's socket and dnspython, Go's net and tls.
const HOST_CALL = /(?:\b(?:net|tls)\s*\.\s*(?:connect|createConnection|Dial\w*|Lookup\w*|Resolve(?:TCP|UDP|IP)Addr)|\bdns(?:\s*\.\s*promises)?\s*\.\s*(?:lookup\w*|resolve\w*|reverse)|\bsocket\s*\.\s*(?:create_connection|gethostbyname(?:_ex)?|getaddrinfo|gethostbyaddr)|\.connect(?:_ex)?|\bresolver\s*\.\s*(?:resolve|query))\s*\(([^\n]{0,300})/g;
// `host:`, `hostname =`, `API_HOST=`, `"db-server":` and the like.
const HOST_KEY = /(?<![\w$-])["']?(?:[\w$-]*[_-])?(?:host|hostname|servername|server|endpoint|addr|address)["']?\s*[:=]\s*(?:(["'`])([^"'`\n]{1,255})\1|([\w.:-]{1,255})\s*$)/gim;
const QUOTED = /(["'`])([^"'`\n]{1,255})\1/g;
// Shell commands that reach a host named as an argument.
const HOST_COMMAND = /(?:^|[\s;|&(`$])(?:curl|wget|nc|ncat|netcat|socat|telnet|ssh|scp|sftp|rsync|dig|nslookup|ping|ftp|git[ \t]+(?:clone|fetch|pull|push|ls-remote|remote[ \t]+add|submodule[ \t]+add))(?=[ \t])([^\n;|&]{0,300})/gm;
const DEV_TCP = /\/dev\/(?:tcp|udp)\/([^/\s"'`]{1,255})\//g;

/** The hosts in one argument of a host position (`h`, `h:443`, `user@h:path`, `[::1]`); none unless it holds a dot. */
function argumentHosts(text) {
  const value = text.slice(text.lastIndexOf("@") + 1).split("/")[0];
  if (!hasDomainDot(value) && !value.startsWith("[")) return [];
  const named = readHost(value);
  return named === "unreadable" ? "unreadable" : named.filter((n) => !n.dynamic);
}

/** Every host `text` names, as { from, to, host, dynamic? } with `host` UNREADABLE when it can't be read. */
export function hostsIn(text) {
  const found = [];
  const add = (from, to, read) => {
    if (read === "unreadable") found.push({ from, to, host: UNREADABLE });
    else for (const { host, dynamic } of read) found.push({ from, to, host: host.toLowerCase(), dynamic });
  };
  const verdicts = new Map(); // Once per distinct address, as hosts.ts does.
  for (const address of addresses(text)) {
    const key = JSON.stringify([address.relative, address.loose, address.tooLong, address.joined, address.host]);
    if (!verdicts.has(key)) verdicts.set(key, addressHosts(address));
    add(address.index, address.index + 7, verdicts.get(key));
  }
  for (const m of text.matchAll(IPV4)) add(m.index, m.index + m[0].length - 1, [{ host: parse(m[0]) }]);
  for (const m of text.matchAll(HOST_CALL)) {
    const at = m.index + m[0].length - m[1].length;
    for (const q of m[1].matchAll(QUOTED)) add(at + q.index, at + q.index + q[0].length - 1, argumentHosts(q[2]));
  }
  for (const m of text.matchAll(HOST_KEY)) add(m.index, m.index + m[0].length - 1, argumentHosts(m[2] ?? m[3]));
  for (const m of text.matchAll(HOST_COMMAND)) {
    // Every dotted argument counts, an option's value too: the same letter takes a value in one tool and not another,
    // so skipping values would let `curl -i <host>` through. Only an option, a path and curl's `@file` are skipped.
    let at = m.index + m[0].length - m[1].length;
    for (const word of m[1].split(/(\s+)/)) {
      const token = word.replace(/^["'`(]+|["'`).,:;!?]+$/g, ""); // Quotes, and a sentence's end in prose.
      if (/^[^-@./~$\s]/.test(token) && !/^[a-z][\w+.-]*:\/\//i.test(token)) add(at, at + word.length - 1, argumentHosts(token));
      at += word.length;
    }
  }
  for (const m of text.matchAll(DEV_TCP)) add(m.index, m.index + m[0].length - 1, argumentHosts(m[1]));
  return found.filter(({ host }) => host === UNREADABLE || !exempt(host));
}

/** Every new-host candidate in the API's file list's added lines, as { file, line, host, dynamic }. */
export function hostCandidates(files) {
  const found = new Map();
  for (const { filename, patch } of files) {
    if (typeof patch !== "string" || IGNORE_FILE.test(filename)) continue;
    const file = printable(filename);
    for (const { start, text, added } of hunks(patch)) {
      const first = locate(text, added);
      for (const { from, to, host, dynamic } of hostsIn(text)) {
        const at = first(from, Math.min(to, text.length - 1));
        if (at < 0) continue;
        const thing = dynamic ? `*${host}` : host;
        found.set(JSON.stringify([file, start + at, thing]), { file, line: start + at, host, dynamic: Boolean(dynamic), thing });
      }
    }
  }
  return [...found.values()];
}

/** allowed-domains.txt as { exact, wildcard }: one domain a line, `*.domain` for its subdomains, `#` a comment. */
export function parseList(text) {
  const list = { exact: new Set(), wildcard: [] };
  for (const raw of text.split("\n")) {
    const entry = raw.replace(/#.*/, "").trim().toLowerCase();
    if (!/^(?:\*\.)?[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(entry)) continue;
    if (entry.startsWith("*.")) list.wildcard.push(entry.slice(2));
    else list.exact.add(entry);
  }
  return list;
}

/** True when an allow-line or list entry `name` covers the host: exactly, or `*.domain` for a subdomain only. A
 * dynamic host is the fixed end of a name built at run time (`.cdn.example.dev`), so only `*.domain` covers it. */
export function covers(name, host, dynamic = false) {
  const entry = name.toLowerCase();
  if (host === UNREADABLE) return false;
  return entry.startsWith("*.") ? host.endsWith(entry.slice(1)) : !dynamic && entry === host;
}

/** What main knows at the pull request's merge base, from this checkout: the root allowed-domains.txt and which of
 * `wanted` the reader finds in a non-test file. Throws when the merge base can't be read. */
export function baseHosts(base, head, wanted) {
  const from = localMergeBase(base, head);
  if (!from) throw new Error("the merge base can't be read from this checkout, so no host can be shown to be old");
  const local = (args) => git(args, { cwd: checkoutRoot(), env: LOCAL_ONLY });
  const list = local(["ls-tree", "--name-only", from, "--", "allowed-domains.txt"]).trim()
    ? parseList(local(["cat-file", "blob", `${from}:allowed-domains.txt`])) : parseList("");
  const seen = new Set();
  const names = [...wanted].filter((h) => h !== UNREADABLE);
  if (!names.length) return { list, seen };
  let listed = "";
  try {
    // A fixed-string search narrows the files; the reader decides. A name it can't find is new: that fails closed.
    listed = local(["grep", "-z", "-l", "-I", "-i", "-F", ...names.flatMap((h) => ["-e", h]), from]);
  } catch (error) {
    if (error.status !== 1) throw error; // 1 is no match.
  }
  const paths = listed.split("\0").map((entry) => entry.slice(entry.indexOf(":") + 1)).filter((path) => path && !NOT_BASE.test(path));
  // Whole files, read back in one git call per 500 paths rather than one per file: every line, as `<rev>:<path>\0<line>\n`.
  for (let i = 0; i < paths.length; i += 500) {
    const out = local(["grep", "-z", "-I", "-e", "", from, "--", ...paths.slice(i, i + 500).map((path) => `:(literal)${path}`)]);
    const files = new Map();
    for (let at = 0; at < out.length;) {
      const name = out.indexOf("\0", at), end = out.indexOf("\n", name);
      const path = out.slice(at + from.length + 1, name);
      if (!files.has(path)) files.set(path, []);
      files.get(path).push(out.slice(name + 1, end < 0 ? out.length : end));
      at = end < 0 ? out.length : end + 1;
    }
    for (const lines of files.values()) for (const { host, dynamic } of hostsIn(lines.join("\n"))) if (!dynamic && wanted.has(host)) seen.add(host);
  }
  return { list, seen };
}

/** The `host` findings to judge: { file, line, thing, family, allow, host, dynamic }, each new to main. */
export function hostFindings(files, base, head) {
  const candidates = hostCandidates(files);
  if (!candidates.length) return [];
  const { list, seen } = baseHosts(base, head, new Set(candidates.filter((c) => !c.dynamic).map((c) => c.host)));
  const known = (c) => [...list.exact].some((e) => covers(e, c.host, c.dynamic)) || list.wildcard.some((w) => covers(`*.${w}`, c.host, c.dynamic)) || (!c.dynamic && seen.has(c.host));
  return candidates.filter((c) => !known(c)).sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
    .map(({ file, line, host, dynamic, thing }) => ({ file, line, host, dynamic, family: "host", thing: shown(thing), allow: thing }));
}
