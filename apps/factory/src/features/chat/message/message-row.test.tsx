import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { MessageView } from "~/lib/board";

import { MessageRow } from "./message-row";

const { names, actions } = vi.hoisted(() => {
  const names = new Map([["user:jonas", "Jonas Weber"]]);
  return {
    names,
    actions: {
      kind: "thread",
      me: { actor: "user:viewer" },
      names,
      editingId: null,
      canEdit: () => false,
      coarsePointer: false,
    },
  };
});
vi.mock("./timeline-actions", () => ({ useTimelineActions: () => actions }));
vi.mock("~/lib/router", () => ({ useSearch: () => ({}) }));
vi.mock("~/features/chat/queries", () => ({ useActorNames: () => names }));
vi.mock("~/components/avatar", () => ({ Avatar: () => null }));
vi.mock("~/components/message-text", () => ({ MessageText: () => <p>Message body</p> }));
vi.mock("~/components/emoji-picker", () => ({ EmojiPicker: () => null }));
vi.mock("./message-menu", () => ({ MessageMenu: () => null }));
vi.mock("./message-toolbar", () => ({ MessageToolbar: () => null }));
vi.mock("./reactions", () => ({ Reactions: () => null }));
vi.mock("~/lib/time", async (original) => ({
  ...(await original<typeof import("~/lib/time")>()),
  useTimeZone: () => "UTC",
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  // No provider: ListTooltipTrigger (components/list-tooltip.tsx) falls back to the trigger below.
  useSharedTooltip: () => null,
  SharedTooltipTrigger: ({
    render,
    label,
    children,
  }: {
    render: ReactElement<{ children?: ReactNode; "data-tooltip"?: string }>;
    label: string;
    children?: ReactNode;
  }) => cloneElement(render, { "data-tooltip": label }, children ?? render.props.children),
}));

function message(actor: string): MessageView {
  return {
    id: "22",
    board: "main",
    channel: null,
    text: "Hello",
    re: "21",
    replyTo: null,
    author: { actor, principal: "user:jonas", profile: null },
    labels: {},
    reactions: {},
    mentions: [],
    createdAt: Date.UTC(2026, 11, 8, 20, 47),
    editedAt: null,
    deleted: false,
    revision: 1,
    version: 1,
  };
}

describe("panel message attribution", () => {
  it("keeps an empty task root as a tab stop without vertical padding", () => {
    const html = renderToStaticMarkup(
      <MessageRow message={message("user:jonas")} hideBody tabStop />,
    );
    expect(html).toContain("py-0 data-[grouped=true]:py-0");
    expect(html).toContain('role="article" tabindex="0"');
    expect(html).not.toContain("Message body");
  });

  it("keeps agent attribution, badge and clock in the name header with an unchanged accessible row label", () => {
    const html = renderToStaticMarkup(<MessageRow message={message("user:jonas+codex")} />);
    expect(html).toContain('aria-label="codex via Jonas Weber, 8:47 PM: Hello"');
    expect(html).toContain('data-slot="agent-tag"');
    expect(html).toContain('data-tooltip="codex (agent) via Jonas Weber"');
    expect(html).toContain(">via Jonas</span>");
    expect(html).toMatch(
      /<span[^>]*tabindex="0"[^>]*data-tooltip="codex \(agent\) via Jonas Weber">via Jonas<\/span>/,
    );
    expect(html).toContain("rounded-sm");
    expect(html).toContain("outline-none focus-visible:ring-2 focus-visible:ring-ring");
    expect(html).toContain(">8:47 PM</time>");
    expect(html).not.toContain("flex-col");
  });

  it("keeps the dark self-mention fill and toolbar background in step", () => {
    const html = renderToStaticMarkup(
      <MessageRow message={{ ...message("user:jonas+codex"), mentions: ["user:viewer"] }} />,
    );
    expect(html).toContain("bg-warning/5");
    expect(html).toContain("shadow-[inset_2px_0_0_var(--warning)]");
    expect(html).toContain("dark:bg-warning/10");
    expect(html).toContain("dark:hover:bg-warning/10");
    expect(html).toContain(
      "dark:[--row-bg:color-mix(in_oklab,var(--warning)_10%,var(--background))]",
    );
    expect(html).toContain(
      "dark:hover:[--row-bg:color-mix(in_oklab,var(--warning)_10%,var(--background))]",
    );
  });

  it("keeps human headers on the existing name and clock path", () => {
    const html = renderToStaticMarkup(<MessageRow message={message("user:jonas")} />);
    expect(html).toContain('aria-label="Jonas Weber, 8:47 PM: Hello"');
    expect(html).toContain(">8:47 PM</time>");
    expect(html).not.toContain('data-slot="agent-tag"');
    expect(html).not.toContain(">via ");
  });
});

describe("message attachments", () => {
  it("reads the files after the text, and shows them outside the body", () => {
    const html = renderToStaticMarkup(
      <MessageRow
        message={{
          ...message("user:jonas"),
          text: "",
          attachments: [
            {
              id: "att_aaaaaaaaaaaaaaaa",
              name: "report.pdf",
              type: "application/pdf",
              size: 2048,
              width: null,
              height: null,
              durationMs: null,
              animated: false,
              hasAlpha: false,
              lines: null,
              placeholder: null,
              preview: "none",
              scan: "off",
            },
          ],
        }}
      />,
    );
    expect(html).toContain('aria-label="Jonas Weber, 8:47 PM: 1 attachment: report.pdf"');
    expect(html).toContain('aria-label="Open report.pdf, 2 KB PDF"');
  });
});
