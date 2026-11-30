const CONTROL = /^(?:for|while|until|if|case)$/;
const CASE_END = /;;&|;;|;&/y;
const group = (list) => ({ kind: "group", list });

function requiredList(reader, depth, stops) {
  const list = reader.list(depth, "", stops);
  if (!list.length) reader.unreadable();
  return group(list);
}

function requireKeyword(reader, keyword) {
  if (reader.keyword() !== keyword) reader.unreadable();
  reader.at += keyword.length;
}

function loopValues(reader, depth) {
  reader.space();
  const name = reader.word(depth);
  if (name.quoted || name.dynamic || name.parts.length || !/^[a-z_]\w*$/i.test(name.text)) reader.unreadable();
  reader.space();
  const values = [];
  if (reader.keyword() === "in") {
    reader.at += 2;
    reader.space();
    while (reader.char && reader.char !== ";" && reader.char !== "\n") {
      values.push(reader.word(depth));
      reader.space();
    }
  }
  if (reader.char !== ";" && reader.char !== "\n") reader.unreadable();
  reader.at++;
  return values.flatMap(({ parts }) => parts);
}

function loop(reader, depth, keyword) {
  const parts = keyword === "for" ? loopValues(reader, depth) : [requiredList(reader, depth, ["do"])];
  if (keyword === "for") reader.space(true);
  requireKeyword(reader, "do");
  parts.push(requiredList(reader, depth, ["done"]));
  requireKeyword(reader, "done");
  return parts;
}

function conditional(reader, depth) {
  const parts = [];
  do {
    parts.push(requiredList(reader, depth, ["then"]));
    requireKeyword(reader, "then");
    parts.push(requiredList(reader, depth, ["elif", "else", "fi"]));
    if (reader.keyword() !== "elif") break;
    reader.at += 4;
  } while (true);
  if (reader.keyword() === "else") {
    reader.at += 4;
    parts.push(requiredList(reader, depth, ["fi"]));
  }
  requireKeyword(reader, "fi");
  return parts;
}

function casePatterns(reader, depth) {
  const patterns = [];
  if (reader.char === "(") reader.at++;
  do {
    reader.space();
    patterns.push(reader.word(depth));
    reader.space();
    if (reader.char === ")") { reader.at++; return patterns; }
    if (reader.char !== "|") reader.unreadable();
    reader.at++;
  } while (true);
}

function caseArms(reader, depth) {
  reader.space();
  const subject = reader.word(depth);
  reader.space(true);
  requireKeyword(reader, "in");
  reader.space(true);
  const parts = [...subject.parts];
  while (reader.keyword() !== "esac") {
    for (const pattern of casePatterns(reader, depth)) parts.push(...pattern.parts);
    parts.push(group(reader.list(depth, "", ["esac"], CASE_END)));
    if (!reader.match(CASE_END) && reader.keyword() !== "esac") reader.unreadable();
    reader.space(true);
  }
  requireKeyword(reader, "esac");
  if (!parts.some(({ kind }) => kind === "group")) parts.push(group([]));
  return parts;
}

/** Parse supported Bash controls while retaining all executable lists and expansions. */
export function readControl(reader, depth, keyword) {
  if (!CONTROL.test(keyword)) return null;
  reader.at += keyword.length;
  const parts = keyword === "if" ? conditional(reader, depth) :
    keyword === "case" ? caseArms(reader, depth) : loop(reader, depth, keyword);
  return { text: "", parts, dynamic: false, quoted: false, compound: true, control: true };
}
