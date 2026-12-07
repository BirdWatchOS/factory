import { describe, expect, it } from "vitest";

import { authErrorText, OFFLINE_TEXT, RATE_LIMIT_TEXT, thrownAuthErrorText } from "./auth-errors";
import { confirmProblem, passwordProblem } from "./password-rules";

describe("authErrorText", () => {
  it("uses the fallback when there is no error", () => {
    expect(authErrorText(null, "Could not sign in.")).toBe("Could not sign in.");
  });

  it("explains rate limits before anything else", () => {
    expect(authErrorText({ status: 429, code: "INVALID_TOKEN" }, "x")).toBe(RATE_LIMIT_TEXT);
  });

  it("maps known codes to plain words", () => {
    expect(authErrorText({ code: "INVALID_EMAIL_OR_PASSWORD", status: 401 }, "x")).toBe(
      "That email and password don't match an account.",
    );
  });

  it("prefers a screen's own words for a code", () => {
    expect(
      authErrorText({ code: "INVALID_TOKEN", status: 400 }, "x", { INVALID_TOKEN: "Ask again." }),
    ).toBe("Ask again.");
  });

  it("falls back to the server message, then the fallback", () => {
    expect(authErrorText({ code: "SOMETHING_NEW", message: "New thing", status: 400 }, "x")).toBe(
      "New thing",
    );
    expect(authErrorText({ code: "SOMETHING_NEW", message: " ", status: 400 }, "x")).toBe("x");
  });

  it("reads a network failure as offline", () => {
    expect(authErrorText({ status: 0 }, "x")).toBe(OFFLINE_TEXT);
    expect(thrownAuthErrorText(new TypeError("Failed to fetch"), "x")).toBe(OFFLINE_TEXT);
    expect(thrownAuthErrorText("boom", "x")).toBe("x");
  });
});

describe("password rules", () => {
  it("needs 12 to 128 characters", () => {
    expect(passwordProblem("short")).toBe("Use at least 12 characters.");
    expect(passwordProblem("a".repeat(12))).toBeNull();
    expect(passwordProblem("a".repeat(129))).toBe("Use at most 128 characters.");
  });

  it("checks the confirmation only once something is typed", () => {
    expect(confirmProblem("correct horse battery", "")).toBeNull();
    expect(confirmProblem("correct horse battery", "correct")).toBe("Passwords do not match.");
    expect(confirmProblem("correct horse battery", "correct horse battery")).toBeNull();
  });
});
