import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { ChannelIntro } from "./channel-intro";

vi.mock("~/features/chat/queries", () => ({ useActorNames: () => new Map() }));

it("directs an empty channel to New thread instead of a removed bottom composer", () => {
  const html = renderToStaticMarkup(
    <ChannelIntro channel="general" createdBy={null} createdAt={Date.UTC(2026, 11, 8)} />,
  );
  expect(html).toContain("Use New thread to start the first discussion.");
  expect(html).not.toContain("below");
});

it("uses a compact heading, no tile and no space after the hash", () => {
  const html = renderToStaticMarkup(
    <ChannelIntro channel="general" createdBy="user:ana" createdAt={Date.UTC(2026, 11, 8)} />,
  );
  expect(html).toContain("This is the start of");
  expect(html).toContain(">#general</span>");
  expect(html).not.toContain("# general");
  expect(html).toContain("text-sm font-semibold");
  expect(html).not.toContain("size-12");
  expect(html).not.toContain("px-2");
  expect(html).toContain("Use New thread to start the first discussion.");
  expect(html).not.toContain("Each topic has its own discussion");
  expect(html).toContain("made this channel");
});
it("shows a small inline lock before a private channel name", () => {
  const html = renderToStaticMarkup(
    <ChannelIntro channel="incidents" visibility="private" createdBy={null} createdAt={1} />,
  );
  expect(html).toContain("lucide-lock");
  expect(html).toContain("inline size-3.5");
  expect(html).toContain("incidents</span>");
  expect(html.replace(/<[^>]+>/g, "")).toContain("private incidents");
  expect(html).not.toContain("#incidents");
});
