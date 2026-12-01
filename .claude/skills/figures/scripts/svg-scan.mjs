// Reads SVG source into a small element tree for check-svg.mjs (#1115), with no XML library. It accepts only plain
// elements, quoted attributes and text: a comment, CDATA, DOCTYPE, entity declaration or processing instruction stops
// the scan. It never fetches anything and never resolves an entity beyond the five XML ones and numeric references.
// Every loop moves forward through the source, so the time grows with the file's length.

/** A problem that stops the scan: the source can't be read safely past it. */
export class ScanError extends Error {
  constructor(line, message) {
    super(message);
    this.line = line;
  }
}

const NAME_START = /[A-Za-z_]/;
const NAME_CHAR = /[A-Za-z0-9_:.-]/;
const SPACE = /[ \t\r\n]/;
const XML_DECLARATION = /<\?xml version="1\.[01]"(?: encoding="[Uu][Tt][Ff]-8")?(?: standalone="(?:yes|no)")? ?\?>/y;
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const MAX_DEPTH = 64;
export const MAX_PROBLEMS = 100;
const DECLARATIONS = [
  ["<!--", "a comment"],
  ["<![CDATA[", "a CDATA section"],
  ["<!DOCTYPE", "a DOCTYPE (it can declare entities that read files or URLs)"],
  ["<!ENTITY", "an entity declaration"],
];

/** The character a reference names, or null when it isn't one XML defines or it names a control character. */
function referenced(ref) {
  if (Object.hasOwn(NAMED, ref)) return NAMED[ref];
  const hex = /^#x([0-9A-Fa-f]{1,6})$/.exec(ref);
  const dec = /^#([0-9]{1,7})$/.exec(ref);
  const code = hex ? parseInt(hex[1], 16) : dec ? Number(dec[1]) : -1;
  const control = code < 0x20 ? ![9, 10, 13].includes(code) : (code >= 0x7f && code <= 0x9f) || (code >= 0xd800 && code <= 0xdfff);
  return code < 0 || code > 0x10ffff || control ? null : String.fromCodePoint(code);
}

/** Reads one source; scan() returns its root elements and leaves read-past problems in .problems. */
export class Scanner {
  constructor(src) {
    this.src = src;
    this.pos = 0;
    this.line = 1;
    this.counted = 0;
    this.problems = [];
  }

  /** The line of a position at or after the last one asked for; counting resumes where it stopped. */
  lineAt(pos) {
    for (let i = this.counted; i < pos; i++) if (this.src.charCodeAt(i) === 10) this.line++;
    this.counted = Math.max(this.counted, pos);
    return this.line;
  }

  /** Records a problem the scan can read past; after MAX_PROBLEMS the scan stops, so the output stays short. */
  problem(line, where, message) {
    this.problems.push({ line, where, message });
    if (this.problems.length >= MAX_PROBLEMS) throw new ScanError(line, `${MAX_PROBLEMS} problems; fix these first`);
  }

  fail(message, pos = this.pos) {
    throw new ScanError(this.lineAt(pos), message);
  }

  /** Text with its references replaced; an unknown or broken reference is a problem and stays as written. */
  decode(raw, line, where) {
    let out = "";
    let from = 0;
    for (let amp = raw.indexOf("&"); amp !== -1; amp = raw.indexOf("&", from)) {
      out += raw.slice(from, amp);
      // Look only a few characters ahead, so a long run of "&" stays linear.
      const near = raw.slice(amp + 1, amp + 13).indexOf(";");
      const semi = near === -1 ? -1 : amp + 1 + near;
      const ref = semi === -1 ? null : raw.slice(amp + 1, semi);
      const char = ref === null ? null : referenced(ref);
      if (char === null) {
        this.problem(line, where, `"${ref === null ? "&" : `&${ref};`}" is not an XML character reference; write the character itself`);
        out += "&";
        from = amp + 1;
      } else {
        out += char;
        from = semi + 1;
      }
    }
    return out + raw.slice(from);
  }

  name() {
    const start = this.pos;
    if (!NAME_START.test(this.src[this.pos] ?? "")) this.fail("a \"<\" that starts no tag; write it as &lt;");
    while (NAME_CHAR.test(this.src[this.pos] ?? "")) this.pos++;
    return this.src.slice(start, this.pos);
  }

  spaces() {
    const start = this.pos;
    while (SPACE.test(this.src[this.pos] ?? "")) this.pos++;
    return this.pos > start;
  }

  /** One attribute after its name: `= "value"` or `= 'value'`, the value normalised and decoded as XML does. */
  attribute(name, element) {
    const line = this.lineAt(this.pos);
    this.spaces();
    if (this.src[this.pos] !== "=") this.fail(`attribute "${name}" has no value`);
    this.pos++;
    this.spaces();
    const quote = this.src[this.pos];
    if (quote !== '"' && quote !== "'") this.fail(`attribute "${name}" has an unquoted value`);
    const end = this.src.indexOf(quote, this.pos + 1);
    if (end === -1) this.fail(`attribute "${name}" has a value that never ends`);
    const raw = this.src.slice(this.pos + 1, end);
    if (raw.includes("<")) this.fail(`attribute "${name}" has a "<" in its value`);
    this.pos = end + 1;
    const value = this.decode(raw.replace(/[\t\n\r]/g, " "), line, element);
    return { name, value, line, referenced: raw.includes("&") };
  }

  /** A start tag after "<": its name, attributes, and whether it closes itself. */
  startTag() {
    const line = this.lineAt(this.pos);
    const name = this.name();
    const attrs = [];
    const seen = new Set();
    for (;;) {
      const spaced = this.spaces();
      if (this.src.startsWith("/>", this.pos)) return { name, attrs, line, empty: true, end: this.pos + 2 };
      if (this.src[this.pos] === ">") return { name, attrs, line, empty: false, end: this.pos + 1 };
      if (this.pos >= this.src.length) this.fail(`<${name}> never ends`, this.pos);
      if (!spaced) this.fail(`<${name}> needs a space before each attribute`);
      const attrName = this.name();
      if (seen.has(attrName)) this.fail(`attribute "${attrName}" appears twice on <${name}>`);
      seen.add(attrName);
      attrs.push(this.attribute(attrName, name));
    }
  }

  /** "<!" or "<?" markup: always refused, naming what it is. */
  declaration() {
    if (this.src.startsWith("<?", this.pos)) this.fail("a processing instruction (it can load a stylesheet)");
    const found = DECLARATIONS.find(([open]) => this.src.startsWith(open, this.pos));
    this.fail(`${found ? found[1] : "a markup declaration"} is not allowed`);
  }

  /** Characters between tags, added to the open element; text outside one that holds text is a problem. */
  text(raw, stack) {
    if (raw === "") return;
    const line = this.lineAt(this.pos);
    const parent = stack.at(-1);
    if (!parent) {
      if (/\S/.test(raw)) this.problems.push({ line, where: "svg", message: "text outside the <svg> element" });
      return;
    }
    parent.text += this.decode(raw, line, parent.name);
    parent.textLines.push(line);
  }

  endTag(stack) {
    this.pos += 2;
    const name = this.name();
    this.spaces();
    if (this.src[this.pos] !== ">") this.fail(`</${name}> never ends`);
    const open = stack.pop();
    if (!open || open.name !== name) this.fail(open ? `</${name}> closes <${open.name}> from line ${open.line}` : `</${name}> closes nothing`);
    this.pos++;
  }

  /** The element tree of the whole source; throws ScanError on markup it won't read past. */
  scan() {
    XML_DECLARATION.lastIndex = 0;
    if (XML_DECLARATION.test(this.src)) this.pos = XML_DECLARATION.lastIndex;
    const stack = [];
    const roots = [];
    while (this.pos < this.src.length) {
      const lt = this.src.indexOf("<", this.pos);
      const stop = lt === -1 ? this.src.length : lt;
      this.text(this.src.slice(this.pos, stop), stack);
      this.pos = stop;
      if (lt === -1) break;
      if (this.src[lt + 1] === "!" || this.src[lt + 1] === "?") this.declaration();
      else if (this.src[lt + 1] === "/") this.endTag(stack);
      else this.element(stack, roots);
    }
    if (stack.length > 0) this.fail(`<${stack.at(-1).name}> from line ${stack.at(-1).line} is never closed`, this.src.length);
    return roots;
  }

  element(stack, roots) {
    this.pos++;
    const tag = this.startTag();
    this.pos = tag.end;
    const node = { name: tag.name, attrs: tag.attrs, line: tag.line, children: [], text: "", textLines: [] };
    (stack.at(-1)?.children ?? roots).push(node);
    if (tag.empty) return;
    if (stack.length >= MAX_DEPTH) this.fail(`elements are nested more than ${MAX_DEPTH} deep`);
    stack.push(node);
  }
}
