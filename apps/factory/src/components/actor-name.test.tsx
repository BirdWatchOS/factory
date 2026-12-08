import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  ActorName,
  AgentTag,
  IdentityBadge,
  IDENTITY_BADGE_CLASS,
  authorDisplay,
  shortName,
} from "./actor-name";

vi.mock("~/features/chat/queries", () => ({
  useActorNames: () =>
    new Map([
      ["user:avery", "Avery Chen"],
      ["user:jonas", "Jonas Weber"],
      ["user:jonas+codex", "codex via jonas"],
    ]),
}));

describe("ActorName", () => {
  it("resolves people to their display names for callers without a name prop", () => {
    const html = renderToStaticMarkup(<ActorName actor="user:avery" />);
    expect(html).toContain("Avery Chen");
    expect(html).not.toContain("user:avery");
  });

  it("resolves an agent's principal instead of using an aggregated handle", () => {
    const html = renderToStaticMarkup(
      <ActorName actor="user:jonas+codex" name="codex via jonas" />,
    );
    expect(html).toContain(">codex</span><span");
    expect(html).toContain(">Agent</span>");
    expect(html).toContain(" via Jonas Weber</span>");
    expect(html).not.toContain("user:jonas+codex");
  });

  it("preserves explicit person names and the compact agent presentation", () => {
    expect(renderToStaticMarkup(<ActorName actor="user:avery" name="Avery C." />)).toContain(
      "Avery C.",
    );
    const compact = renderToStaticMarkup(
      <ActorName actor="user:jonas+codex" compact showVia={false} className="text-xs" />,
    );
    expect(compact).toContain(">codex</span>");
    expect(compact).not.toContain(">Agent</span>");
    expect(compact).not.toContain("> via ");
    expect(compact).toContain('data-base-ui-tooltip-trigger=""');
    expect(compact).toContain('class="sr-only"> (agent)</span>');
    expect(compact).toContain("text-xs");
  });

  it("lets callers set the name's weight and color while only the via suffix shrinks", () => {
    const html = renderToStaticMarkup(
      <ActorName actor="user:jonas+codex" className="font-normal text-muted-foreground" />,
    );
    expect(html).not.toContain("text-foreground");
    expect(html).toContain("inline-flex min-w-0 max-w-full items-baseline gap-1 whitespace-nowrap");
    expect(html).toContain("font-normal text-muted-foreground");
    expect(html).toContain('class="shrink-0">codex</span>');
    expect(html).toContain(
      'class="min-w-0 truncate text-xs leading-4 font-normal text-muted-foreground"> via Jonas Weber</span>',
    );
    expect(html).toMatch(/class="[^"]*shrink-0[^"]*"[^>]*>Agent<\/span>/);
  });

  it("lets the via suffix inherit the surrounding size inside a sentence", () => {
    const html = renderToStaticMarkup(<ActorName actor="user:jonas+codex" viaSize="inherit" />);
    expect(html).toContain(
      'class="min-w-0 truncate font-normal text-muted-foreground"> via Jonas Weber</span>',
    );
    expect(html).not.toContain("text-xs leading-4");
  });

  it("shows agents at 600 in the foreground by default and truncates a lone name", () => {
    const agent = renderToStaticMarkup(<ActorName actor="user:jonas+codex" />);
    expect(agent).toContain("font-semibold");
    expect(agent).toContain("text-foreground");
    const person = renderToStaticMarkup(<ActorName actor="user:avery" className="font-normal" />);
    expect(person).not.toContain("font-semibold");
    const compact = renderToStaticMarkup(
      <ActorName actor="user:jonas+codex" compact showVia={false} className="font-medium" />,
    );
    expect(compact).toContain("font-medium");
    expect(compact).toContain('class="min-w-0 truncate">codex</span>');
  });

  it("keeps the Agent tag when only the principal is hidden", () => {
    const html = renderToStaticMarkup(<ActorName actor="user:jonas+codex" showVia={false} />);
    expect(html).toContain(">Agent</span>");
    expect(html).not.toContain("> via ");
  });

  it("supports medium actor names and preserves a className weight override", () => {
    const medium = renderToStaticMarkup(<ActorName actor="user:avery" weight="medium" />);
    expect(medium).toContain("font-medium");
    expect(medium).not.toContain("font-semibold");
    const override = renderToStaticMarkup(
      <ActorName actor="user:avery" weight="medium" className="font-semibold" />,
    );
    expect(override).toContain("font-semibold");
    expect(override).not.toContain("font-medium");
  });

  it("renders the stock small secondary identity badge centered on the name line", () => {
    const html = renderToStaticMarkup(<AgentTag />);
    for (const token of [
      "sm:h-4",
      "text-xs",
      "font-medium",
      "rounded-[.25rem]",
      "bg-secondary",
      "text-secondary-foreground",
      "self-center",
      "leading-none",
    ]) {
      expect(html).toContain(token);
    }
    expect(html).toContain('data-slot="agent-tag"');
    expect(html).toContain("border-transparent");
    expect(renderToStaticMarkup(<IdentityBadge>You</IdentityBadge>)).toContain(
      IDENTITY_BADGE_CLASS,
    );
  });

  it("stacks panel agents with the principal and timestamp together below the name", () => {
    const html = renderToStaticMarkup(
      <ActorName
        actor="user:jonas+codex"
        layout="stacked"
        meta={<time className="tabular-nums">4:39 PM</time>}
      />,
    );
    expect(html).toContain("flex min-w-0 flex-col");
    expect(html).toMatch(/codex<\/span>.*Agent<\/span><\/span><span/s);
    expect(html).toContain('truncate">via Jonas Weber</span>');
    expect(html).toContain('aria-hidden="true">·</span><time class="tabular-nums">4:39 PM</time>');
    const person = renderToStaticMarkup(<ActorName actor="user:avery" layout="stacked" />);
    expect(person).not.toContain("flex-col");
  });

  it("falls back to readable names while the directory is unavailable", () => {
    expect(authorDisplay("user:jonas+codex", new Map())).toEqual({ name: "codex", via: "jonas" });
    expect(authorDisplay("service:deploy", new Map())).toEqual({ name: "deploy", via: null });
  });

  it("shortens a display name to its first word", () => {
    expect(shortName("Jonas Weber")).toBe("Jonas");
    expect(shortName("  Sofia   Alvarez ")).toBe("Sofia");
    expect(shortName("jonas")).toBe("jonas");
    expect(shortName("")).toBe("");
  });
});
