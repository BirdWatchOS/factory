import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AnchorHTMLAttributes } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { pendingTopicThread } from "~/data/optimistic";
import type { TopicThread } from "~/data/queries";

import { TopicCard } from "./topic-card";

vi.stubGlobal("location", { origin: "https://factory.test" });
vi.mock("~/features/chat/queries", () => ({ useActorNames: () => new Map() }));
vi.mock("~/lib/router", () => ({
  Link: ({
    to: _to,
    search,
    preload: _preload,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    to: string;
    search: (prev: Record<string, unknown>) => Record<string, unknown>;
    preload?: string;
  }) => {
    const params = search({});
    return (
      <a {...props} href={params.task ? `?task=${params.task}` : `?thread=${params.thread}`} />
    );
  },
}));

const actor = { actor: "user:ana+codex", principal: "user:ana" };
function thread(): TopicThread {
  const pending = pendingTopicThread(
    {
      board: "main",
      channel: "general",
      title: "Topic",
      text: "Hello @[user:ana]",
      idempotencyKey: "k",
    },
    actor,
    Date.UTC(2026, 11, 8),
  );
  return { ...pending, root: { ...pending.root, id: "7" } };
}
function render(row: TopicThread, selected = row.root.id === "7") {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <TopicCard thread={row} me="user:me" selected={selected} />
    </QueryClientProvider>,
  );
}

describe("topic card navigation", () => {
  it("offers a stock Reply footer when there are no links or replies", () => {
    const html = render(thread());
    expect(html).toContain("data-topic-meta");
    expect(html).toContain("mt-3 flex min-h-6 items-center gap-2");
    const reply = html.match(/<a[^>]*data-slot="button"[^>]*>.*?Reply<\/a>/)?.[0];
    expect(reply).toContain('href="?thread=7"');
    expect(reply).toContain("relative z-10 -ms-2");
    expect(reply).toContain("lucide-reply");
    expect(reply).not.toContain("lucide-messages-square");
    expect(html).not.toContain("0 replies");
  });
  it("renders replies alone in one meta row without a links part or leading separator", () => {
    const row = thread();
    const html = render({ ...row, replies: 6, last: row.root });
    expect(html.match(/data-topic-meta/g)).toHaveLength(1);
    expect(html).toContain("6 replies");
    expect(html).toContain("Last reply");
    expect(html).not.toContain("linked thread");
    expect(html).not.toContain("data-tone");
    expect(html.match(/>·<\/span>/g)).toHaveLength(2);
  });
  it("shows your new replies beside the reply count, and nothing when there are none", () => {
    const row = thread();
    const html = render({ ...row, replies: 6, newReplies: 2, last: row.root });
    expect(html).toContain("6 replies");
    expect(html).toMatch(/data-topic-new-replies="true">2 new replies</);
    expect(render({ ...row, replies: 6, last: row.root })).not.toContain("new repl");
  });

  it("shows task numbers and titles, with links before replies", () => {
    const row = thread();
    const html = render({
      ...row,
      replies: 6,
      last: row.root,
      linked: {
        tasks: [
          { id: "21", title: "Move the timeline", status: "todo" },
          { id: "22", title: " topic ", status: "todo" },
        ],
        threads: [],
        taskCount: 3,
        threadCount: 1,
        privateCount: 0,
      },
    });
    expect(html).toMatch(/>#21<\/span><span[^>]*>Move the timeline<\/span>/);
    expect(html).toContain('aria-label="Task #22:  topic "');
    expect(html).toContain(">#22</span>");
    expect(html).toContain("> topic </span>");
    expect(html).not.toContain("max-w-[240px]");
    expect(html.match(/data-topic-meta/g)).toHaveLength(1);
    expect(html.indexOf("Task #22")).toBeLessThan(html.indexOf("+2"));
    expect(html.indexOf("+2")).toBeLessThan(html.indexOf("6 replies"));
    expect(html).toContain("2 more linked items: 2 more");
    expect(html).not.toContain("linked thread");
    expect(html).toContain("data-topic-links");
    const linksRow = html.match(/<div class="([^"]*)" data-topic-links/);
    expect(linksRow?.[1]).toBe("mt-2 flex min-w-0 items-center gap-1.5");
    const taskChips = [...html.matchAll(/<a\b[^>]*aria-label="Task [^"]*"[^>]*>/g)];
    expect(taskChips).toHaveLength(2);
    for (const [chip] of taskChips) {
      // T3's outline Badge at its control size (D87), able to shrink so the title truncates.
      // The tooltip trigger owns data-slot on the anchor.
      expect(chip).toContain("h-7 rounded-[var(--control-radius)]");
      expect(chip).toContain("border-input bg-background");
      expect(chip).toContain("relative z-10 min-w-0 max-w-60 shrink");
      expect(chip).toContain('data-slot="tooltip-trigger"');
    }
    const moreChip = html.match(/<a\b[^>]*aria-label="2 more linked items: 2 more"[^>]*>/)?.[0];
    expect(moreChip).toContain('href="?thread=7"');
    expect(moreChip).toContain("relative z-10");
    expect(moreChip).toContain("rounded-[var(--control-radius)]");
    expect(moreChip).toContain("border-input bg-background");
    expect(moreChip?.match(/class="([^"]*)"/)?.[1]).not.toContain("text-muted-foreground");
    expect(html).toContain("+2 more");
    expect(html).not.toMatch(/<a\b[^>]*>(?:(?!<\/a>).)*<a\b/s);
    // The reply summary wraps as one unit, so no separator is left dangling at a line end.
    expect(html.match(/data-topic-replies/g)).toHaveLength(1);
    expect(html.match(/>·<\/span>/g)).toHaveLength(2);
  });
  it("uses the same ten-pixel radius on cards and their overlays, with a selected fill", () => {
    const selected = render(thread(), true);
    expect(selected).toContain("rounded-[10px]");
    expect(selected).toContain("after:rounded-[10px]");
    expect(selected).toContain("bg-selection-surface");
    const selectedArticle = selected.match(/<article\b[^>]*>/)?.[0];
    expect(selectedArticle).toContain("border-primary/30");
    expect(selectedArticle).toContain("dark:border-primary/40");
    expect(selectedArticle).toContain("[--row-bg:var(--selection-surface)]");
    expect(selectedArticle).not.toContain("hover:bg-accent");
    const unselected = render(thread(), false);
    expect(unselected).toContain("rounded-[10px]");
    expect(unselected).not.toContain("bg-selection-surface");
    const unselectedArticle = unselected.match(/<article\b[^>]*>/)?.[0];
    expect(unselectedArticle).toContain("[--row-bg:var(--card)]");
    expect(unselectedArticle).toContain("hover:bg-accent ");
    expect(unselectedArticle).toContain("hover:[--row-bg:var(--accent)]");
    // Dark paints T3's 4%-white accent over the opaque card, so the hover lifts and the rings
    // read the same opaque color as the fill.
    expect(unselectedArticle).toContain("dark:hover:bg-(--row-bg)");
    expect(unselectedArticle).toContain(
      "dark:hover:[--row-bg:color-mix(in_srgb,var(--card)_96%,var(--color-white))]",
    );
    expect(unselectedArticle).not.toContain("var(--background)_96%");
    expect(unselectedArticle).not.toContain("hover:bg-accent/40");
    expect(unselectedArticle).not.toContain("in_oklab,var(--accent)");
  });
  it("opens the topic and linked task through separate links, with the Agent badge", () => {
    const row = thread();
    const html = render({
      ...row,
      linked: {
        tasks: [{ id: "8", title: " topic ", status: "todo" }],
        threads: [],
        taskCount: 1,
        threadCount: 0,
        privateCount: 0,
      },
    });
    expect(html).toContain('href="?thread=7"');
    expect(html).toContain('href="?task=8"');
    expect(html).toContain('aria-current="true"');
    expect(html).toContain("Task #8:  topic ");
    expect(html).toContain(">Agent</span>");
    // Each link must close before another opens; browsers repair nested links incorrectly.
    expect(html.match(/<a\b/g)).toHaveLength(3);
    expect(html).not.toMatch(/<a\b[^>]*>(?:(?!<\/a>).)*<a\b/s);
    expect(html).not.toContain("0 replies");
  });
  it("renders thread chips with their full accessible titles and destinations", () => {
    const row = thread();
    const html = render({
      ...row,
      linked: {
        tasks: [],
        threads: [{ id: "12", title: "Related topic", channel: "eng" }],
        taskCount: 0,
        threadCount: 1,
        privateCount: 0,
      },
    });
    expect(html).toContain('href="?thread=12"');
    expect(html).toContain('aria-label="Thread: Related topic"');
    const glyph = html.match(/<svg[^>]*class="[^"]*lucide-messages-square[^"]*"[^>]*>/)?.[0];
    expect(glyph).toContain('aria-hidden="true"');
    // The Badge sizes the icon; the glyph only sets its tone.
    expect(glyph).toContain("text-muted-foreground");
    expect(html).not.toContain("lucide-hash");
    expect(html).not.toContain(">#12</span>");
    expect(html).not.toContain("data-topic-replies");
    expect(html).not.toMatch(/<a\b[^>]*>(?:(?!<\/a>).)*<a\b/s);
  });
  it("renders inert four-line structured previews with a link for dropped list items", () => {
    const row = thread();
    const html = render({
      ...row,
      root: { ...row.root, text: "- First\n- Second\n- Third\n- Fourth" },
    });
    expect(html).toContain('inert=""');
    expect(html).toContain('data-overflowing="false"');
    expect(html).not.toContain("mask-image:");
    expect(html).toContain("<ul");
    expect(html.match(/<li\b/g)).toHaveLength(3);
    expect(html).not.toContain("Fourth");
    expect(html).toContain("line-clamp-4");
    expect(html).not.toContain("max-h-[126px]");
    expect(html).not.toContain("max-h-[67px]");
    expect(html).toMatch(/<a[^>]*href="\?thread=7"[^>]*>Read opening post<\/a>/);
    const readLink = html.match(/<a\b[^>]*>Read opening post<\/a>/)?.[0];
    expect(readLink).toBeDefined();
    expect(readLink?.match(/class="([^"]*)"/)?.[1]).not.toContain("text-[");
    expect(readLink).toContain("relative z-10");
    // Its own line under the preview, at the card's 12px meta size, set by an owned wrapper.
    expect(html).toMatch(
      /<div class="mt-1 self-start text-xs leading-4"><a\b[^>]*>Read opening post<\/a><\/div>/,
    );
    expect(html).toContain("data-[overflowing=true]:mask-b-from-[calc(100%-1.25rem)]");
    expect(html).not.toMatch(/<a\b[^>]*>(?:(?!<\/a>).)*<a\b/s);
  });
  it.each([1, 3])("summarizes a dropped table with %i body rows", (count) => {
    const row = thread();
    const text = "| A | B |\n| - | - |\n" + "| 1 | 2 |\n".repeat(count);
    const html = render({ ...row, root: { ...row.root, text } });
    expect(html).toContain(`Table · ${count} ${count === 1 ? "row" : "rows"}`);
    expect(html).toMatch(
      /<span class="[^"]*border-input[^"]*" data-slot="badge"><svg[^>]*lucide-table/,
    );
    const tableBadge = html.match(/<span class="([^"]*)" data-slot="badge"><svg[^>]*lucide-table/);
    expect(tableBadge?.[1]).not.toContain("text-muted-foreground");
    expect(tableBadge?.[1]).toContain("text-foreground");
    expect(html).toContain(
      `<span class="text-muted-foreground tabular-nums">Table · ${count} ${count === 1 ? "row" : "rows"}</span>`,
    );
    expect(html).not.toContain("<table");
    expect(html).toMatch(/<a[^>]*href="\?thread=7"[^>]*>Read opening post<\/a>/);
    expect(html.indexOf("Read opening post")).toBeLessThan(html.indexOf("Table ·"));
    expect(html).not.toMatch(/<a\b[^>]*>(?:(?!<\/a>).)*<a\b/s);
  });
  it("keeps preview links outside the card's title link and replies monochrome", () => {
    const row = thread();
    const html = render({
      ...row,
      replies: 2,
      root: { ...row.root, text: "A [link](https://example.com) and #12" },
    });
    expect(html).not.toMatch(/<a\b[^>]*>(?:(?!<\/a>).)*<a\b/s);
    expect(html).toContain("group/topic");
    expect(html).toContain("group-hover/topic:underline");
    expect(html).not.toContain("text-info-foreground");
    expect(html).toContain("line-clamp-4");
    expect(html).not.toContain("Read opening post");
  });
  it("leaves pending cards busy and without a thread link", () => {
    const row = thread();
    const html = render({ ...row, root: { ...row.root, id: "pending:k" } });
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("opacity-60");
    expect(html).not.toContain('href="?thread=');
    expect(html).not.toContain("data-topic-card");
    expect(html).not.toContain("data-topic-meta");
    expect(html).not.toContain("lucide-reply");
    const spinner = html.match(/<svg\b[^>]*class="([^"]*lucide-loader-circle[^"]*)"[^>]*>/);
    expect(spinner?.[1]).toContain("size-3");
    expect(spinner?.[1]).toContain("text-muted-foreground");
  });
  it("shows reply summaries only when replies exist and masks deleted previews", () => {
    const row = thread();
    expect(render({ ...row, replies: 6, last: row.root })).toContain("6 replies");
    expect(render({ ...row, replies: 6, last: row.root })).toContain("Last reply");
    const deleted = render({ ...row, root: { ...row.root, deleted: true } });
    expect(deleted).toContain("Deleted thread");
    expect(deleted).not.toContain("Hello");
    expect(deleted).not.toContain("lucide-reply");
    expect(deleted).not.toContain("data-topic-meta");
    expect(deleted).toMatch(/<a\b[^>]*class="[^"]*text-muted-foreground italic[^"]*"/);
  });
});

it("keeps the open icon decorative and reserves its space on hover and focus", () => {
  const html = render(thread());
  expect(html).toContain("lucide-arrow-up-right");
  expect(html).toContain("group-hover/topic:opacity-100");
  expect(html).toContain("group-has-[[data-card-link]:focus-visible]/topic:opacity-100");
  expect(html).toContain("has-[[data-card-link]:focus-visible]:ring-offset-2");
  expect(html).not.toContain("has-[[data-card-link]:focus-visible]:ring-inset");
  expect(html.match(/data-topic-card=/g)).toHaveLength(1);
  expect(html).not.toContain("Read opening post");
});

it("does not offer opening-post navigation on pending or deleted cuts", () => {
  const row = thread();
  for (const root of [
    { ...row.root, id: "pending:k" },
    { ...row.root, deleted: true },
  ]) {
    const html = render({ ...row, root: { ...root, text: "- One\n- Two\n- Three\n- Four" } });
    expect(html).not.toContain("Read opening post");
    if (root.id === "pending:k") expect(html).not.toContain("lucide-arrow-up-right");
  }
});

it("names hidden titles and counts on the independently focusable more link", () => {
  const row = thread();
  const linked: NonNullable<TopicThread["linked"]> = {
    tasks: [
      { id: "21", title: "First", status: "todo" },
      { id: "22", title: "Second", status: "todo" },
      { id: "23", title: "Hidden task", status: "todo" },
    ],
    threads: [{ id: "12", title: "Hidden discussion", channel: "eng" }],
    taskCount: 4,
    threadCount: 1,
    privateCount: 1,
  };
  const html = render({ ...row, linked });
  expect(html).toMatch(
    /<a[^>]*aria-label="4 more linked items: Task #23: Hidden task, Thread: Hidden discussion, 1 more, 1 private"[^>]*href="\?thread=7"/,
  );
  expect(html).toContain("+4 more");
  expect(html).not.toMatch(/<a\b[^>]*>(?:(?!<\/a>).)*<a\b/s);
  const pending = render({ ...row, linked, root: { ...row.root, id: "pending:k" } });
  expect(pending).not.toContain('href="?thread=pending:');
  const pendingMore = pending.match(
    /<span\b[^>]*aria-label="4 more linked items:[^"]*"[^>]*>/,
  )?.[0];
  expect(pendingMore).toBeDefined();
  expect(pendingMore).toContain("border-input bg-background");
  expect(pendingMore?.match(/class="([^"]*)"/)?.[1]).not.toContain("text-muted-foreground");
  expect(pending).toContain('<span class="text-muted-foreground tabular-nums">+4 more</span>');
});

it("uses T3's type scale for card roles without pixel text sizes or leading", () => {
  const row = thread();
  const withMetadata = { ...row, replies: 6, last: row.root };
  for (const candidate of [
    withMetadata,
    { ...withMetadata, root: { ...row.root, id: "pending:k" } },
    { ...withMetadata, root: { ...row.root, deleted: true } },
  ]) {
    const html = render(candidate);
    expect(html).not.toMatch(/text-\[\d+(\.\d+)?px\]/);
    expect(html).not.toMatch(/leading-\[\d+(\.\d+)?px\]/);
  }
  const html = render(withMetadata);
  const title = html.match(/<a\b[^>]*data-card-link="true"[^>]*>/)?.[0];
  expect(title).toContain("text-sm font-semibold");
  expect(html).toMatch(/<span\b[^>]*class="[^"]*font-medium text-xs text-foreground[^"]*"/);
  expect(html).toMatch(
    /<time\b[^>]*class="relative z-10 text-xs text-muted-foreground tabular-nums"/,
  );
  expect(html).toContain("whitespace-nowrap text-xs font-medium text-foreground");
  expect(html).toContain("min-w-0 truncate text-xs text-muted-foreground tabular-nums");
});

describe("topic card files", () => {
  const image = (id: string) => ({
    id,
    name: `${id}.png`,
    type: "image/png",
    size: 1000,
    width: 64,
    height: 48,
    durationMs: null,
    animated: false,
    hasAlpha: false,
    lines: null,
    placeholder: null,
    preview: "ready" as const,
    scan: "off" as const,
  });

  it("shows up to 3 thumbnails above the card's link and counts the images past them", () => {
    const row = thread();
    const html = render({
      ...row,
      root: { ...row.root, attachments: ["a", "b", "c", "d"].map(image) },
    });
    const thumbnails = html.match(/<button\b[^>]*data-topic-thumbnail=""[^>]*>/g) ?? [];
    expect(thumbnails).toHaveLength(3);
    expect(thumbnails[0]).toContain("relative z-10");
    expect(thumbnails[0]).toContain('aria-label="Open image a.png, 1 of 4, shared by codex"');
    expect(html).toContain('src="/api/files/a?preview=1"');
    expect(html).toContain(">+1 image</span>");
    // The count is a button over the card's link: it opens the viewer at the fourth image.
    expect(html).toMatch(
      /<button aria-label="\+1 image: Open image d.png, 4 of 4, shared by codex" type="button" class="[^"]*relative z-10[^"]*" data-slot="badge">/,
    );
  });

  it("shows thumbnails alone when they show every image", () => {
    const row = thread();
    const html = render({
      ...row,
      root: { ...row.root, attachments: ["a", "b"].map(image) },
    });
    expect(html.match(/data-topic-thumbnail=""/g) ?? []).toHaveLength(2);
    expect(html).not.toContain('data-slot="badge"');
  });

  it("shows no files row without files", () => {
    expect(render(thread())).not.toContain("data-topic-files");
  });
});
