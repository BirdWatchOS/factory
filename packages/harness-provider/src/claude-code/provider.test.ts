import { describe, expect, it } from "vitest";
import type { TurnInput } from "../generic/types.ts";
import { turnPrompt } from "./provider.ts";

const input: TurnInput = {
  sessionId: "6c1f7a4e-2a7b-4c8e-9d3f-0b1e2c3d4e5f",
  turnId: "0f0e0d0c-0b0a-4908-8706-050403020100",
  attempt: 1,
  text: "Rename X to Y.",
  conversationId: "6c1f7a4e-2a7b-4c8e-9d3f-0b1e2c3d4e5f",
  cwd: "/vercel/sandbox/work",
};

describe("turnPrompt", () => {
  it("sends the message as it is on the first run", () => {
    expect(turnPrompt(input, "new")).toBe("Rename X to Y.");
    expect(turnPrompt(input, "resume")).toBe("Rename X to Y.");
  });

  it("sends the message as it is when a restarted run finds no conversation", () => {
    expect(turnPrompt({ ...input, attempt: 2 }, "new")).toBe("Rename X to Y.");
  });

  it("keeps the message in the note a restarted run sends to a resumed conversation", () => {
    const prompt = turnPrompt({ ...input, attempt: 2 }, "resume");
    expect(prompt).toMatch(/^Your previous run was cut off before it finished\./);
    expect(prompt).toContain("\n\nRename X to Y.\n\n");
    expect(prompt).toMatch(/do not redo finished steps\. Otherwise, start on it now\.$/);
  });
});
