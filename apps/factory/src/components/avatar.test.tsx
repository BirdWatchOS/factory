import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { NAMES_LOADING } from "~/features/chat/names-loading";

import {
  actorKind,
  Avatar,
  avatarInitial,
  AvatarNamesContext,
  avatarShape,
  avatarTone,
  AvatarStack,
  photoFailed,
  photoLoaded,
  photoOf,
  PhotosContext,
} from "./avatar";

const actors = ["user:avery", "user:jonas", "user:kenji", "user:maya", "user:sofia"];

describe("Avatar", () => {
  it("hashes actor IDs consistently into eight distinct opaque hue recipes", () => {
    const tones = new Set(Array.from({ length: 128 }, (_, index) => avatarTone(`user:p${index}`)));
    expect(tones.size).toBe(8);
    expect([...tones].map((tone) => tone.match(/bg-(\w+)-100/)?.[1]).sort()).toEqual(
      ["red", "amber", "lime", "emerald", "cyan", "blue", "violet", "pink"].sort(),
    );
    for (const tone of tones) {
      expect(tone).toMatch(/text-\w+-700/);
      expect(tone).toContain("_22%,var(--background)");
      expect(tone).toMatch(/dark:text-\w+-300/);
    }
    expect(avatarTone("user:avery")).toBe(avatarTone("user:avery"));
    expect(avatarTone("user:avery")).not.toBe(avatarTone("user:jonas"));
    // Known FNV-1a buckets keep hue assignment stable, independent of render order, and the
    // seeded people who share facepiles get five different hues.
    expect(actors.map((actor) => avatarTone(actor).match(/bg-(\w+)-100/)?.[1])).toEqual([
      "cyan",
      "red",
      "violet",
      "amber",
      "emerald",
    ]);
  });

  it("renders services with the same bot tile and icon as agents", () => {
    const service = renderToStaticMarkup(<Avatar actor="service:ci" />);
    const agent = renderToStaticMarkup(<Avatar actor="user:jonas+codex" />);
    for (const html of [service, agent]) {
      expect(html).toContain("rounded-[25%]");
      expect(html).toContain("lucide-bot");
      expect(html).toContain("size-[60%]");
      expect(html).not.toMatch(/bg-(red|amber|orange)-100/);
    }
    expect(actorKind("service:ci")).toBe("service");
    expect(actorKind("user:jonas+codex")).toBe("agent");
    expect(avatarShape("service", "md")).toBe(avatarShape("agent", "md"));
    expect(service).not.toContain(">C</span>");
  });

  it("keeps people round and preserves accessible labels", () => {
    const html = renderToStaticMarkup(<Avatar actor="user:avery" label="Avery Chen" />);
    expect(html).toContain("rounded-full");
    expect(html).toContain(">A</span>");
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Avery Chen"');
    expect(html).not.toContain("<svg");
  });

  it("uses 10px semibold initials with line-height 1 in a 20px avatar", () => {
    const html = renderToStaticMarkup(<Avatar actor="user:avery" size="xs" />);
    expect(html).toContain("size-5");
    expect(html).toContain("text-3xs/none");
    expect(html).toContain("font-semibold");
    expect(html).toContain("leading-none");
    expect(html).toContain("[text-box:trim-both_cap_alphabetic]");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('data-slot="avatar"');
  });

  it("keeps line-height 1 when a compact caller overrides the text size", () => {
    const html = renderToStaticMarkup(
      <Avatar actor="user:jonas+codex" size="xs" className="size-3.5 text-3xs [&_svg]:size-2.5" />,
    );
    expect(html).toContain("text-3xs");
    expect(html).toContain("leading-none");
    expect(html).toContain("[&amp;_svg]:size-2.5");
  });
});

describe("Avatar initials", () => {
  const names = new Map([["user:e2e-qa", "QA Tester"]]);

  it("takes a person's initial from their display name, not their handle", () => {
    const html = renderToStaticMarkup(
      <AvatarNamesContext value={names}>
        <Avatar actor="user:e2e-qa" />
      </AvatarNamesContext>,
    );
    expect(html).toContain(">Q</span>");
  });

  it("falls back to the handle without a name, and shows no letter while names load", () => {
    expect(avatarInitial("user:avery", names)).toBe("A");
    expect(avatarInitial("user:e2e-qa", null)).toBe("E");
    expect(avatarInitial("user:e2e-qa", NAMES_LOADING)).toBe("");
  });

  it("takes the name its caller passes first, even while the board's people load", () => {
    expect(avatarInitial("user:e2e-qa", null, "QA Tester")).toBe("Q");
    expect(avatarInitial("user:e2e-qa", NAMES_LOADING, "QA Tester")).toBe("Q");
    expect(avatarInitial("user:e2e-qa", names, " ")).toBe("Q");
  });
});

describe("Avatar photos", () => {
  const photos = { "user:avery": "att_aaaaaaaaaaaaaaaa" };
  const withPhotos = (node: React.ReactNode) =>
    renderToStaticMarkup(<PhotosContext value={photos}>{node}</PhotosContext>);

  it("shows initials without the photos provider", () => {
    const html = renderToStaticMarkup(<Avatar actor="user:avery" />);
    expect(html).toContain(">A</span>");
    expect(html).not.toContain("<img");
  });

  it("draws a person's photo over the initials, with an empty alt", () => {
    const html = withPhotos(<Avatar actor="user:avery" label="Avery Chen" />);
    expect(html).toContain('src="/api/files/att_aaaaaaaaaaaaaaaa?preview=1"');
    expect(html).toContain('alt=""');
    expect(html).toContain("ring-border/40");
    // The initials stay under it, for while it loads and if it fails.
    expect(html).toContain(">A</span>");
    expect(html).toContain('aria-label="Avery Chen"');
    // No fade.
    expect(html).not.toContain("transition");
  });

  it("never shows a photo on an agent or a service, or for someone without one", () => {
    expect(withPhotos(<Avatar actor="user:avery+claude" />)).not.toContain("<img");
    expect(withPhotos(<Avatar actor="user:jonas" />)).not.toContain("<img");
    expect(photoOf(photos, "user:avery", "agent")).toBeNull();
    expect(photoOf(photos, "user:avery", "person")).toBe("att_aaaaaaaaaaaaaaaa");
    expect(photoOf(photos, "toString", "person")).toBeNull();
  });

  it("falls back to the initials when the photo fails, and backs it once it loads", () => {
    const target = { hidden: false, dataset: {} as DOMStringMap } as HTMLImageElement;
    photoFailed({ currentTarget: target });
    expect(target.hidden).toBe(true);
    photoLoaded({ currentTarget: target });
    expect(target.dataset.loaded).toBe("true");
  });

  it("has a 64 px size for Settings", () => {
    expect(renderToStaticMarkup(<Avatar actor="user:avery" size="xl" />)).toContain("size-16");
  });
});

describe("AvatarStack", () => {
  it("keeps earlier people above later people and bots above every person", () => {
    const html = renderToStaticMarkup(
      <AvatarStack actors={["user:avery", "user:jonas+codex", "user:maya"]} />,
    );
    expect([...html.matchAll(/z-index:(\d+)/g)].map((match) => Number(match[1]))).toEqual([
      3, 5, 1,
    ]);
    const people = renderToStaticMarkup(<AvatarStack actors={actors} />);
    expect([...people.matchAll(/z-index:(\d+)/g)].map((match) => Number(match[1]))).toEqual([
      3, 2, 1,
    ]);
  });

  it("clears the trailing bot glyph when two non-person tiles are adjacent", () => {
    const bots = ["user:jonas+codex", "service:ci", "user:maya+claude"];
    const html = renderToStaticMarkup(<AvatarStack actors={bots} />);
    expect(html.match(/margin-inline-end:-2px/g)).toHaveLength(2);
    expect([...html.matchAll(/z-index:(\d+)/g)].map((match) => Number(match[1]))).toEqual([
      6, 5, 4,
    ]);
    expect(renderToStaticMarkup(<AvatarStack actors={bots} size="2xs" />)).toContain(
      "margin-inline-end:0",
    );
    expect(renderToStaticMarkup(<AvatarStack actors={actors} />)).not.toContain(
      "margin-inline-end",
    );
  });

  it("shows three faces then a matching overflow disc with separating rings", () => {
    const html = renderToStaticMarkup(<AvatarStack actors={actors} />);
    expect(html.match(/data-slot="avatar"/g)).toHaveLength(3);
    expect(html).toContain(">+2</span>");
    expect(html).toMatch(/-space-x-1"/);
    expect(html.match(/ring-2/g)).toHaveLength(4);
    expect(html).toContain("ring-(--row-bg,var(--background))");
    expect(html).toContain("bg-secondary");
    expect(html).toContain("tabular-nums");
    expect(html.match(/size-5/g)).toHaveLength(4);
  });

  it("can hide overflow when a caller supplies its own count", () => {
    const html = renderToStaticMarkup(<AvatarStack actors={actors} showOverflow={false} />);
    expect(html.match(/data-slot="avatar"/g)).toHaveLength(3);
    expect(html).not.toContain(">+2</span>");
  });

  it("keeps the overflow disc clear of the last face and widens it for two digits", () => {
    expect(renderToStaticMarkup(<AvatarStack actors={actors} />)).toContain("ms-1 ");
    const many = Array.from({ length: 15 }, (_, index) => `user:p${index}`);
    const html = renderToStaticMarkup(<AvatarStack actors={many} />);
    expect(html).toContain(">+12</span>");
    expect(html).toContain("w-auto px-1");
    expect(renderToStaticMarkup(<AvatarStack actors={actors} />)).not.toContain("w-auto");
  });

  it("respects a custom face limit and omits overflow when all actors fit", () => {
    expect(renderToStaticMarkup(<AvatarStack actors={actors} max={2} />)).toContain(">+3</span>");
    expect(renderToStaticMarkup(<AvatarStack actors={actors.slice(0, 2)} />)).not.toContain(">+");
  });
});
