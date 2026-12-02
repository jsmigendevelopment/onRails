const TAGS = new Map([
  ["(auto)", { tag: "auto", negative: false }],
  ["(agent)", { tag: "agent", negative: false }],
  ["(auto, negative)", { tag: "auto", negative: true }],
  ["(agent, negative)", { tag: "agent", negative: true }],
]);

/** Reads the final parenthesised group on one physical AC line and identifies canonical lists. */
export function parseAcTags(lastLine) {
  const line = lastLine.trimEnd();
  if (!line.endsWith(")")) return null;
  const start = line.lastIndexOf("(");
  if (start < 0 || (start > 0 && !/\s/.test(line[start - 1]))) return null;
  if (line.indexOf(")", start) !== line.length - 1) return null;
  const list = line.slice(start);
  return { list, ...TAGS.get(list) };
}
