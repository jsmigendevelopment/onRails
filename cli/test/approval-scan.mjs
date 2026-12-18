// The "no approvals on Full" scan (#159, #173). The tests read the kit's text for asks, so they share one scan.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");

// The owner, 2026-11-26: "there is no such thing as a human approved label, we are in full automation. nothing needs
// human approval". So no skill text asks the person for `human-approved` or any approval unless the same sentence
// says below Full. The exceptions are the owner's standing ones: paying, the person's own logins and the always-stop
// list, plus the lines that define the Full override itself.
const WHO = "(?:the person|the owner|them|you)";
/** Main's shapes as of #199, kept so a test can show #211 drops no ask main catches. */
export const SHAPES_199 = [
  "`human-approved`", "yes, merge", "\\badd the (?:`human-approved` )?label\\b",
  `\\bask(?:s|ing)? ${WHO}\\b[^.]*(?:\\b(?:approv|review|yes\\b|go-ahead|sign[- ]?off)|before merg|\\b(?:open|try) it\\b)`,
  "\\bwait(?:s|ing)? (?:for|on) (?:their |the person.s |the owner.s |your |a |an |any )?(?:approv|yes\\b|go-ahead|sign[- ]?off|ok\\b|okay\\b)",
  "^(?:that|this|it) needs the person\\b(?![:'’])", "\\bneeds (?:the person.s|the owner.s|their|your) (?:approv|yes\\b|go\\b|go-ahead|sign[- ]?off|ok\\b)",
  "\\b(?:the person|the owner) merges\\b", "\\bmerge it yourself\\b",
  "\\bget (?:a|their|your|the person.s|the owner.s) (?:yes|ok|okay|approval|go-ahead|sign[- ]?off)\\b",
  "\\buntil (?:they|the person|the owner|you) says? (?:yes|go|ok)\\b", "\\bsign(?:s|ed)?[- ]?off\\b",
  // #159 round 4: the risk dial's person gates, and a person who approves, plays, reads, tries or checks before work goes on.
  "\\bmore careful\\b[^.]*\\bwins\\b", "\\bapproves? every merge\\b", "\\b(?:the person|the owner|you)\\b[^.]*\\bbefore merg",
  "\\b(?:you|the person|the owner|a person|a human)\\s+(?:approves?|plays?)\\b", "\\bafter (?:you|the person|they) approves?\\b",
  "\\b(?:and|plus) the human gates?\\b", "· the person \\|", "\\b(?:one|a) person does\\b[^.]*\\bcheck\\b",
  "\\buntil (?:they|the person|the owner|you) confirms?\\b", "\\bfor (?:you|the person|the owner) to (?:confirm|approve|check|try)\\b",
  "\\b(?:you|the person|the owner) reads?\\b[^.]*\\bfirst\\b", "\\b(?:you|the person|the owner) tr(?:y|ies) it\\b",
  "\\b(?:the person|the owner|you) didn.t approve\\b",
  // #173 item 2: a bare "so ask the person." or "ask the person (a ⏳ decision).", and "tell them and wait".
  `\\bask ${WHO}(?: first| once)?(?: \\([^)]*\\))?[.!]?$`,
  // #173 round 1 nice 2: await a yes, check with the person, ask before going on, ask or ping then wait, wait for the
  // person, and a step done only after a yes.
  `\\b(?:tell|ask|ping) ${WHO}\\b[^.]*\\b(?:and|then) wait\\b`, `\\bask ${WHO} before\\b`, `\\bcheck with ${WHO}\\b`,
  "\\bawait (?:the person.s |the owner.s |their |your |a |an )?(?:yes\\b|approv|go-ahead|ok\\b|okay\\b|sign[- ]?off)",
  "\\bwait (?:for|on) (?:the person|the owner)\\b","\\bonly after (?:a|their|your|the person.s|the owner.s) (?:yes|ok|okay|go-ahead|approval)\\b",
  // #199 item 2: "only after the person says yes", a bare "ask first." ending its sentence, "warn the person first",
  // "ask them to close it" (a dialog the person clears for you) and "ask how to go on". Appended last, so the match an
  // older shape makes from the same word is unchanged. "It doesn't ask first." says no ask happens.
  "\\b(?:after|once) (?:they|the person|the owner|you) says? (?:yes|go|ok)\\b",
  "(?<!\\b(?:doesn.t|does not|don.t|do not|never) )\\bask first(?: \\([^)]*\\))?[.!][*_]*$",
  `\\bwarn ${WHO} (?:first|before)\\b`, `\\bask ${WHO} to (?:close|click|dismiss|press|accept)\\b`,
  `\\bask (?:${WHO} )?how to (?:go on|proceed|continue)\\b`,
];
// #1336: a negation before a wait, hold or ask says none happens ("never waits on", "nothing waits on").
const NOT = "(?<!\\b(?:doesn.t|does not|don.t|do not|never|nothing) )";
const ASK_FIRST = SHAPES_199.findIndex((p) => p.includes("ask first"));
// #211: "ask first" is an ask when the agent is told to: a sentence that ends on it, unless its subject is someone else
// ("We ask first.") or it names a topic ("What to ask first."), or mid-sentence after a colon, comma, bracket or bold,
// or after "and", "then", "or", "so", "must", "should" or "always" ("Ask first, then wait.", "(money: ask first)").
// Then "ask the person to <any verb>", "ask what to do" and "stop and ask", appended last so no older match changes.
const SHAPES = SHAPES_199.with(ASK_FIRST,
  "(?<!\\b(?:doesn.t|does not|don.t|do not|never|what to|we|they|I|who) )\\bask first(?: \\([^)]*\\))?[.!][*_]*$|(?:^|[:;,(]\\s*|\\*\\*|\\b(?:and|then|or|so|must|should|always) )ask first\\b",
).concat(`\\bask ${WHO} to [a-z]`, `\\bask (?:${WHO} )?what to do\\b`, "\\bstop and ask\\b",
  // #1138: a bare "Ask before X", "ask first before/if/about X", "check with a person", and a wait on the person
  // (their answer, reply, go or yes) in any verb form. "Wait for the build" is not a wait on the person.
  "(?:^(?:[-*>] |\\d+\\. )?|[:;,(]\\s*|\\*\\*|\\b(?:and|then|or|so|must|should|always) )ask before\\b", "(?<!\\b(?:doesn.t|does not|don.t|do not|never) )\\bask first (?:before|about|on|if|when|whether)\\b",
  "\\bcheck (?:in )?with (?:a person|a human|someone)\\b", `\\bcheck in with ${WHO}\\b`,
  `(?<!\\b(?:site|page|dialog|browser|tool|prompt|sandbox) )\\bwait(?:s|ing)? for (?:the person|the owner|them\\b|(?:a|an) (?:person|human)\\b|(?:their|your) (?:answer|reply|response|word|go\\b)|(?:an? |the )?(?:answer|reply|response) from ${WHO}\\b)`,
  // #1336: "you ask before X" or "agents ask before X" mid-sentence, a wait until the person or on their answer, and a
  // hold until they reply. A negation says no ask happens; "who to ask before" and "wait until the build ends" name no ask.
  `${NOT}\\b(?:you|agents|(?:an|the) agent|builders|the builder|reviewers|the reviewer)(?: (?:must|should|always))? asks? before\\b`,
  `${NOT}\\bwait(?:s|ing)? until (?:the person|the owner|they|you|(?:a|an) (?:person|human))\\b`,
  // "Waiting on the person" alone names a state ("merged, in review, waiting on the person"), so only a wait on their
  // answer counts, as #1336 asks.
  `${NOT}\\bwait(?:s|ing)? on (?:their|your|the person.s|the owner.s) (?:answer|reply|response|word|go\\b|yes\\b)`,
  `${NOT}\\bhold(?:s|ing)? (?:until|till) (?:the person|the owner|they|you|(?:a|an) (?:person|human))\\b`,
  `${NOT}\\bhold(?:s|ing)? for (?:the person|the owner|(?:a|an) (?:person|human)\\b|(?:their|your|the person.s|the owner.s) (?:answer|reply|response|word|go\\b|yes\\b))`);
const ASKS_APPROVAL = new RegExp(SHAPES.join("|"), "i");
/** #211 AC-2: whether main's shapes as of #199, or today's, read a sentence as an ask. */
export const asks199 = (s) => new RegExp(SHAPES_199.join("|"), "i").test(s);
export const asks = (s) => ASKS_APPROVAL.test(s);
// #173: "(on Full" alone isn't a condition: "(on Full too)" keeps the person. A parenthetical counts only when it names
// who stands in for the person on Full, or says nothing waits.
const ON_FULL_STAND_IN = /\(on Full[,:] [^)]*(?:\bnothing waits\b|\bno person\b|\bnever (?:a|the) person\b|\bAI pick\b|`qa`|\ban extra review\b|\bit decides\b)[^)]*\)/i;
const BELOW_FULL = new RegExp(`\\bnever ask\\b|\\bbelow Full\\b|\\bnot on Full\\b|\\bnone on Full\\b|\\bno(?:t)? (?:\`human-approved\` )?label on Full|On Full,? (?:the \`human-approved\` label doesn't|the label doesn't|there's no label|no person)|${ON_FULL_STAND_IN.source}`, "i");
/** A bullet's bold label, "**Below Full:**", scopes each clause of its sentence that names no Full of its own. */
const LABEL = /^(?:[-*] |\d+\. )?\*\*(?:below Full|not on Full)[:.]?\*\*/i;
/**
 * #199 item 3: "at Full", "in Full automation" or any capital Full names its own level, as "on Full" does.
 * #213 item 4: a lowercase "at full" before an ordinary word ("at full speed") is not the level; before "automation",
 * "level", "mode" or punctuation it still is.
 */
const namesFull = (c) => /\bFull\b/.test(c) || /\b(?:on|at|in) full\b(?!\s+(?!(?:automation|level|mode)\b)[a-z])/i.test(c);
/**
 * #173 round 1 nice 1: "(on Full too)" or "(on Full as well)" keeps the person on Full, whatever else the clause says.
 * #199 item 3: with a comma ("(on Full, too)") or "at Full" too.
 */
const AGAINST = /\((?:also |even )?(?:on|at) Full(?:,? too|,? as well)?\)|\([^)]*\b(?:on|at) Full,? (?:too|as well)\b[^)]*\)/i;
/**
 * A sentence's clauses, as [start, end] spans: a new one starts at ", or", ", and", ", but" or a semicolon, outside
 * parentheses. A parenthesis belongs to its clause, so a condition inside it counts there.
 */
const clauses = (s) => {
  // Mask what's inside parentheses (same length), so "(on Full, `qa` does, and nothing waits)" stays in one clause.
  const masked = s.replace(/\([^()]*\)/g, (m) => m.replace(/[,;]/g, "\0"));
  const cuts = [...masked.matchAll(/,\s+(?=(?:or|and|but)\s)|;\s+/g)];
  return [...cuts, { index: s.length }].map((m, i) => [i ? cuts[i - 1].index + cuts[i - 1][0].length : 0, m.index]);
};
const NEXT_ASK = new RegExp(ASKS_APPROVAL.source, "ig");
const ASK_HERE = new RegExp(ASKS_APPROVAL.source, "iy");
/** Where each ask starts, overlapping ones included, so a long match can't hide a second ask inside it. */
const askStarts = (s) => {
  const starts = [];
  for (let m; (m = NEXT_ASK.exec(s)); NEXT_ASK.lastIndex = m.index + 1) starts.push(m.index);
  NEXT_ASK.lastIndex = 0;
  return starts;
};
/**
 * The ask the scan matches at i, as [start, end]. Round 4: it is the match the scan makes on the whole sentence, so a
 * shorter ask from the same word ("ask the person before") can't hold one that runs across a cut. #1418: a lead `;`,
 * `:`, `,` or `(` and its spaces ("; ask before") aren't the ask, so an ask after a semicolon starts in its own clause.
 */
const askAt = (s, i) => {
  ASK_HERE.lastIndex = i;
  const m = ASK_HERE.exec(s);
  return m ? [i + (/^[:;,(]\s*/.exec(m[0])?.[0].length ?? 0), i + m[0].length] : [i, i];
};
/** True when the ask [start, end] fits in the clause [a, b]. */
const heldBy = ([start, end], [a, b]) => start >= a && start < b && end <= b;
/**
 * #1418: the parts of a sentence that ask with no below-Full condition of their own, as [start, end] spans. Each is
 * judged alone, so a named exception can cover one without the others (`scanText`).
 * #173: a condition counts only in the asking clause, and every asking clause needs its own. Round 3: every ask is
 * checked. One that no single clause holds (its words run across a cut) keeps main's rule at that ask: a condition
 * earlier in the sentence, and no "(on Full too)" in it. Its unit is every clause it touches.
 */
const openUnits = (s) => {
  const spans = clauses(s);
  const cond = s.search(BELOW_FULL);
  const open = [];
  // Asks come in order, so one walk finds each one's first clause: a long line stays linear.
  let k = 0;
  for (const i of askStarts(s)) {
    const at = askAt(s, i);
    while (k < spans.length - 1 && spans[k][1] <= at[0]) k++;
    if (heldBy(at, spans[k]) || (cond !== -1 && cond <= i && !AGAINST.test(s))) continue;
    let j = k;
    while (j < spans.length - 1 && spans[j + 1][0] < at[1]) j++;
    open.push([Math.min(spans[k][0], at[0]), Math.max(spans[j][1], at[1])]);
  }
  const label = LABEL.test(s);
  for (const [a, b] of spans) {
    const c = s.slice(a, b);
    if (ASKS_APPROVAL.test(c) && (AGAINST.test(c) || !(BELOW_FULL.test(c) || (label && !namesFull(c))))) open.push([a, b]);
  }
  return open;
};
/** The sentences of a line that ask for an approval with no below-Full condition governing the ask. */
export const unconditionalAsks = (line) => line.split(/(?<=[.!?]["'’)\]*_`]*)\s+/).map((s) => s.trim()).filter((s) => ASKS_APPROVAL.test(s) && openUnits(s).length > 0);
export const ALLOWED = [
  ["AGENTS.md", "An instruction to ask, wait, confirm, offer or wait for a yes becomes:", "the Full override itself"],
  [".agents/skills/automation/SKILL.md", "a skill says to ask, wait, confirm, offer or wait for a yes", "points to the Full override"],
  [".agents/skills/automation/references/full.md", "to **ask, wait, confirm, offer, or wait for approval or a yes** becomes:", "the Full override itself"],
  [".agents/skills/stack-tanstack-start/SKILL.md", "nobody sees the app on the real address until they say go live", "going public: always-stop"],
  [".agents/skills/stack-tanstack-start/SKILL.md", "Wait for a yes: a production setting is on the always-stop list.", "production settings: always-stop"],
  [".agents/skills/stack-tanstack-start/SKILL.md", "Wait for a yes: going public is on the always-stop list.", "going public: always-stop"],
  [".agents/skills/stack-tanstack-start/references/cloudflare-agent-setup.md", "Codex's sandbox asks the person to approve each one", "the tool's own sandbox prompt, not the agent"],
  [".agents/skills/test-by-hand-as-the-user/SKILL.md", "and wait for a yes: these are the person's own logins.", "the person's own logins; parked on Full"],
  [".agents/skills/web-security/SKILL.md", "Changing a dashboard or account setting needs the person's approval of the exact change.", "production settings in their own accounts: always-stop"],
  ["stacks/tanstack-start/README.md", "until the person says go live", "going public: always-stop"],
  ["stacks/electron-desktop/PACK.md", "signing off until the person says yes", "code signing needs a paid certificate: paying"],
  ["stacks/tanstack-start-addons/stripe/ADDON.md", "Going live is a separate issue the person approves.", "live payments: going public with money, always-stop"],
  [".agents/skills/pyramid/SKILL.md", "ask them to run `gh auth login` and wait.", "the person's own login"],
  [".agents/skills/stack-monorepo-expo/SKILL.md", "cost money or touch production: stop and ask the person.", "paying and production: always-stop"],
  [".agents/skills/stack-tanstack-start/SKILL.md", "Accounts, keys and the first production deploy stay with the person: ask them.", "the person's own logins and production: always-stop"],
  ["guide/add-to-existing-app.md", "**Recommended:** they build, review and merge small changes, and you approve risky ones", "the Recommended level's own definition: below Full by name"],
  // #173 round 1 nice 2: what the wider scan found that is an owner exception.
  ["AGENTS.md", "## Always stop and ask the person before", "the always-stop list itself"],
  [".agents/skills/idea/templates/stack.md", "production, secrets, real data and money always wait for the person.", "the always-stop list itself"],
  [".agents/skills/idea/templates/stack.md", "Production: deployed only after the person's yes", "deploying to production: always-stop"],
  [".agents/skills/stack-tanstack-start/SKILL.md", "`pnpm deploy:production --confirm \"deploy production\"`, only after the person's yes |", "deploying to production: always-stop"],
  [".agents/skills/stack-tanstack-start/SKILL.md", "Only after their yes to that plan: the same command without `--dry-run` and with `--production-ok`.", "production settings: always-stop"],
  ["guide/environments.md", "the session, only after the person's yes |", "deploying to production: always-stop"],
  [".agents/skills/build/references/environments.md", "the session, only after the person's yes |", "deploying to production: always-stop"],
  ["stacks/tanstack-start/README.md", "`pnpm deploy:production`, only after the person's yes |", "deploying to production: always-stop"],
  ["stacks/tanstack-start/README.md", "`pnpm deploy:production --confirm \"deploy production\"`, only after the person's yes.", "deploying to production: always-stop"],
  ["stacks/electron-desktop/PACK.md", "Signing costs money, so **stop and ask the person before setting any of it up.**", "code signing needs a paid certificate: paying"],
  // #199: what the new phrasings found that is an owner exception.
  [".agents/skills/stack-tanstack-start/SKILL.md", "Anything in production waits for a yes at every level: it is on the always-stop list.", "production: always-stop"],
  [".agents/skills/test-by-hand-as-the-user/SKILL.md", "**In the person's own browser or accounts, ask first.**", "the person's own logins; parked on Full"],
  ["stacks/python-fastapi/PACK.md", "Paying for Workers Paid or a container host is spending money: **ask first.**", "paying"],
  ["stacks/unity/PACK.md", "Store accounts cost money: **ask first.**", "store accounts cost money: paying"],
  // #211: what "ask the person to <verb>", "ask first" mid-sentence and "stop and ask" found that is an owner exception.
  [".agents/skills/name/SKILL.md", "ask them to run `gh auth login` first.", "the person's own login"],
  [".agents/skills/secrets/SKILL.md", "Ask the person to open those files and paste each value in", "the person's own keys: their one paste"],
  [".agents/skills/secrets/SKILL.md", "Tell them, and ask them to rotate that key.", "a key in the person's own account: their login"],
  [".agents/skills/secrets/providers/sentry.md", "With the CLI (ask first), in your own terminal.", "the person's own login, in their terminal"],
  ["stacks/electron-desktop/PACK.md", "(money: ask first)", "paying"],
  ["stacks/monorepo-expo/README.md", "All of these cost money or touch production", "paying and production: always-stop"],
  ["stacks/unity/PACK.md", "Ask the person to read Unity's terms, or use a paid seat.", "a licence: paying"],
  ["stacks/tanstack-start-addons/analytics/ADDON.md", "Ask the person to create the site in the Cloudflare dashboard", "the person's own login"],
  // #1138: what "ask before", "wait for them" and "waits for the person" found that is an owner exception.
  ["README.md", "Ask before running overnight.", "the Recommended level's own definition: below Full by name"],
  [".agents/skills/coordinate/references/checks.md", "waits for the person's own go-ahead at every level", "real data and production: always-stop"],
  [".agents/skills/pr-review/SKILL.md", "which waits for the person at every level (rule 16)", "real data and production: always-stop"],
  ["guide/cheat-sheet.md", "**Always waits for a person, whatever the dial:**", "the always-stop list itself"],
  ["guide/principles.md", "a short list always waits for a person: production, secrets, real data and money.", "the always-stop list itself"],
  ["stacks/tanstack-start-addons/database-supabase/ADDON.md", "otherwise stop and ask the person, because moving real data", "migrating real data: always-stop"],
  [".agents/skills/ask/SKILL.md", "After a permission check's no, stop and ask the person", "the owner's decision 1669-1: a permission check's no is asked on Full too"],
];
/**
 * #1417 (decision 1417-1): the owner's always-stop route. The owner kept these three asks always-stop on #1335
 * (7360703541): they ask at every level, Full included, and cite the always-stop list. They pass by this route, never by
 * ALLOWED, and only while their own line cites the list and names the owner's decision. Each is one sentence, found by
 * its words in its own file, so copying the citation lets no other ask through.
 */
export const ALWAYS_STOP = [
  [".agents/skills/secrets/setup/README.md", "**Ask before installing any agent tool**", "installing an agent tool"],
  [".agents/skills/secrets/providers/sentry.md", "ask before installing the CLI", "installing the Sentry CLI"],
  [".agents/skills/stack-tanstack-start/references/cloudflare-agent-setup.md", "Ask before you edit a file outside the repo.", "editing a file outside the repo"],
];
const CITES_LIST = "the always-stop list in `AGENTS.md`";
const NAMES_DECISION = /\bthe owner's decision on #1335\b/;
/** The ALWAYS_STOP entries this file's `line` may pass by: only while it cites the list and names the decision. */
const alwaysStop = (file, line) => ALWAYS_STOP.filter(([f]) => f === file && line.includes(CITES_LIST) && NAMES_DECISION.test(line));
/** Where an entry's words sit in sentence s, in order, and a test of whether they touch the unit [a, b]. */
const sits = (s, words) => {
  const at = [];
  for (let w = s.indexOf(words); w !== -1; w = s.indexOf(words, w + 1)) at.push(w);
  return ([a, b]) => {
    let lo = 0;
    let hi = at.length; // the first place whose words end after a
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (at[mid] + words.length > a) hi = mid;
      else lo = mid + 1;
    }
    return lo < at.length && at[lo] < b;
  };
};
/** Every unconditional ask in this file's text that no ALLOWED or ALWAYS_STOP entry names. Adds to `found` and `used`. */
export const scanText = (file, text, found = [], used = new Set()) => {
  text.split("\n").forEach((line, i) => {
    for (const s of unconditionalAsks(line)) {
      // #159 round 4 nice 2: a named exception is one sentence, found by its words, so it can't hide a second ask on its line.
      // #1418: inside that sentence it covers only the open units its words touch, so it can't hide a second ask there either.
      const units = openUnits(s);
      const entries = [...ALLOWED.filter(([f]) => f === file), ...alwaysStop(file, line)].map((entry) => [entry, sits(s, entry[1])])
        .filter(([, touches]) => units.some(touches));
      for (const [entry] of entries) used.add(entry);
      if (!units.every((u) => entries.some(([, touches]) => touches(u)))) found.push(`${file}:${i + 1}: ${s.slice(0, 120)}`);
    }
  });
  return { found, used };
};
/** Every unconditional ask in these files that no ALLOWED or ALWAYS_STOP entry names, and the entries that were used. */
export const scan = (files) => {
  const found = [];
  const used = new Set();
  for (const file of files) scanText(file, read(file), found, used);
  return { found, used };
};
export const mdFiles = (dir) => readdirSync(fileURLToPath(new URL(`../../${dir}`, import.meta.url)), { recursive: true }).filter((f) => f.endsWith(".md")).map((f) => `${dir}/${f.replaceAll("\\", "/")}`);
