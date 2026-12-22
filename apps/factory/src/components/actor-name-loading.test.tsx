import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { NAMES_LOADING } from "~/features/chat/names-loading";

import { ActorName } from "./actor-name";

vi.mock("~/features/chat/queries", () => ({ useActorNames: () => NAMES_LOADING }));

describe("ActorName while the board's people load", () => {
  it("shows a placeholder, not the handle a name would replace", () => {
    const html = renderToStaticMarkup(<ActorName actor="user:avery" />);
    expect(html).toContain("data-name-placeholder");
    // Only screen readers hear the handle meanwhile.
    expect(html.replace('<span class="sr-only">avery</span>', "")).not.toContain("avery");
  });

  it("keeps a name it was given, and waits only for an agent's person", () => {
    expect(renderToStaticMarkup(<ActorName actor="user:avery" name="Avery Chen" />)).not.toContain(
      "data-name-placeholder",
    );
    const agent = renderToStaticMarkup(<ActorName actor="user:jonas+codex" />);
    expect(agent).toContain(">codex</span>");
    expect(agent).toContain("data-name-placeholder");
    expect(agent).not.toContain("jonas");
  });
});
