import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { taskRunKeys } from "~/features/tasks/agent-run/api";
import { NO_MACHINE_TEXT } from "~/features/tasks/agent-run/run-model";
import type { TaskRunAvailability } from "~/harness/api-types";

import { SearchCutNote, SendActionRow } from "./quick-switcher";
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

  it("says the reason in its short form on the row's one line, with the full sentence as its title", () => {
    const html = renderRow({ enabled: true, missing: [], machines: [] });
    const reason = /<span class="([^"]*)" data-send-reason="" title="([^"]*)">([^<]*)</.exec(html);
    expect(reason?.[3]).toBe("Set up a machine first");
    expect(reason?.[2]).toBe(NO_MACHINE_TEXT);
    expect(reason?.[1]?.split(" ")).toContain("truncate");
    expect(html).not.toContain("max-sm:flex-col");
  });

  it("hides the key hint at phone width, so the reason has room", () => {
    const html = renderRow({ enabled: true, missing: [], machines: [] });
    expect(html).toMatch(
      /<span class="ms-auto max-sm:hidden"><kbd[^>]*>Ctrl\+Shift\+Enter<\/kbd><\/span>/,
    );
  });
});

describe("Mod+K's cut search list", () => {
  it("says how many matched in a polite status line, with the hint hidden at phone width", () => {
    const html = renderToStaticMarkup(<SearchCutNote text="20 of 57 matching messages shown." />);
    expect(html).toContain('role="status"');
    expect(html).toContain("20 of 57 matching messages shown.");
    expect(html).toContain('<span class="max-sm:hidden"> Add a word to narrow the search.</span>');
  });

  it("keeps an empty status line mounted, so the count's first text is read out", () => {
    const html = renderToStaticMarkup(<SearchCutNote text={null} />);
    expect(html).toBe('<p class="sr-only" data-search-cut="" role="status"></p>');
  });
});
