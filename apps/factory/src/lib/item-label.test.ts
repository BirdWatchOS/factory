import { describe, expect, it } from "vitest";

import { itemMeta } from "./item-label";

describe("itemMeta", () => {
  it("names a task by its item number", () => {
    expect(itemMeta({ id: "36", kind: "task", channel: null })).toBe("Task #36");
    expect(itemMeta({ id: 36, kind: "task", channel: "eng" })).toBe("Task #36");
  });

  it("names a thread by its channel, including nested paths", () => {
    expect(itemMeta({ id: 17, kind: "thread", channel: "eng" })).toBe("Thread · #eng");
    expect(itemMeta({ id: 17, kind: "thread", channel: "eng/backend" })).toBe(
      "Thread · #eng/backend",
    );
  });

  it("keeps missing thread channels readable", () => {
    expect(itemMeta({ id: 17, kind: "thread" })).toBe("Thread");
    expect(itemMeta({ id: 17, kind: "thread", channel: null })).toBe("Thread");
    expect(itemMeta({ id: 17, kind: "thread", channel: "" })).toBe("Thread");
  });
});
