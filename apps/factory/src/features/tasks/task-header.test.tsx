import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CircleIcon } from "lucide-react";

import { ThreadHeader } from "~/features/chat/thread/thread-header";
import type { MessageView } from "~/lib/board";
import { useTaskActions, type TaskActions } from "./task-actions";

vi.mock("~/data/queries", () => ({
  useMe: () => ({ actor: "user:avery", principal: "user:avery" }),
}));
vi.mock("~/features/chat/mutations", () => ({
  useEditMutation: () => ({}),
  useRemoveMutation: () => ({}),
}));
vi.mock("~/components/confirm-dialog", () => ({ ConfirmDialog: () => null }));
vi.mock("~/components/copy-button", () => ({ CopyButton: () => <button>Copy link</button> }));
vi.mock("~/components/message-text", () => ({ appOrigin: () => "http://localhost:3000" }));
vi.mock("./task-actions", () => ({ useTaskActions: vi.fn() }));

const taskRoot = {
  id: "21",
  board: "main",
  channel: null,
  deleted: false,
  author: { actor: "user:jonas", principal: "user:jonas" },
  task: { status: "in_progress" },
} as MessageView;
const rights = { post: true, label: true, manage: true };

function header() {
  return renderToStaticMarkup(
    <ThreadHeader
      board="main"
      channel={null}
      root="21"
      title="Move the timeline"
      message={taskRoot}
      task={{ root: taskRoot, rights }}
      headingId="task-heading"
      onClose={() => {}}
    />,
  );
}

function actions(): TaskActions {
  return {
    primary: null,
    secondary: null,
    more: [],
    destructive: [],
    all: [],
    pending: false,
    dialog: <div data-task-dialog="">Dialog owner</div>,
  } as unknown as TaskActions;
}

beforeEach(() => vi.mocked(useTaskActions).mockReset());

describe("task header state control", () => {
  it("shows the state and number together with one actions instance and one dialog", () => {
    vi.mocked(useTaskActions).mockReturnValue(actions());
    const html = header();
    expect(html).toContain("In Progress");
    expect(html).toContain("<span>#21</span>");
    expect(html).toContain(
      "flex min-w-0 items-center gap-1.5 text-xs leading-4 text-muted-foreground tabular-nums",
    );
    expect(html).not.toContain("Updated");
    expect(html).toContain("flex shrink-0 items-center gap-1 font-medium text-foreground");
    expect(html.match(/data-task-dialog/g)).toHaveLength(1);
    expect(useTaskActions).toHaveBeenCalledExactlyOnceWith(taskRoot, rights);
  });
  it("uses the stock xs outline state trigger and disables it while pending", () => {
    const value = actions();
    const cancel = {
      id: "cancel",
      label: "Cancel task",
      hint: "Cancel",
      icon: CircleIcon,
      run: vi.fn(),
      destructive: true,
      asks: true,
    } as const;
    value.destructive = [cancel];
    value.all = [cancel];
    value.pending = true;
    vi.mocked(useTaskActions).mockReturnValue(value);
    const html = header();
    const button = /<button[^>]*aria-label="State: In Progress. Change it"[^>]*>/.exec(html)![0];
    expect(button).toContain("disabled");
    expect(button).toContain("sm:h-6");
    expect(button).toContain("border-input");
    expect(button).not.toContain("-ml-2");
    expect(html).toContain("lucide-chevron-down size-3");
    expect(html.match(/data-task-dialog/g)).toHaveLength(1);
    expect(useTaskActions).toHaveBeenCalledOnce();
  });
});
