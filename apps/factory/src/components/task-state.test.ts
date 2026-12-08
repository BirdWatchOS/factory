import { describe, expect, it } from "vitest";

import { leaseLeft } from "./task-state";

describe("leaseLeft", () => {
  it.each([
    [-1, "0:00"],
    [0, "0:00"],
    [1, "0:01"],
    [59, "0:59"],
    [60, "1:00"],
    [65, "1:05"],
    [119, "1:59"],
    [120, "2:00"],
    [179, "2:59"],
    [299, "4:59"],
    [300, "5m"],
    [3372, "56m"],
    [3599, "59m"],
    [3600, "1h"],
    [3659, "1h"],
    [3840, "1h 4m"],
    [7200, "2h"],
  ])("formats %i seconds as %s", (seconds, expected) => {
    expect(leaseLeft(seconds)).toBe(expected);
  });
});
