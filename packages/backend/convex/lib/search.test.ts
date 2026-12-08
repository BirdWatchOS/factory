import { expect, test } from "vitest";
import { excerptOf } from "./search";

test("excerpts strip task-list markers only from list items", () => {
  expect(excerptOf("- [ ] Todo #5\n- [x] Done\n1. [X] Also done", [])).toBe(
    "Todo #5 Done Also done",
  );
  expect(excerptOf("```\n- [x] code\n```", [])).toBe("- [x] code");
  expect(excerptOf("[ ] Keep prose\n\n`[x] code`", [])).toBe("[ ] Keep prose [x] code");
});
