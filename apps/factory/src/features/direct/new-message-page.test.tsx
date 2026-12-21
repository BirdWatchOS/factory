// New message: as soon as To: names people, direct.find looks up their conversation, and its
// history shows under the picker; with none, the first-message composer shows instead.
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DirectConversation } from "./direct-model";
import { NewMessagePage } from "./new-message-page";

const { state } = vi.hoisted(() => ({
  state: {
    to: "maya" as string | undefined,
    found: undefined as DirectConversation | null | undefined,
    asked: [] as Array<readonly string[] | null>,
  },
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey: readonly unknown[] }) =>
    options.queryKey[0] === "find"
      ? { data: state.found, isError: false }
      : { data: [], isError: false },
}));
vi.mock("./queries", () => ({
  directQueries: {
    find: (people: readonly string[] | null) => {
      state.asked.push(people);
      return { queryKey: ["find", people] };
    },
  },
}));
vi.mock("~/data/queries", () => ({
  q: { mentionables: () => ({ queryKey: ["mentionables"] }) },
  useMe: () => ({ actor: "user:toan", principal: "user:toan", handle: "toan", name: "Toan" }),
}));
vi.mock("./conversation-page", () => ({
  Conversation: ({ conversation }: { conversation: DirectConversation }) => (
    <div data-history={conversation.key}>history of {conversation.key}</div>
  ),
}));
vi.mock("./first-message", () => ({
  FirstMessage: ({ placeholder }: { placeholder: string }) => (
    <div data-first-message="">{placeholder}</div>
  ),
  carryFirstMessage: () => {},
}));
vi.mock("./mutations", () => ({ useStartDirect: () => ({ mutateAsync: async () => ({}) }) }));
vi.mock("~/features/channels/member-picker", () => ({ MemberPicker: () => null }));
vi.mock("~/features/channels/channel-model", () => ({ memberOptions: () => [] }));
vi.mock("~/components/page", () => ({
  Page: ({ children }: { children?: ReactNode }) => <main>{children}</main>,
}));
vi.mock("~/lib/router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
  useNavigate: () => () => {},
  useParams: () => ({ board: "main" }),
  useSearch: (validate: (search: Record<string, unknown>) => unknown) =>
    validate(state.to === undefined ? {} : { to: state.to }),
}));

const maya = { principal: "user:maya", handle: "maya", name: "Maya", disabled: false };
const toan = { principal: "user:toan", handle: "toan", name: "Toan", disabled: false };

beforeEach(() => {
  state.to = "maya";
  state.found = undefined;
  state.asked = [];
});

describe("New message", () => {
  it("shows the history of the conversation these people already have", () => {
    state.found = {
      key: "dm-abcdefghij",
      members: [toan, maya],
      root: "1",
      lastMessageAt: 10,
      excerpt: "hi",
      lastMessage: "2",
      unread: 0,
      muted: false,
      closed: false,
    };
    const html = renderToStaticMarkup(<NewMessagePage />);
    expect(state.asked).toContainEqual(["maya"]);
    expect(html).toContain('data-history="dm-abcdefghij"');
    expect(html).not.toContain("data-first-message");
  });

  it("offers the first message when they have none yet", () => {
    state.found = null;
    const html = renderToStaticMarkup(<NewMessagePage />);
    expect(html).toContain("data-first-message");
    expect(html).toContain("This is the start of a new conversation.");
    expect(html).not.toContain("data-history");
  });

  it("looks nothing up until someone is picked", () => {
    state.to = undefined;
    const html = renderToStaticMarkup(<NewMessagePage />);
    expect(state.asked).toEqual([null]);
    expect(html).toContain("Pick the people to message.");
  });
});
