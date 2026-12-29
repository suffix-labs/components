import { describe, expect, it } from "vitest";
import { checkCopy, fixCopy, fixMessages, flattenMessages, type CopyRules } from "./index";

const all: CopyRules = {
  curlyApostrophes: true,
  curlyQuotes: true,
  noEmDash: true,
  noEnDash: { allowInRanges: true },
  noTrailingPeriodOnOneLine: true,
  bannedPhrases: [{ phrase: "your money is safe", reason: "reassurance does not change what the customer does next" }],
  maxLength: { "*.title": 10 },
};

const rules = (entries: [string, string][]) =>
  checkCopy(entries.map(([key, text]) => ({ key, text })), all).map((f) => [f.key, f.rule, f.fix]);

describe("checkCopy", () => {
  it("curls apostrophes between letters and after plural s, not placeholders", () => {
    expect(rules([["a", "You're set"], ["b", "carmakers' deals"], ["c", "{{name}}'s ok"]])).toEqual([
      ["a", "curlyApostrophes", "You’re set"],
      ["b", "curlyApostrophes", "carmakers’ deals"],
    ]);
  });

  it("curls quote pairs", () => {
    expect(rules([["a", 'Search "AAPL"']])).toEqual([["a", "curlyQuotes", "Search “AAPL”"]]);
  });

  it("flags em dashes, and en dashes outside numeric ranges", () => {
    expect(rules([["a", "Fast — free"], ["b", "1–5 days"], ["c", "{{min}}–{{max}} days"], ["d", "Now – later"]])).toEqual([
      ["a", "noEmDash", undefined],
      ["d", "noEnDash", undefined],
    ]);
  });

  it("drops the final period from one-sentence copy only", () => {
    expect(rules([["a", "Nothing matches this filter yet."], ["b", "It failed. Try again."], ["c", "Wait..."]])).toEqual([
      ["a", "noTrailingPeriodOnOneLine", "Nothing matches this filter yet"],
    ]);
  });

  it("explains banned phrases and length limits", () => {
    const f = checkCopy(
      [
        { key: "x.body", text: "Don’t worry, your money is safe" },
        { key: "x.title", text: "A very long title" },
      ],
      all,
    );
    expect(f.map((x) => x.rule)).toEqual(["bannedPhrases", "maxLength"]);
    expect(f[0]!.message).toContain("reassurance");
    expect(f[1]!.message).toContain("at most 10");
  });

  it("limits the period rule to key globs when scoped", () => {
    const f = checkCopy(
      [
        { key: "activity.emptyAll", text: "Deposits and trades appear here." },
        { key: "activity.bridgeFinal", text: "Transfers are final upon submission." },
      ],
      { noTrailingPeriodOnOneLine: { keys: ["*.empty*"] } },
    );
    expect(f.map((x) => x.key)).toEqual(["activity.emptyAll"]);
  });

  it("does nothing for rules that are off", () => {
    expect(checkCopy([{ key: "a", text: "Don't — stop." }], {})).toEqual([]);
  });
});

describe("fixCopy", () => {
  it("composes fixes", () => {
    expect(fixCopy([{ key: "a", text: "You're set." }], all)[0]!.text).toBe("You’re set");
  });
});

describe("flattenMessages", () => {
  it("keys nested trees and arrays", () => {
    expect(flattenMessages({ a: { b: "x", c: ["y", "z"] } }, "ns")).toEqual([
      { key: "ns.a.b", text: "x" },
      { key: "ns.a.c.0", text: "y" },
      { key: "ns.a.c.1", text: "z" },
    ]);
  });
});

describe("fixMessages", () => {
  it("keeps the tree shape, including dotted keys and arrays", () => {
    const tree = { "a.b": "don't", nested: { list: ["can't", 3], ok: "fine" } };
    expect(fixMessages(tree, { curlyApostrophes: true })).toEqual({
      "a.b": "don\u2019t",
      nested: { list: ["can\u2019t", 3], ok: "fine" },
    });
  });
});
