import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ConnectionBanner, connectionText } from "./connection-status";

vi.mock("~/data/connection", () => ({ useConnectionStatus: () => "offline" }));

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

describe("the line under the top bar", () => {
  it("wraps instead of cutting the words off on a narrow screen", () => {
    const html = renderToStaticMarkup(<ConnectionBanner />);
    expect(html).toContain(
      "You&#x27;re offline. Changes can&#x27;t be saved until you&#x27;re back online.",
    );
    expect(html).not.toContain("truncate");
    // A floor, not a fixed height: a second line makes it taller.
    expect(html).toContain("min-h-7");
    expect(html).not.toMatch(/(^|[\s"])h-7(\s|")/);
  });
});
