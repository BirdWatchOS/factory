import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { taskRunKeys } from "~/features/tasks/agent-run/api";
import { NO_MACHINE_TEXT } from "~/features/tasks/agent-run/run-model";
import type { TaskRunAvailability } from "~/harness/api-types";

import { SendActionRow } from "./quick-switcher";
import { SEND_TO_AGENT_SHORTCUT } from "./shortcuts";

function renderRow(availability: TaskRunAvailability): string {
  const client = new QueryClient();
  client.setQueryData(taskRunKeys.availability, availability);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <SendActionRow keys={SEND_TO_AGENT_SHORTCUT.keys} label="Send to agent…" />
    </QueryClientProvider>,
  );
}

describe("Mod+K's Send to agent…", () => {
  it("shows its key hint, as the other task commands do", () => {
    const html = renderRow({
      enabled: true,
      missing: [],
      machines: [{ signedIn: true } as TaskRunAvailability["machines"][number]],
    });
    expect(html).toContain("Ctrl+Shift+Enter");
  });

  it("keeps the key hint beside the reason while sending is not possible", () => {
    const html = renderRow({ enabled: true, missing: [], machines: [] });
    expect(html).toContain(NO_MACHINE_TEXT);
    expect(html).toContain("Ctrl+Shift+Enter");
    expect(html.indexOf(NO_MACHINE_TEXT)).toBeLessThan(html.indexOf("Ctrl+Shift+Enter"));
  });

  it("puts the reason on a line of its own at phone width, where it wraps instead of being cut", () => {
    const html = renderRow({ enabled: true, missing: [], machines: [] });
    const reason = /<span class="([^"]*)" data-send-reason=""/.exec(html)?.[1]?.split(" ") ?? [];
    expect(reason).toContain("sm:truncate");
    expect(reason).not.toContain("truncate");
    expect(html).toContain("max-sm:flex-col");
  });
});
