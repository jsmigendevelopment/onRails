// The structured draft mode of check-filing.mjs (#3634): a public issue draft is exportable only when every field it
// would publish is clean and every fact it cites can be reproduced from public material. A draft is a JSON file:
//   { "title": "", "body": "", "links": [""], "metadata": {},
//     "attachments": [{ "name": "", "format": "text/markdown", "content": "" | "path": "", "alt": "" }],
//     "sources": [{ "ref": "https://...", "visibility": "public" }] }
// Two checks, independent of each other: the restricted-term and private-name scans over every string the draft holds,
// and an allowlist of public sources for every link and cited source. Unknown visibility, an unreadable or unsupported
// attachment and an unknown field all count as unavailable. A problem names the field by position, never its text.
// Reads only the draft and the attachments it names: nothing is posted and nothing is written.
import { readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { scan as scanPrivate } from "../../ask/scripts/private-names.mjs";

const FIELDS = new Set(["title", "body", "links", "metadata", "attachments", "sources"]);
const ATTACHMENT_FIELDS = new Set(["name", "format", "content", "path", "alt"]);
const SOURCE_FIELDS = new Set(["ref", "visibility"]);
// Text the scanners can read in full. An image, archive, PDF or any other binary can hide a name the scan can't see.
const FORMATS = new Map([
  ["text/markdown", [".md"]], ["text/plain", [".txt", ".log"]], ["application/json", [".json"]],
  ["text/csv", [".csv"]], ["text/x-diff", [".diff", ".patch"]],
]);
const EXTENSIONS = new Set([...FORMATS.values()].flat());
// Every section a public draft needs so a stranger can reproduce and judge the change.
const SECTIONS = [
  ["a local reproduction section", /^#{2,4}[ \t]+[^\n]*reproduc/im],
  ["acceptance check IDs", /\bAC-(?:\d+-)?\d+\b/],
  ["a Modules line", /\bModules:/i],
  ["an Out of scope fence", /^#{2,4}[ \t]+Out of scope\b/im],
  ["a Dependencies section", /^#{2,4}[ \t]+Dependencies\b/im],
  ["a Rollback section", /^#{2,4}[ \t]+Rollback\b/im],
];
const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s<>()"'`\]]+|\b(?:data|javascript|file|vbscript):[^\s<>()"'`\]]+/gi;
const MD_TARGET = /\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const HTML_TARGET = /\b(?:href|src|srcset|poster|data)\s*=\s*["']?([^"'\s>]+)/gi;
const IMAGE = /!\[[^\]]*\]\(|<img\b|<picture\b|<video\b|<object\b|<embed\b|<iframe\b/i;

// A link's text with percent escapes undone up to three times, so %25-wrapped text is read as well.
function decodings(text) {
  const out = [text];
  for (let i = 0; i < 3; i++) {
    let next;
    try { next = decodeURIComponent(out[out.length - 1]); } catch { break; } // Malformed: the readings so far stand.
    if (next === out[out.length - 1]) break;
    out.push(next);
  }
  return out;
}

/** Every link target the text names: bare URLs, Markdown and HTML targets, and scheme-only ones like data:. */
export function linksIn(text) {
  const found = [...text.matchAll(URL_IN_TEXT)].map((m) => m[0]);
  for (const re of [MD_TARGET, HTML_TARGET]) for (const m of text.matchAll(re)) found.push(m[1]);
  return [...new Set(found.map((link) => link.replace(/[.,;:!?]+$/, "")))];
}

/** True when the link is an https URL under one of the allowed prefixes, or an in-page anchor. */
export function approvedLink(link, allow) {
  if (/^#[\w-]*$/.test(link)) return true;
  let url;
  try { url = new URL(link); } catch { return false; } // Relative or malformed: nothing proves it public.
  if (url.protocol !== "https:" || url.username || url.password) return false;
  // Decoded, then parsed again, so an escaped ../ (%2F..%2F) can't climb out of an allowed prefix.
  let plain;
  try { plain = new URL(decodings(url.href).at(-1)).href.toLowerCase(); } catch { return false; }
  if (/\/\.{1,2}(?:\/|$)|\\/.test(plain)) return false;
  return allow.some((prefix) => {
    const p = prefix.toLowerCase();
    return plain === p.replace(/\/$/, "") || plain.startsWith(p.endsWith("/") ? p : `${p}/`);
  });
}

// Every string in a JSON value, object keys included, each tagged with one field label for the whole value.
function strings(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) { out.push(k); strings(v, out); }
  return out;
}

function attachmentText(item, at, baseDir, problems) {
  const where = `attachments[${at}]`;
  if (!item || typeof item !== "object" || Array.isArray(item)) return problems.push(`${where} is not an object`), null;
  if (Object.keys(item).some((k) => !ATTACHMENT_FIELDS.has(k))) problems.push(`${where} has a field the check doesn't know`);
  const name = typeof item.name === "string" ? item.name : "";
  const ext = /\.[A-Za-z0-9]+$/.exec(name)?.[0]?.toLowerCase();
  const formatOk = FORMATS.has(item.format) && FORMATS.get(item.format).includes(ext);
  if (!name || !formatOk || !EXTENSIONS.has(ext)) problems.push(`${where} is not a supported text format (${[...FORMATS.keys()].join(", ")}, with a matching file extension)`);
  if (typeof item.content === "string" && item.path === undefined) return item.content;
  if (typeof item.path !== "string" || item.content !== undefined) return problems.push(`${where} needs exactly one of content or path`), null;
  try {
    const file = isAbsolute(item.path) ? item.path : resolve(baseDir, item.path);
    return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file));
  } catch {
    return problems.push(`${where} can't be read as UTF-8 text, so it counts as unavailable`), null;
  }
}

/**
 * Checks a parsed draft. terms: the restricted list; matcher: private-names' compiled matcher; allow: public URL
 * prefixes; restrictedHit(text, terms): the 1-based term numbers named. Returns the problems, [] when exportable.
 */
export function validateDraft(draft, { terms, matcher, allow, baseDir, restrictedHit, otherNamedReference }) {
  const problems = [];
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) return ["the draft is not a JSON object"];
  if (Object.keys(draft).some((k) => !FIELDS.has(k))) problems.push("the draft has a top-level field the check doesn't know, so it can't vouch for it");
  for (const key of ["title", "body"]) if (typeof draft[key] !== "string" || !draft[key].trim()) problems.push(`${key} is missing or empty`);
  for (const key of ["links", "attachments", "sources"]) if (draft[key] !== undefined && !Array.isArray(draft[key])) problems.push(`${key} is not a list`);

  // Every field the export would carry, as [label, text]. A label is a position, never the field's own text.
  const fields = [["title", draft.title], ["body", draft.body]].filter(([, t]) => typeof t === "string");
  const list = (key) => (Array.isArray(draft[key]) ? draft[key] : []);
  list("links").forEach((link, i) => (typeof link === "string" ? fields.push([`links[${i}]`, link]) : problems.push(`links[${i}] is not text`)));
  if (draft.metadata !== undefined) strings(draft.metadata).forEach((text) => fields.push(["metadata", text]));
  list("attachments").forEach((item, i) => {
    const text = attachmentText(item, i, baseDir, problems);
    if (item && typeof item === "object") {
      for (const key of ["name", "alt", "format", "path"]) if (typeof item[key] === "string") fields.push([`attachments[${i}].${key}`, item[key]]);
    }
    if (text !== null) fields.push([`attachments[${i}].content`, text]);
  });
  list("sources").forEach((source, i) => {
    const where = `sources[${i}]`;
    if (!source || typeof source !== "object" || Array.isArray(source)) return void problems.push(`${where} is not an object`);
    if (Object.keys(source).some((k) => !SOURCE_FIELDS.has(k))) problems.push(`${where} has a field the check doesn't know`);
    if (source.visibility !== "public") problems.push(`${where} has unknown or non-public visibility, so it counts as unavailable`);
    if (typeof source.ref !== "string") return void problems.push(`${where} has no ref`);
    fields.push([`${where}.ref`, source.ref]);
    if (!approvedLink(source.ref, allow)) problems.push(`${where} is not on the public source allowlist`);
  });

  // The restricted-term and private-name scans, over every reading of every field.
  const restricted = new Set(), privateHits = new Set();
  for (const [label, text] of fields) {
    for (const reading of decodings(text)) {
      if (otherNamedReference(reading)) problems.push(`${label} uses an HTML named character reference other than &amp; &lt; &gt; &quot; &apos;`);
      for (const n of restrictedHit(reading, terms)) restricted.add(`restricted term ${n} in ${label}`);
      for (const hit of scanPrivate(matcher, reading, label)) privateHits.add(`private ${hit.id ? `${hit.kind.replace(/s$/, "")} #${hit.id}` : "home folder path"} in ${label}`);
    }
  }
  problems.push(...restricted, ...privateHits);

  // The allowlist, separately: a clean link still has to point at public material.
  for (const [label, text] of fields) {
    if (label.startsWith("sources[") || label === "metadata") continue;
    if (label.endsWith(".content") || label === "body") if (IMAGE.test(text)) problems.push(`${label} embeds an image or media file, which the scan can't read`);
    const links = label.startsWith("links[") ? [text] : linksIn(text);
    links.forEach((link, i) => { if (!approvedLink(link, allow)) problems.push(`${label} link ${i + 1} is not on the public source allowlist`); });
  }
  for (const text of strings(draft.metadata ?? {})) {
    if (linksIn(text).some((link) => !approvedLink(link, allow))) { problems.push("metadata has a link that is not on the public source allowlist"); break; }
  }

  if (typeof draft.body === "string") {
    for (const [what, re] of SECTIONS) if (!re.test(draft.body)) problems.push(`body has no ${what}`);
  }
  return [...new Set(problems)];
}
