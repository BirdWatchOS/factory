// New message: as soon as To: names people, direct.find looks up their conversation, and its
// history shows under the picker; with none, the first-message composer shows instead. Files on
// the first message start the conversation and go to its own message box, on its own board.
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Picked } from "~/features/files/intake";

import type { DirectConversation } from "./direct-model";
import { NewMessagePage } from "./new-message-page";

const { state } = vi.hoisted(() => ({
  state: {
    to: "maya" as string | undefined,
    found: undefined as DirectConversation | null | undefined,
    namesPending: false,
    asked: [] as Array<readonly string[] | null>,
    onFiles: null as ((picked: Picked, options: { pasted: boolean }) => void) | null,
    started: [] as unknown[],
    attached: [] as unknown[][],
    carried: [] as string[],
    navigated: [] as unknown[],
  },
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey: readonly unknown[] }) =>
    options.queryKey[0] === "find"
      ? { data: state.found, isError: false }
      : state.namesPending
        ? { data: undefined, isPending: true, isError: false }
        : { data: [], isPending: false, isError: false },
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
  FirstMessage: ({
    placeholder,
    onFiles,
  }: {
    placeholder: string;
    onFiles?: (picked: Picked, options: { pasted: boolean }) => void;
  }) => {
    state.onFiles = onFiles ?? null;
    return <div data-first-message="">{placeholder}</div>;
  },
  carryFirstMessage: (target: string) => state.carried.push(target),
}));
vi.mock("./mutations", () => ({
  useStartDirect: () => ({
    isPending: false,
    mutateAsync: async (args: unknown) => {
      state.started.push(args);
      return { key: "dm-newnewnewn", root: "1" };
    },
  }),
}));
vi.mock("~/features/files/files-settings", () => ({ useFilesEnabled: () => true }));
vi.mock("~/features/files/drop-target", () => ({
  useFileDrop: () => ({ dropProps: {}, overlay: null }),
}));
vi.mock("~/features/files/upload-store", () => ({
  uploads: { attach: (...args: unknown[]) => state.attached.push(args) },
}));
vi.mock("~/features/channels/member-picker", () => ({ MemberPicker: () => null }));
vi.mock("~/features/channels/channel-model", () => ({ memberOptions: () => [] }));
vi.mock("~/components/page", () => ({
  Page: ({ children }: { children?: ReactNode }) => <main>{children}</main>,
}));
vi.mock("~/lib/router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
  useNavigate: () => (to: unknown) => state.navigated.push(to),
  useBoardParams: () => ({ board: "main" }),
  useSearch: (validate: (search: Record<string, unknown>) => unknown) =>
    validate(state.to === undefined ? {} : { to: state.to }),
}));

const maya = { principal: "user:maya", handle: "maya", name: "Maya", disabled: false };
const toan = { principal: "user:toan", handle: "toan", name: "Toan", disabled: false };

beforeEach(() => {
  state.to = "maya";
  state.found = undefined;
  state.namesPending = false;
  state.asked = [];
  state.onFiles = null;
  state.started = [];
  state.attached = [];
  state.carried = [];
  state.navigated = [];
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

  it("names the recipient in the first message's box", () => {
    state.found = null;
    expect(renderToStaticMarkup(<NewMessagePage />)).toContain("Message maya");
    state.to = "toan";
    expect(renderToStaticMarkup(<NewMessagePage />)).toContain("Jot something down");
  });

  it("waits for people's names before the first message's box takes its words", () => {
    state.found = null;
    state.namesPending = true;
    const html = renderToStaticMarkup(<NewMessagePage />);
    expect(html).not.toContain("data-first-message");
    expect(html).not.toContain("Message maya");
  });

  it("starts the conversation for files, and gives them to its own message box", async () => {
    state.found = null;
    renderToStaticMarkup(<NewMessagePage />);
    const file = new File(["hi"], "notes.txt", { type: "text/plain" });
    const picked: Picked = { files: [file], folders: [] };
    state.onFiles?.(picked, { pasted: false });
    await vi.waitFor(() => expect(state.navigated).toHaveLength(1));
    expect(state.started).toEqual([{ people: ["maya"] }]);
    // The files upload to the new conversation's own board, never the board you are on.
    expect(state.attached).toEqual([
      ["dm-newnewnewn/t/1", "dm-newnewnewn", picked, { pasted: false }],
    ]);
    expect(state.carried).toEqual(["dm-newnewnewn/t/1"]);
    expect(state.navigated[0]).toMatchObject({
      params: { board: "main", key: "dm-newnewnewn" },
      replace: true,
    });
  });

  it("looks nothing up until someone is picked", () => {
    state.to = undefined;
    const html = renderToStaticMarkup(<NewMessagePage />);
    expect(state.asked).toEqual([null]);
    expect(html).toContain("Pick the people to message.");
  });
});
