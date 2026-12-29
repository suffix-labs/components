// House copy rules, checked at build time.
//
// Every app has a style guide that reviewers enforce by eye ("curly
// apostrophes", "no em dashes", "no period on a one-line status"). Each such
// comment is a ticket. This package turns the guide into rules an agent can
// run, read and fix: every finding names the key, the rule, why, and (when the
// fix is mechanical) the corrected text.
//
// Nothing here is app-specific. An app picks rules and options in its source
// (`copyRules`); the defaults are only a starting point.

export type CopyEntry = {
  /** Dotted key, e.g. `activity.emptyAll`. */
  key: string;
  text: string;
  /** Where the entry came from, for messages. */
  file?: string;
};

export type Finding = {
  key: string;
  file?: string;
  rule: RuleName;
  message: string;
  text: string;
  /** The corrected text when the fix is mechanical. */
  fix?: string;
};

export type RuleName =
  | "curlyApostrophes"
  | "curlyQuotes"
  | "noEmDash"
  | "noEnDash"
  | "noTrailingPeriodOnOneLine"
  | "bannedPhrases"
  | "maxLength";

export type CopyRules = {
  /** don't -> don’t, carmakers' -> carmakers’. */
  curlyApostrophes?: boolean;
  /** "AAPL" -> “AAPL”. */
  curlyQuotes?: boolean;
  noEmDash?: boolean;
  /** En dashes; set `allowInRanges` to keep 1–5 style ranges. */
  noEnDash?: boolean | { allowInRanges: boolean };
  /** A string that is one sentence does not end with a period. Multi-sentence copy keeps its periods. `keys` limits it to matching key globs (e.g. `*.empty*`, `*.error*`). */
  noTrailingPeriodOnOneLine?: boolean | { keys: string[] };
  /** Phrases that never ship, each with the reason shown to the author. */
  bannedPhrases?: { phrase: string; reason: string; caseSensitive?: boolean }[];
  /** Max characters per key glob (`*` wildcard), e.g. `{ "*.title": 40 }`. */
  maxLength?: Record<string, number>;
};

export const ruleNames: RuleName[] = [
  "curlyApostrophes",
  "curlyQuotes",
  "noEmDash",
  "noEnDash",
  "noTrailingPeriodOnOneLine",
  "bannedPhrases",
  "maxLength",
];

/** i18next `{{x}}`, ICU/our `{x}`, and `<tag>`/`</tag>` markup are not prose. */
const PLACEHOLDER = /\{\{[^}]*\}\}|\{[^}]*\}|<\/?[a-zA-Z][^>]*>/g;

/** Replace placeholders with same-length filler so offsets survive and rules ignore them. */
function maskPlaceholders(text: string): string {
  return text.replace(PLACEHOLDER, (m) => "\u0000".repeat(m.length));
}

/** Apply `fn` only to the prose parts of `text`, leaving placeholders untouched. */
function mapProse(text: string, fn: (prose: string) => string): string {
  let out = "";
  let last = 0;
  for (const m of text.matchAll(PLACEHOLDER)) {
    out += fn(text.slice(last, m.index)) + m[0];
    last = (m.index ?? 0) + m[0].length;
  }
  return out + fn(text.slice(last));
}

const APOSTROPHE = /(\p{L})'(\p{L})|(\p{L}s)'(?=[\s.,!?;:)]|$)/gu;

function curlApostrophes(prose: string): string {
  return prose.replace(APOSTROPHE, (_m, a, b, plural) => (plural ? `${plural}\u2019` : `${a}\u2019${b}`));
}

function curlQuotes(prose: string): string {
  let open = true;
  return prose.replace(/"/g, () => {
    const q = open ? "\u201C" : "\u201D";
    open = !open;
    return q;
  });
}

/** One sentence: no sentence break (". ", "! ", "? ") before the end. */
function isOneSentence(text: string): boolean {
  const body = maskPlaceholders(text).trim();
  return !/[.!?]["”’)]?\s+\S/.test(body.slice(0, -1));
}

function globToRegExp(glob: string): RegExp {
  return new RegExp(`^${glob.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
}

export function checkCopy(entries: CopyEntry[], rules: CopyRules): Finding[] {
  const findings: Finding[] = [];
  const add = (e: CopyEntry, rule: RuleName, message: string, fix?: string) =>
    findings.push({ key: e.key, ...(e.file ? { file: e.file } : {}), rule, message, text: e.text, ...(fix !== undefined ? { fix } : {}) });
  const lengthRules = Object.entries(rules.maxLength ?? {}).map(([g, n]) => [globToRegExp(g), n, g] as const);
  const periodScope =
    typeof rules.noTrailingPeriodOnOneLine === "object" ? rules.noTrailingPeriodOnOneLine.keys.map(globToRegExp) : undefined;

  for (const e of entries) {
    const prose = maskPlaceholders(e.text);

    if (rules.curlyApostrophes && APOSTROPHE.test(prose)) {
      APOSTROPHE.lastIndex = 0;
      add(e, "curlyApostrophes", "Use a curly apostrophe (’), not a straight one (').", mapProse(e.text, curlApostrophes));
    }
    APOSTROPHE.lastIndex = 0;

    if (rules.curlyQuotes && prose.includes('"')) {
      add(e, "curlyQuotes", "Use curly quote marks (“ ”), not straight ones (\").", mapProse(e.text, curlQuotes));
    }

    if (rules.noEmDash && prose.includes("\u2014")) {
      add(e, "noEmDash", "No em dashes (—) in copy. Split the sentence, or use a comma or colon.");
    }

    if (rules.noEnDash) {
      const allowRanges = typeof rules.noEnDash === "object" && rules.noEnDash.allowInRanges;
      const stripped = allowRanges ? prose.replace(/(\d|\u0000)\s?\u2013\s?(\d|\u0000)/g, "$1$2") : prose;
      if (stripped.includes("\u2013")) {
        add(e, "noEnDash", allowRanges ? "En dashes (–) only between numbers in a range (1–5)." : "No en dashes (–) in copy.");
      }
    }

    if (rules.noTrailingPeriodOnOneLine && (!periodScope || periodScope.some((re) => re.test(e.key)))) {
      const trimmed = e.text.trimEnd();
      if (trimmed.endsWith(".") && !trimmed.endsWith("..") && isOneSentence(trimmed)) {
        add(e, "noTrailingPeriodOnOneLine", "One-sentence copy has no final period.", trimmed.slice(0, -1));
      }
    }

    for (const b of rules.bannedPhrases ?? []) {
      const hay = b.caseSensitive ? prose : prose.toLowerCase();
      const needle = b.caseSensitive ? b.phrase : b.phrase.toLowerCase();
      if (hay.includes(needle)) add(e, "bannedPhrases", `"${b.phrase}" is not used: ${b.reason}`);
    }

    for (const [re, n, glob] of lengthRules) {
      if (re.test(e.key) && e.text.length > n) {
        add(e, "maxLength", `${e.text.length} characters; keys matching ${glob} have at most ${n}.`);
      }
    }
  }
  return findings;
}

/** Apply every mechanical fix; returns the entries with corrected text (unfixable findings stay as they are). */
export function fixCopy(entries: CopyEntry[], rules: CopyRules): CopyEntry[] {
  return entries.map((e) => {
    let text = e.text;
    // Re-run until stable so fixes compose (curl, then drop the period).
    for (let i = 0; i < 4; i++) {
      const f = checkCopy([{ ...e, text }], rules).find((x) => x.fix !== undefined);
      if (!f || f.fix === undefined) break;
      text = f.fix;
    }
    return { ...e, text };
  });
}

/** Apply mechanical fixes to every string in a JSON message tree, preserving its shape (nested objects, arrays, keys containing dots). */
export function fixMessages(tree: unknown, rules: CopyRules, prefix = ""): unknown {
  if (typeof tree === "string") return fixCopy([{ key: prefix, text: tree }], rules)[0]!.text;
  if (Array.isArray(tree)) return tree.map((v, i) => fixMessages(v, rules, `${prefix}.${i}`));
  if (tree && typeof tree === "object") {
    return Object.fromEntries(
      Object.entries(tree).map(([k, v]) => [k, fixMessages(v, rules, prefix ? `${prefix}.${k}` : k)]),
    );
  }
  return tree;
}

/** Flatten an i18next-style JSON tree (`{ a: { b: "x" } }`) into entries keyed `prefix.a.b`. Arrays index by position. */
export function flattenMessages(tree: unknown, prefix = "", file?: string): CopyEntry[] {
  const out: CopyEntry[] = [];
  const walk = (node: unknown, key: string) => {
    if (typeof node === "string") out.push({ key, text: node, ...(file ? { file } : {}) });
    else if (Array.isArray(node)) node.forEach((v, i) => walk(v, `${key}.${i}`));
    else if (node && typeof node === "object") {
      for (const [k, v] of Object.entries(node)) walk(v, key ? `${key}.${k}` : k);
    }
  };
  walk(tree, prefix);
  return out;
}

/** A readable report, one finding per line, grouped by rule. */
export function formatFindings(findings: Finding[]): string {
  if (findings.length === 0) return "Copy: no findings.";
  const byRule = new Map<RuleName, Finding[]>();
  for (const f of findings) byRule.set(f.rule, [...(byRule.get(f.rule) ?? []), f]);
  const lines: string[] = [];
  for (const [rule, fs] of byRule) {
    lines.push(`${rule} (${fs.length}): ${fs[0]!.message}`);
    for (const f of fs) lines.push(`  ${f.key}: ${JSON.stringify(f.text)}${f.fix !== undefined ? ` -> ${JSON.stringify(f.fix)}` : ""}`);
  }
  const fixable = findings.filter((f) => f.fix !== undefined).length;
  lines.push(`${findings.length} finding(s), ${fixable} fixable with --fix.`);
  return lines.join("\n");
}
