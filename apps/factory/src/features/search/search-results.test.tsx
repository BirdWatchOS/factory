import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("~/components/time", () => ({
  RelativeTime: () => <time>10m</time>,
}));

import type { SearchResult } from "./queries";
import { SearchResultRow } from "./search-results";

const result: SearchResult = {
  kind: "thread",
  id: "12",
  root: "12",
  channel: "eng",
  rootTitle: "Release notes",
  excerpt: "Release notes",
  author: { actor: "user:avery", principal: "user:avery", profile: null },
  createdAt: 0,
};

describe("SearchResultRow", () => {
  it("highlights the root title once for a title-only hit", () => {
    const html = renderToStaticMarkup(<SearchResultRow result={result} query="release" />);
    expect(html).toContain('text-foreground">Release</mark>');
    expect(html.match(/Release/g)).toHaveLength(1);
    expect(html).toContain('title="Thread · #eng"');
    expect(html).toContain(
      "w-28 shrink-0 truncate text-right text-xs text-muted-foreground tabular-nums",
    );
    expect(html).toContain("lucide-messages-square");
  });
  it("shows a reply's excerpt beside its root's title and preserves literal code", () => {
    const html = renderToStaticMarkup(
      <SearchResultRow
        result={{ ...result, id: "14", excerpt: "Use <Widget> to release" }}
        query="release"
      />,
    );
    expect(html).toContain("notes");
    expect(html).toContain("Use &lt;Widget&gt; to");
    expect(html.match(/<mark/g)).toHaveLength(2);
  });
  it("shows a body match under a different root title", () => {
    const html = renderToStaticMarkup(
      <SearchResultRow result={{ ...result, excerpt: "Deploy the release" }} query="deploy" />,
    );
    expect(html).toContain("Release notes");
    expect(html).toContain('text-foreground">Deploy</mark>');
  });
  it("names standalone tasks without a null channel", () => {
    const html = renderToStaticMarkup(
      <SearchResultRow
        result={{ ...result, kind: "task", channel: null, root: "36", id: "36" }}
        query="release"
      />,
    );
    expect(html).toContain('title="Task #36"');
    expect(html).toContain("lucide-list-todo");
    expect(html).not.toContain("#null");
  });
});
