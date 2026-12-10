import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { Id } from "~/lib/api";

import { CloudAccountsTable } from "./cloud-accounts-table";
import type { CloudAccountRow } from "./queries";

function account(over: Partial<CloudAccountRow> = {}): CloudAccountRow {
  return {
    id: "account-1" as Id<"cloudAccounts">,
    provider: "gcp",
    name: "Main Google Cloud",
    projectId: "example-project",
    zone: "us-central1-a",
    clientEmail: "factory-admin@example-project.iam.gserviceaccount.com",
    vmServiceAccount: null,
    createdBy: "user:toan",
    createdAt: 1,
    servers: 0,
    ...over,
  };
}

describe("the Cloud accounts table", () => {
  const first = account();
  const second = account({ id: "account-2" as Id<"cloudAccounts">, name: "Second" });

  function table(newServersId: CloudAccountRow["id"] | null) {
    return renderToStaticMarkup(
      <CloudAccountsTable
        accounts={[first, second]}
        newServersId={newServersId}
        onRemove={vi.fn()}
      />,
    );
  }

  it("marks the account new servers go in, once", () => {
    const html = table(first.id);
    expect(html.match(/New servers go here/g)).toHaveLength(1);
    expect(table(null)).not.toContain("New servers go here");
  });

  it("puts the mark on its own line under the name, so it does not widen the column", () => {
    const html = table(first.id);
    // The name is a line of its own that can shorten: nothing sits beside it.
    expect(html).toMatch(
      /<span class="block truncate font-medium text-foreground text-sm">Main Google Cloud<\/span><span class="block truncate text-muted-foreground">Google Cloud<\/span><span[^>]*>New servers go here<\/span>/,
    );
  });

  it("lets the service account column give way, so Remove stays in view", () => {
    const html = table(first.id);
    // The column takes the room the others leave (w-full) and has no width of its own
    // (max-w-0), so its text is cut short before the table grows wider than the page.
    const cell = html.match(/<td[^>]*>(?=<span[^>]*title="factory-admin@)/)?.[0] ?? "";
    expect(cell).toContain("w-full");
    expect(cell).toContain("max-w-0");
    expect(html).toContain('title="factory-admin@example-project.iam.gserviceaccount.com"');
  });

  it("gives Remove its full width on a phone, where a row is a card", () => {
    // The column is 1 px wide in the wide table, where the button widens it. A card's cell does
    // not grow with the button, so the same width there would cut the button off.
    const cell =
      table(first.id).match(
        /<td[^>]*>(?=(?:(?!<\/td>).)*aria-label="Remove Main Google Cloud")/,
      )?.[0] ?? "";
    expect(cell).toContain("w-px");
    expect(cell).toContain("@max-[30rem]/settings-table:w-auto");
  });

  it("keeps Remove for every account", () => {
    const html = table(first.id);
    expect(html).toContain('aria-label="Remove Main Google Cloud"');
    expect(html).toContain('aria-label="Remove Second"');
  });
});
