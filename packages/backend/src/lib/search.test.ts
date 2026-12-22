import { expect, test } from "vitest";

import { sql } from "../db/sql";
import { newTest } from "../test/setup";
import { excerptOf, parseSearch } from "./search";

test("excerpts strip task-list markers only from list items", () => {
  expect(excerptOf("- [ ] Todo #5\n- [x] Done\n1. [X] Also done", [])).toBe(
    "Todo #5 Done Also done",
  );
  expect(excerptOf("```\n- [x] code\n```", [])).toBe("- [x] code");
  expect(excerptOf("[ ] Keep prose\n\n`[x] code`", [])).toBe("[ ] Keep prose [x] code");
});

test.each([
  ["deploy failed", "'deploy' & 'failed'"],
  ['"exact phrase"', "('exact' <-> 'phrase')"],
  ["deploy -staging", "'deploy' & !'staging'"],
  ['-"dry run" ship', "'ship' & !('dry' <-> 'run')"],
  ["depl*", "'depl':*"],
  ["src/li*", "('src' <-> 'li':*)"],
  ["reads.ts", "('reads' <-> 'ts')"],
  ["a*", "'a'"],
  ["foo-bar", "('foo' <-> 'bar')"],
  ["deploy - failed", "'deploy' & 'failed'"],
  ['"a b', "('a' <-> 'b')"],
  ['"depl*"', "'depl'"],
  ["it's", "('it' <-> 's')"],
  ["Ünïcode 東京", "'Ünïcode' & '東京'"],
  ['x"y z"', "'x' & ('y' <-> 'z')"],
  ["-depl*  ok", "'ok' & !'depl':*"],
])("parseSearch(%j) is %s", (q, tsquery) => {
  expect(parseSearch(q).tsquery).toBe(tsquery);
});

test.each([
  ["bul", "'bul':*"],
  ["e2e-p", "('e2e':* <-> 'p':*)"],
  ["e2e-p4-a bu", "('e2e':* <-> 'p4':* <-> 'a':*) & 'bu':*"],
  ["a", "'a':*"],
  ["b ship", "'b':* & 'ship':*"],
  ['"exact phr"', "('exact' <-> 'phr')"],
  ['"exact phr', "('exact' <-> 'phr':*)"],
  ['"b', "'b':*"],
  ["-b", null],
  ["ship -stag", "'ship':* & !'stag'"],
])("parseSearch(%j) by word starts is %s", (q, tsquery) => {
  expect(parseSearch(q, { wordStarts: true }).tsquery).toBe(tsquery);
});

test.each(["", "   ", "-deploy", '-"dry run"', "...///", "*", "- -", '""'])(
  "parseSearch(%j) matches nothing",
  (q) => {
    expect(parseSearch(q)).toEqual({ tsquery: null, words: [], required: [] });
  },
);

test("a search keeps its first 16 terms, and words are the ones to match", () => {
  const q = Array.from({ length: 20 }, (_, i) => `w${i}`).join(" ");
  expect(parseSearch(q).tsquery?.split(" & ")).toHaveLength(16);
  expect(parseSearch('deploy -staging "dry run" src/li*').words).toEqual([
    "deploy",
    "dry",
    "run",
    "src",
    "li",
  ]);
});

test("every query the parser makes is one Postgres accepts", async () => {
  const t = await newTest();
  const hostile = [
    "'",
    "\\",
    "&|!():*<>",
    "a'b c\\d",
    "'deploy' | 'x':*",
    "!!a & (b",
    "a <-> b <2> c",
    "😀 deploy 😀",
    "deploy—failed",
    "naïve café",
    "x😀y*",
    "«quoted» “smart” ‘single’",
    "a\u0000b",
    "x".repeat(200),
    `"${"y ".repeat(90)}"`,
    "-a* -b* c:*",
    "1.2.3 v1 0x1F",
    "ab* cd* ef*",
    "¹ -x",
    "½",
    "① foo",
  ];
  await t.run(async (db) => {
    for (const q of hostile) {
      const { tsquery, required } = parseSearch(q);
      if (tsquery === null) continue;
      const row = await db.one<{ q: string; words: boolean }>(
        sql`select to_tsquery('simple', ${tsquery})::text as q,
              (select bool_and(numnode(to_tsquery('simple', w)) > 0)
               from unnest(${required}::text[]) as w) as words`,
      );
      expect(typeof row.q, q).toBe("string");
      // A word Postgres makes nothing of fails the search's check, so it finds nothing.
      expect(row.words, q).toBe(!["¹ -x", "½", "① foo"].includes(q));
    }
  });
});
