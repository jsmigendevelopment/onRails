// Read shell structure without invoking a shell. As in the source scanner, walk forward
// through words and operators so quoting and padding cannot hide the next command.
import { readControl } from "./fetch-guard-controls.mjs";

const MAX_DEPTH = 32;
const CONTROL = /^[\t\n\r ;&|()<>{}]?$/;
const ASSIGN = /^[a-z_]\w*=/i;
const HEREDOC = /^(?:\d+)?<<-?$/;
const REDIRECT = /(?:\d+)?(?:&>>|&>|<<<|<<-|<<|<>|>>|>\||[<>]&?|>)/y;
const OPERATOR = /&&|\|\||\|&|[;|&\n]/y;
const NAME = /\$\{[a-z_]\w*\}|\$[a-z_]\w*|\$[\d@*#?$!_-]/iy;
const KEYWORD = /[a-z]+(?=$|[ \t\r\n;|&()<>])/y;
const UNSUPPORTED = /^(?:if|then|else|elif|fi|for|while|until|do|done|select|case|esac|function|coproc|\[\[|\]\])$/;

function unreadable() {
  throw new Error("Unsupported or incomplete shell syntax");
}

function checkDepth(depth) {
  if (depth > MAX_DEPTH) unreadable();
}

class Reader {
  constructor(text, powershell, allowControls, offset) {
    this.text = text;
    this.powershell = powershell;
    this.allowControls = allowControls;
    this.at = 0;
    this.sawComment = false;
    this.offset = offset;
  }

  get char() { return this.text[this.at]; }
  starts(text) { return this.text.startsWith(text, this.at); }
  unreadable() { unreadable(); }
  keyword() {
    KEYWORD.lastIndex = this.at;
    return KEYWORD.exec(this.text)?.[0];
  }
  match(pattern) {
    pattern.lastIndex = this.at;
    const value = pattern.exec(this.text)?.[0];
    if (value) this.at += value.length;
    return value;
  }

  closingBrace() {
    return this.char === "}" && CONTROL.test(this.text[this.at + 1] ?? "");
  }

  comment() {
    this.sawComment = true;
    const nl = this.text.indexOf("\n", this.at);
    this.at = nl < 0 ? this.text.length : nl;
  }

  space(newlines = false) {
    while (this.at < this.text.length) {
      if (/[ \t\r]/.test(this.char) || (newlines && this.char === "\n")) this.at++;
      else if (this.char === "#") this.comment();
      else if (!this.continuation()) break;
    }
  }

  list(depth, closing = "", stops = [], stopOperator) {
    checkDepth(depth);
    const list = [];
    const pending = [];
    let command = { words: [], redirects: [] };
    let nextCommand = false;
    let atHead = true;
    while (this.at < this.text.length) {
      if (this.char === closing && (closing !== "}" || (atHead && this.closingBrace()))) break;
      if (/[ \t\r]/.test(this.char)) { this.at++; continue; }
      if (this.continuation()) continue;
      if (this.char === "#") { this.comment(); continue; }
      if (stopOperator) {
        stopOperator.lastIndex = this.at;
        if (stopOperator.test(this.text)) break;
      }
      const atStart = atHead && !command.words.length && !command.redirects.length;
      const keyword = atStart && this.allowControls && !this.powershell ? this.keyword() : undefined;
      if (stops.includes(keyword)) break;
      const op = this.operator(command);
      if (op) {
        if (command.words.length || command.redirects.length) {
          list.push({ ...command, op });
          command = { words: [], redirects: [] };
          atHead = true;
          nextCommand = !["\n", ";", "&"].includes(op);
        } else if (op !== "\n") unreadable();
        if (op === "\n") for (const item of pending.splice(0)) this.heredoc(item, depth);
        continue;
      }
      const redirect = this.redirect(depth);
      if (redirect) {
        redirect.afterWords = command.words.length;
        command.redirects.push(redirect);
        if (HEREDOC.test(redirect.op)) pending.push(redirect);
      } else {
        // Only redirects and list operators can follow a compound command.
        if (command.words.at(-1)?.compound) unreadable();
        const word = (keyword && readControl(this, depth + 1, keyword)) || this.word(depth, "", atHead);
        if (atHead && !word.quoted && (word.text === "}" || UNSUPPORTED.test(word.text)) && !this.powershell) unreadable();
        command.words.push(word);
        atHead &&= word.text === "!";
      }
    }
    if (command.words.length || command.redirects.length) {
      list.push({ ...command, op: "" });
      nextCommand = false;
    }
    if (pending.length || nextCommand || (closing && this.char !== closing)) unreadable();
    if (closing) this.at++;
    return list;
  }

  operator(command) {
    if (this.starts("&>")) return undefined;
    // PowerShell's call operator begins a command.
    if (this.powershell && this.char === "&" && !this.starts("&&") && !command.words.length) return undefined;
    return this.match(OPERATOR);
  }

  continuation() {
    const escape = this.powershell ? "`" : "\\";
    if (this.starts(escape + "\n")) { this.at += 2; return true; }
    if (this.starts(escape + "\r\n")) { this.at += 3; return true; }
    return false;
  }

  redirect(depth) {
    if (!this.powershell && (this.starts("<(") || this.starts(">("))) return undefined;
    const op = this.match(REDIRECT);
    if (!op) return undefined;
    while (/[ \t]/.test(this.char ?? "") || this.continuation()) {
      if (/[ \t]/.test(this.char ?? "")) this.at++;
    }
    if (this.char === "#") unreadable();
    const word = this.word(depth, HEREDOC.test(op) ? "delimiter" : "");
    return { op, word };
  }

  heredoc(item, depth) {
    const { text: marker, quoted } = item.word;
    if (!marker || item.word.parts.length) unreadable();
    const lines = [];
    while (this.at < this.text.length) {
      const nl = this.text.indexOf("\n", this.at);
      let line = this.text.slice(this.at, nl < 0 ? this.text.length : nl);
      this.at = nl < 0 ? this.text.length : nl + 1;
      if (item.op.endsWith("-")) line = line.replace(/^\t+/, "");
      if (line === marker) {
        item.body = lines.join("\n");
        if (!quoted && item.body) {
          const { parts, dynamic } = new Reader(item.body, false, this.allowControls).word(depth, "body");
          Object.assign(item.word, { parts, dynamic });
        }
        return;
      }
      // With an unquoted marker, Bash joins these lines before checking the delimiter.
      // Refuse the ambiguous delimiter instead of treating subsequent commands as data.
      if (!quoted && /(?<!\\)(?:\\\\)*\\$/.test(line)) unreadable();
      lines.push(line);
    }
    unreadable();
  }

  word(depth, mode = "", atHead = false) {
    const start = this.at;
    const word = { text: "", parts: [], dynamic: false, quoted: false, powershell: this.powershell };
    if (!this.powershell && this.char === "~") word.tilde = true;
    const body = mode === "body";
    while (this.at < this.text.length) {
      const c = this.char;
      if (mode !== "delimiter" && this.expansion(word, depth, mode, atHead)) {
        if (word.compound) break;
      } else if (!body && (c === "'" || c === '"')) {
        word.quoted = true;
        this.quote(word, depth, mode);
      } else if (c === (this.powershell ? "`" : "\\")) {
        word.quoted = true;
        word.text += this.escape(mode);
      } else if (!body && /[ \t\r\n;|&()<>]/.test(c)) {
        if (c !== "&" || !this.powershell || start !== this.at) break;
        word.text += c;
        this.at++;
      } else {
        word.text += c;
        this.at++;
      }
    }
    if (start === this.at) unreadable();
    // The test builtin has no closing bracket in its executable word.
    if (this.allowControls && word.text === "[" && !word.parts.length) word.dynamic = false;
    if (this.offset !== undefined) {
      word.span = { start: this.offset + start, end: this.offset + this.at };
    }
    return word;
  }

  quote(word, depth, mode) {
    const quote = this.text[this.at++];
    while (this.at < this.text.length) {
      if (this.char === quote) {
        this.at++;
        if (!this.powershell || this.char !== quote) return;
        word.text += quote;
        this.at++;
      } else if (quote === '"' && this.char === (this.powershell ? "`" : "\\")) {
        word.text += this.escape("double");
      } else if (quote === '"' && mode !== "delimiter" && this.expansion(word, depth, "double")) {
        continue;
      } else word.text += this.text[this.at++];
    }
    unreadable();
  }

  escape(mode) {
    if (this.continuation()) return "";
    const escape = this.text[this.at++];
    if (this.char === undefined) unreadable();
    if (!this.powershell && mode === "double" && !'"\\$`'.includes(this.char)) return escape;
    if (mode === "body" && !'\\$`'.includes(this.char)) return escape;
    return this.text[this.at++];
  }

  expansion(word, depth, mode, atHead = false) {
    const bare = mode === "";
    const process = bare && !this.powershell && (this.starts("<(") || this.starts(">("));
    if (this.starts("$((") || (bare && (this.starts("$'") || this.starts('$"')))) unreadable();
    if (process || this.starts("$(")) {
      const kind = process ? (this.char === "<" ? "input" : "output") : "sub";
      this.at += 2;
      word.parts.push({ kind, list: this.list(depth + 1, ")") });
    } else if (bare && this.group(word, atHead)) {
      const open = this.text[this.at++];
      const list = this.list(depth + 1, open === "(" ? ")" : "}");
      if (!list.length && !word.text) unreadable();
      word.parts.push({ kind: "group", list });
      if (!this.powershell && atHead && !word.text) word.compound = true;
    } else if (this.char === "`" && !this.powershell) {
      word.parts.push({ kind: "sub", list: this.backticks(depth) });
    } else if (this.char === "$") {
      const variable = this.match(NAME);
      if (variable) {
        this.markExpansion(word, variable);
        word.text += variable;
      } else if (this.starts("${")) unreadable();
      else return false;
    } else {
      if (bare && !this.powershell && "*?[{".includes(this.char ?? " ")) this.markExpansion(word);
      return false;
    }
    return true;
  }

  markExpansion(word, variable) {
    word.dynamic = true;
    (word.expansions ??= []).push({ at: word.text.length, variable });
  }

  group(word, atHead) {
    if (this.char === "(") {
      if (this.powershell || (atHead && !word.text) || /^\[(?:System\.)?Convert\]::FromBase64String$/i.test(word.text)) return true;
      if (ASSIGN.test(word.text) || word.text.endsWith("=")) unreadable();
    }
    return this.char === "{" && (atHead || this.powershell) && !word.text && CONTROL.test(this.text[this.at + 1] ?? "");
  }

  backticks(depth) {
    const start = ++this.at;
    while (this.at < this.text.length) {
      if (this.char === "`") {
        const code = this.text.slice(start, this.at++).replace(/\\([\\$`])/g, "$1");
        return new Reader(code, false, this.allowControls).list(depth + 1);
      }
      this.at += this.char === "\\" ? 2 : 1;
    }
    unreadable();
  }
}

/** Parse the command text and retain groups, substitutions, pipelines and redirects for inspection. */
export function readShell(text, powershell, allowControls, offset) {
  const reader = new Reader(text, powershell, allowControls, offset);
  const list = reader.list(0);
  return { list, sawComment: reader.sawComment };
}
