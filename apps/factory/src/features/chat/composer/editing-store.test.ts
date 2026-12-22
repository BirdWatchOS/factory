import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  HOLD_TYPING_MAX_MS,
  HOLD_TYPING_MS,
  holdKey,
  holdTyped,
  holdTyping,
  holdTypingFor,
  releaseHeldTyping,
  takeHeldTyping,
  useEditingStore,
} from "./editing-store";

describe("text typed between Up and the editor's focus", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    useEditingStore.getState().stopEditing();
    vi.useRealTimers();
  });

  it("goes to the editor that opened, not the message box", () => {
    const giveBack = vi.fn();
    holdTyping("41", giveBack);
    useEditingStore.getState().startEditing("41");
    expect(holdTyped("f")).toBe(true);
    expect(holdTyped("ix")).toBe(true);
    expect(takeHeldTyping("41")).toEqual({ text: "fix", submit: false });
    // Taken: later typing is the message box's again, and nothing comes back to it.
    expect(holdTyped("a")).toBe(false);
    vi.advanceTimersByTime(HOLD_TYPING_MS);
    expect(giveBack).not.toHaveBeenCalled();
  });

  it("is not held when no edit is opening", () => {
    expect(holdTyped("a")).toBe(false);
  });

  it("stays put for another message's editor", () => {
    holdTyping("41", vi.fn());
    holdTyped("x");
    expect(takeHeldTyping("40").text).toBe("");
    expect(takeHeldTyping("41").text).toBe("x");
  });

  it("goes back to the message box when no editor takes it in time", () => {
    const giveBack = vi.fn();
    holdTyping("41", giveBack);
    holdTyped("hi");
    vi.advanceTimersByTime(HOLD_TYPING_MS);
    expect(giveBack).toHaveBeenCalledWith("hi");
    expect(holdTyped("a")).toBe(false);
  });

  it("goes back when the edit stops, or another message opens, before the editor focuses", () => {
    const first = vi.fn();
    holdTyping("41", first);
    holdTyped("a");
    useEditingStore.getState().stopEditing();
    expect(first).toHaveBeenCalledWith("a");

    const second = vi.fn();
    holdTyping("41", second);
    holdTyped("b");
    useEditingStore.getState().startEditing("39");
    expect(second).toHaveBeenCalledWith("b");
  });

  it("holds while Up looks for your last message, then waits for its editor", () => {
    const giveBack = vi.fn();
    holdTyping(null, giveBack);
    holdTyped("ab");
    expect(holdTypingFor("41")).toBe(true);
    holdTyped("c");
    expect(takeHeldTyping("41").text).toBe("abc");
    expect(giveBack).not.toHaveBeenCalled();
  });

  it("goes back when Up finds no message to edit", () => {
    const giveBack = vi.fn();
    holdTyping(null, giveBack);
    holdTyped("a");
    releaseHeldTyping();
    expect(giveBack).toHaveBeenCalledWith("a");
    expect(holdTypingFor("41")).toBe(false);
  });

  it("takes Backspace and Enter too, so Enter never sends the message box", () => {
    expect(holdKey("Enter")).toBe(false);
    holdTyping("41", vi.fn());
    holdTyped("xy");
    expect(holdKey("Backspace")).toBe(true);
    expect(holdKey("Shift+Enter")).toBe(true);
    expect(holdKey("Enter")).toBe(true);
    expect(takeHeldTyping("41")).toEqual({ text: "x", submit: true });
  });

  it("waits longer while the edit is still opening, up to a limit", () => {
    const giveBack = vi.fn();
    holdTyping("41", giveBack);
    useEditingStore.getState().startEditing("41");
    holdTyped("z");
    vi.advanceTimersByTime(HOLD_TYPING_MS);
    expect(giveBack).not.toHaveBeenCalled();
    vi.advanceTimersByTime(HOLD_TYPING_MAX_MS);
    expect(giveBack).toHaveBeenCalledWith("z");
  });
});
