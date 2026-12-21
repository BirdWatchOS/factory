import { describe, expect, it } from "vitest";

import { connectionText } from "./connection-status";

describe("connection notice", () => {
  it("says the app is offline and that changes can't be saved", () => {
    expect(connectionText("offline")).toEqual({
      line: "You're offline. Changes can't be saved until you're back online.",
      label: "You're offline. Changes can't be saved until you're back online.",
    });
  });

  it("says live updates are paused while reconnecting", () => {
    expect(connectionText("reconnecting").line).toBe("Reconnecting… live updates paused");
  });
});
