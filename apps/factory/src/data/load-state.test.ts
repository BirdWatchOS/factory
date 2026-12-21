import { describe, expect, it } from "vitest";

import { loadState } from "./load-state";

describe("loadState", () => {
  it("shows a skeleton until the first answer", () => {
    expect(loadState({ isError: false, data: undefined })).toBe("loading");
  });

  it("shows the error only when there is nothing to show", () => {
    expect(loadState({ isError: true, data: undefined })).toBe("failed");
  });

  it("keeps the data it has when a fetch again fails, as when offline", () => {
    expect(loadState({ isError: true, data: { tasks: [] } })).toBe("ready");
    expect(loadState({ isError: false, data: { tasks: [] } })).toBe("ready");
  });
});
