import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ChannelIcon } from "./channel-icon";

describe("channel privacy icons", () => {
  it("uses a hash for public members channels", () => {
    const html = renderToStaticMarkup(<ChannelIcon kind="members" visibility="public" />);
    expect(html).toContain("lucide-hash");
    expect(html).not.toContain("private");
    expect(html).not.toContain("lucide-lock");
  });

  it("labels private channels", () => {
    const html = renderToStaticMarkup(<ChannelIcon kind="members" visibility="private" />);
    expect(html).toContain("lucide-lock");
    expect(html).toContain('class="sr-only">private</span>');
  });

  it("labels inherited privacy even when the channel itself is public", () => {
    const html = renderToStaticMarkup(
      <ChannelIcon kind="everyone" visibility="public" openTo="incidents" />,
    );
    expect(html).toContain("lucide-lock");
    expect(html).toContain('class="sr-only">private to #incidents</span>');
  });
});
