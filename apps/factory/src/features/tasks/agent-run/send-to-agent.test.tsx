// The panel header's Send to agent keeps its place while the server's answer loads, so the header
// has its final height from the first paint and the description below does not move.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { TaskRunAvailability } from "~/harness/api-types";
import type { MessageView } from "~/lib/board";

import { taskRunKeys } from "./api";
import { SendToAgent } from "./send-to-agent";

function root(status: string): MessageView {
  return {
    id: "115",
    board: "main",
    deleted: false,
    task: { status, run: null },
  } as unknown as MessageView;
}

function render(
  options: {
    status?: string;
    canPost?: boolean;
    availability?: TaskRunAvailability;
    place?: "header" | "row";
  } = {},
): string {
  const client = new QueryClient();
  if (options.availability) client.setQueryData(taskRunKeys.availability, options.availability);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <SendToAgent
        canPost={options.canPost ?? true}
        place={options.place ?? "header"}
        root={root(options.status ?? "todo")}
      />
    </QueryClientProvider>,
  );
}

describe("Send to agent while task runs' availability loads", () => {
  it("keeps the header button's place, unseen and out of reach", () => {
    const html = render();
    expect(html).toContain("data-send-placeholder");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("invisible");
    expect(html).toContain("inert");
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain("Send to agent");
    expect(html).not.toContain("aria-label");
  });

  it("keeps no place where the button would not show", () => {
    expect(render({ status: "done" })).toBe("");
    expect(render({ status: "canceled" })).toBe("");
    expect(render({ canPost: false })).toBe("");
  });

  it("shows the real button once the answer is there", () => {
    const html = render({
      availability: {
        enabled: true,
        missing: [],
        machines: [{ signedIn: true } as TaskRunAvailability["machines"][number]],
      },
    });
    expect(html).not.toContain("data-send-placeholder");
    expect(html).toContain('aria-label="Send to agent: #115"');
  });

  it("shows nothing once the server says task runs are off", () => {
    expect(render({ availability: { enabled: false, missing: [], machines: [] } })).toBe("");
  });
});
