import { describe, expect, it } from "vitest";

import { connectionProblem } from "./connection";

describe("connectionProblem", () => {
  it("says offline while the browser has no network, even when the stream looks open", () => {
    expect(connectionProblem(false, "connected")).toBe("offline");
    expect(connectionProblem(false, "connecting")).toBe("offline");
  });

  it("says reconnecting while only the live updates stream is down", () => {
    expect(connectionProblem(true, "connecting")).toBe("reconnecting");
    expect(connectionProblem(true, "disconnected")).toBe("reconnecting");
  });

  it("shows nothing while both are fine", () => {
    expect(connectionProblem(true, "connected")).toBeNull();
  });
});
