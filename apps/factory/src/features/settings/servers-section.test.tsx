import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "~/lib/api";

const h = vi.hoisted(() => ({
  role: "member" as "member" | "owner",
  servers: [] as unknown[],
  accounts: [] as unknown[],
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ getQueryData: () => undefined }),
  useSuspenseQuery: (options: { queryKey: readonly unknown[] }) => ({
    data: options.queryKey[0] === "servers" ? h.servers : h.accounts,
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
}));
vi.mock("~/components/confirm-dialog", () => ({ ConfirmDialog: () => null }));
vi.mock("~/data/queries", () => ({ useMe: () => ({ role: h.role }) }));
vi.mock("./mutations", () => {
  const idle = () => ({ isPending: false, mutate: vi.fn(), variables: undefined });
  return {
    useCreateServer: idle,
    useRefreshServer: idle,
    useRemoveServer: idle,
    useStartServer: idle,
    useStopServer: idle,
  };
});
vi.mock("./queries", () => ({
  settingsQ: {
    codeServers: () => ({ queryKey: ["servers"] }),
    cloudAccounts: () => ({ queryKey: ["accounts"] }),
  },
}));
// The card is tested on its own (server-card.test.tsx).
vi.mock("./server-card", () => ({
  ServerCard: ({ server }: { server: { name: string } }) => <li data-card="">{server.name}</li>,
}));

import type { CodeServerRow } from "./queries";
import { ServersSection } from "./servers-section";

function server(name: string, mine: boolean): CodeServerRow {
  return {
    id: name as Id<"codeServers">,
    name,
    owner: mine ? "user:toan" : "user:avery",
    mine,
    status: "ready",
    message: null,
    url: "https://34.1.2.3",
    machineType: "e2-standard-2",
    diskGb: 100,
    zone: "us-central1-a",
    cloudAccount: "Main",
    createdAt: 1,
    readyAt: 2,
  };
}

function section() {
  return renderToStaticMarkup(<ServersSection board="main" />);
}

beforeEach(() => {
  h.role = "member";
  h.servers = [];
  h.accounts = [{ id: "account-1" }];
});

describe("the Servers section", () => {
  it("has Add server in its header, and leaves Open Code to the cards", () => {
    const html = section();
    expect(html).toMatch(/<h2[^>]*>Servers<\/h2>/);
    expect(html).toContain("Add server</button>");
    expect(html).not.toContain("Open Code");
  });

  it("shows your own servers as cards, one under the other", () => {
    h.servers = [server("toan-1", true), server("toan-2", true)];
    const html = section();
    expect(html).toMatch(
      /<ul[^>]*><li data-card="">toan-1<\/li><li data-card="">toan-2<\/li><\/ul>/,
    );
    expect(html).not.toContain("No servers yet");
    expect(html).not.toContain("Other people");
    expect(html).not.toContain("<table");
  });

  it("shows owners other people's servers in a table under their own", () => {
    h.role = "owner";
    h.servers = [server("avery-1", false), server("toan-1", true)];
    const html = section();
    expect(html).toContain('<li data-card="">toan-1</li>');
    expect(html).not.toContain('<li data-card="">avery-1</li>');
    expect(html).toMatch(/<h2[^>]*>Other people&#x27;s servers<\/h2>.*<table.*avery-1/);
    expect(html.indexOf("toan-1")).toBeLessThan(html.indexOf("Other people"));
  });

  it("keeps the empty state for a person with no server", () => {
    const html = section();
    expect(html).toContain("No servers yet");
    expect(html).toContain("Add one to run coding agents in Code.");
    expect(html).not.toContain("data-card");
  });

  it("shows an owner without a server the empty state above the other people's servers", () => {
    h.role = "owner";
    h.servers = [server("avery-1", false)];
    const html = section();
    expect(html).toContain("No servers yet");
    expect(html).toMatch(/Other people&#x27;s servers<\/h2>.*avery-1/);
    expect(html.indexOf("No servers yet")).toBeLessThan(html.indexOf("Other people"));
  });

  it("says why no server can be added before a cloud account exists", () => {
    h.accounts = [];
    const html = section();
    expect(html).toContain(
      "Factory is not set up for servers yet: an owner adds a cloud account first.",
    );
    expect(html.match(/<button[^>]*disabled=""[^>]*>.*?Add server<\/button>/g)).toHaveLength(2);
  });
});
