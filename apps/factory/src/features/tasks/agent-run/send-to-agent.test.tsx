// Send to agent's box is known at first paint: the session says whether the deployment has task
// runs on, so the panel header and the rows have their final size before the slower availability
// answers, and the description below does not move when it does.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { TaskRunAvailability } from "~/harness/api-types";
import type { MessageView } from "~/lib/board";
import { type Session, sessionQuery } from "~/lib/session";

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

type Answer = TaskRunAvailability | "loading" | "failed";

function render(
  options: {
    status?: string;
    canPost?: boolean;
    /** The deployment's switch, from the session. */
    runsOn?: boolean;
    availability?: Answer;
    place?: "header" | "row";
  } = {},
): string {
  const client = new QueryClient();
  const session: Session = {
    signedIn: true,
    realtimeNamespace: "test",
    taskRuns: options.runsOn ?? true,
  };
  client.setQueryData(sessionQuery.queryKey, session);
  const answer = options.availability ?? "loading";
  if (answer === "failed") {
    // As after the query's retries ran out: a fresh mount would ask again, and show it loading.
    client.setQueryDefaults(taskRunKeys.availability, { retryOnMount: false });
    client
      .getQueryCache()
      .build(client, { queryKey: taskRunKeys.availability })
      .setState({ status: "error", error: new Error("offline"), fetchStatus: "idle" });
  } else if (answer !== "loading") {
    client.setQueryData(taskRunKeys.availability, answer);
  }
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

const ON: TaskRunAvailability = {
  enabled: true,
  missing: [],
  machines: [{ signedIn: true } as TaskRunAvailability["machines"][number]],
};
const OFF: TaskRunAvailability = { enabled: false, missing: [], machines: [] };

/** The class of the (first) button: what sizes the box. */
function buttonClass(html: string): string | undefined {
  return /<button[^>]*class="([^"]*)"/.exec(html)?.[1];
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
    const html = render({ availability: ON });
    expect(html).not.toContain("data-send-placeholder");
    expect(html).toContain('aria-label="Send to agent: #115"');
  });
});

describe("Send to agent keeps one box from loading to the answer", () => {
  for (const place of ["header", "row"] as const) {
    it(`takes no place at all in the ${place} while the deployment has task runs off`, () => {
      // Production today: nothing while loading and nothing after, so nothing moves.
      expect(render({ place, runsOn: false })).toBe("");
      expect(render({ place, runsOn: false, availability: OFF })).toBe("");
      expect(render({ place, runsOn: false, availability: "failed" })).toBe("");
    });

    it(`holds the button's exact box in the ${place} while task runs are on`, () => {
      const loading = render({ place });
      const answered = render({ place, availability: ON });
      expect(loading).toContain("data-send-placeholder");
      expect(buttonClass(loading)).toBeDefined();
      expect(buttonClass(loading)).toBe(buttonClass(answered));
    });

    it(`shows the button, with no reason, in the ${place} when the availability fails`, () => {
      const loading = render({ place });
      const failed = render({ place, availability: "failed" });
      expect(failed).not.toContain("data-send-placeholder");
      expect(failed).toContain('aria-label="Send to agent: #115"');
      expect(failed).not.toContain('aria-disabled="true"');
      expect(buttonClass(failed)).toBe(buttonClass(loading));
    });
  }
});
