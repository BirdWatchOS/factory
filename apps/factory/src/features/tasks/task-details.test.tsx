import { CircleIcon } from "lucide-react";
import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageView, TaskView } from "~/lib/board";

import type { TaskAction, TaskActions } from "./task-actions";
import { ClaimButton, TaskActionBar } from "./task-action-buttons";
import { TaskDetails } from "./task-details";

const { actions, me, thread, preference, buttons } = vi.hoisted(() => ({
  me: { actor: "user:avery", principal: "user:avery" },
  thread: {
    needs: [] as { id: string; title: string; state: "ready" }[],
    dependents: [] as { id: string; title: string; state: "waiting" }[],
  },
  preference: { open: false, toggle: vi.fn() },
  buttons: new Map<string, () => void>(),
  actions: {
    primary: null as TaskAction | null,
    secondary: null as TaskAction | null,
    more: [] as TaskAction[],
    destructive: [] as TaskAction[],
    all: [] as TaskAction[],
    task: null as TaskView | null,
    mine: false,
    canAnswer: false,
    dialog: null as ReactNode,
    canAssign: false,
    canChangeNeeds: false,
    claimedElsewhere: false,
    pending: false,
    assign: vi.fn(),
  },
}));
vi.mock("~/features/chat/message/hold-scroll-position", () => ({
  useHoldScrollPosition: () => () => {},
}));
vi.mock("./task-details-store", () => ({
  useTaskDetailsStore: Object.assign(
    (selector: (state: typeof preference) => unknown) => selector(preference),
    { persist: { rehydrate: vi.fn() } },
  ),
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/button", async (original) => ({
  ...(await original<
    typeof import("@birdwatch/factory-ui/src/vendor/t3code/components/ui/button")
  >()),
  Button: ({
    children,
    onClick,
    variant: _variant,
    size: _size,
    ...props
  }: import("react").ComponentProps<"button"> & { variant?: string; size?: string }) => {
    if (props["aria-controls"] && onClick)
      buttons.set("Details", () => onClick({} as import("react").MouseEvent<HTMLButtonElement>));
    return (
      <button {...props} data-variant={_variant} data-size={_size} onClick={onClick}>
        {children}
      </button>
    );
  },
}));
vi.mock("./task-actions", () => ({ useTaskActions: () => actions }));
vi.mock("./task-action-buttons", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./task-action-buttons")>()),
  TaskStateMenu: ({ state }: { state: string }) => <span>{state}</span>,
}));
vi.mock("./mutations", () => ({ useSetLabels: () => ({ mutate: () => {} }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (query: { kind?: string }) => ({ data: query.kind === "thread" ? thread : undefined }),
}));
vi.mock("~/data/queries", () => ({
  useMe: () => me,
  q: { thread: () => ({ kind: "thread" }), mentionables: () => ({}) },
}));
vi.mock("~/features/chat/queries", () => ({
  useActorNames: () =>
    new Map([
      ["user:jonas", "Jonas Weber"],
      ["user:avery", "Avery Chen"],
    ]),
}));
vi.mock("~/features/chat/mutations", () => ({
  useEditMutation: () => ({ mutate: vi.fn() }),
}));
vi.mock("~/components/message-text", () => ({
  MessageText: ({ text }: { text: string }) => <span>{text}</span>,
  ThreadLink: () => null,
}));
vi.mock("~/components/pickers/actor-combobox", () => ({
  ActorCombobox: ({
    label,
    value,
    displayActor,
    showChevron,
    onChange,
  }: {
    label: string;
    value: string | null;
    displayActor?: string | null;
    showChevron?: boolean;
    onChange: (actor: string | null) => void;
  }) => {
    buttons.set("Assignee", () => onChange(null));
    return (
      <button
        aria-label={label}
        data-assignment={value}
        data-display-actor={displayActor}
        data-chevron={showChevron}
      >
        {displayActor?.endsWith("+codex") ? "codex" : (displayActor ?? "Anyone allowed")}
      </button>
    );
  },
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowSecond", () => ({
  useNowSecond: () => Date.UTC(2026, 11, 8, 13),
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  SharedTooltipTrigger: ({
    render,
    children,
  }: {
    render: ReactElement<{ children?: ReactNode }>;
    children?: ReactNode;
  }) => cloneElement(render, {}, children ?? render.props.children),
}));

const baseTask: TaskView = {
  state: "claimed",
  owner: "user:jonas",
  createdBy: "user:jonas",
  for: null,
  needs: [],
  epoch: 1,
  claim: { actor: "user:jonas+codex", until: Date.UTC(2026, 11, 8, 13, 49), epoch: 1 },
  hold: null,
  result: null,
  reason: null,
  updatedAt: Date.UTC(2026, 11, 8, 13),
};
function root(task: TaskView, text = "Title\n\nBody"): MessageView {
  return {
    id: "17",
    board: "main",
    channel: null,
    text,
    task,
    author: { actor: "user:jonas", principal: "user:jonas", profile: null },
    createdAt: Date.UTC(2026, 11, 8, 13),
    labels: {},
    reactions: {},
    mentions: [],
    deleted: false,
    revision: 1,
    version: 1,
    editedAt: null,
    re: null,
    replyTo: null,
  } as MessageView;
}
function panel(task = baseTask, text?: string, title?: string, deleted = false, embedded = false) {
  actions.task = task;
  return renderToStaticMarkup(
    <TaskDetails
      board="main"
      embedded={embedded}
      root={{ ...root(task, text), ...(title === undefined ? {} : { title }), deleted }}
      task={task}
      rights={{ label: false, post: false, manage: false }}
    />,
  );
}

beforeEach(() => {
  me.actor = "user:avery";
  me.principal = "user:avery";
  preference.open = false;
  preference.toggle.mockImplementation(() => {
    preference.open = !preference.open;
  });
  buttons.clear();
  actions.assign.mockClear();
  thread.needs = [];
  thread.dependents = [];
  actions.primary = null;
  actions.secondary = null;
  actions.more = [];
  actions.destructive = [];
  actions.all = [];
  actions.canAnswer = false;
  actions.dialog = null;
  actions.mine = false;
  actions.canAssign = false;
  actions.claimedElsewhere = false;
});

describe("task ownership", () => {
  it("shows the task owner's name in the Owner row", () => {
    expect(panel()).toMatch(/Owner<\/dt><dd[^>]*>.*?Jonas Weber/);
  });

  it("shows the claim holder once with its principal, expiry and other-tab note", () => {
    actions.claimedElsewhere = true;
    const html = panel({ ...baseTask, for: baseTask.claim!.actor });
    expect(html).toContain("via Jonas Weber");
    expect(html.match(/>codex</g)).toHaveLength(1);
    expect(html).toContain("Claim expires in 49m");
    expect(html).toContain("in another tab");
    expect(html).not.toContain("Held by");
  });

  it("preserves a different assignment beside the claim holder", () => {
    const html = panel({ ...baseTask, for: "user:avery" });
    expect(html).toContain("Assigned to");
    expect(html).toContain("Avery Chen");
    expect(html).toContain(">codex<");
  });

  it("keeps assignment editable while claimed without repeating the holder", () => {
    actions.canAssign = true;
    const html = panel({ ...baseTask, for: baseTask.claim!.actor });
    expect(html).toContain('aria-label="Assignee"');
    expect(html).toContain('data-assignment="user:jonas+codex"');
    expect(html).not.toContain("Change assignment");
    expect(html).toContain('data-display-actor="user:jonas+codex"');
    expect(html).toContain('data-chevron="true"');
    expect(html.match(/>codex</g)).toHaveLength(1);
  });

  it("keeps a different assignment editable while claimed", () => {
    actions.canAssign = true;
    const html = panel({ ...baseTask, for: "user:avery" });
    expect(html).toContain("Assigned to");
    expect(html).toContain('data-assignment="user:avery"');
  });

  it("shows the assignment or Anyone allowed when unclaimed", () => {
    expect(panel({ ...baseTask, claim: null, for: "user:avery" })).toContain("Avery Chen");
    expect(panel({ ...baseTask, claim: null })).toContain("Anyone allowed");
    actions.canAssign = true;
    expect(panel({ ...baseTask, claim: null })).toContain('aria-label="Assignee"');
  });
});

describe("task brief presentation", () => {
  it.each(["| a | b |\n|---|---|\n| c | d |", "```ts\nconst a = 1;\n```"])(
    "keeps the complete non-prose brief under a fallback heading: %s",
    (text) => {
      const html = panel(baseTask, text);
      expect(html).toContain("Task #17");
      expect(html).toContain(text);
    },
  );

  it("keeps the split prose title for legacy tasks", () => {
    const html = panel(baseTask, "Title\n=====\n\nBody");
    expect(html).toContain(">Title<");
    expect(html).toContain(">Body<");
    expect(html).not.toContain("=====");
  });

  it("shows a stored title as plain text and keeps the whole Markdown brief", () => {
    const html = panel(baseTask, "First line\n\n**Full brief**", "Named **task**");
    expect(html).toMatch(/<h2[^>]*>Named \*\*task\*\*<\/h2>/);
    expect(html).toContain("First line\n\n**Full brief**");
  });

  it("leaves out an empty brief", () => {
    const html = panel(baseTask, "", "Named task");
    expect(html).toContain("Named task");
    expect(html).not.toContain('class="text-sm leading-5 text-muted-foreground"');
  });
});

describe("task title editing", () => {
  it("names embedded details without repeating the title or its edit button", () => {
    me.actor = "user:jonas";
    me.principal = "user:jonas";
    const html = panel(baseTask, "Task brief", "Named task", false, true);
    expect(html).toContain('aria-label="Task details"');
    expect(html).not.toContain("aria-labelledby");
    expect(html).not.toContain("<h2");
    expect(html).not.toContain("Named task");
    expect(html).not.toContain('aria-label="Edit title"');
    expect(html).toContain("Task brief");
    expect(html).toContain("Details");
  });

  it("offers Edit title to the author", () => {
    me.actor = "user:jonas";
    me.principal = "user:jonas";
    expect(panel()).toContain('aria-label="Edit title"');
  });

  it("offers Edit title to another actor of the same principal", () => {
    me.actor = "user:jonas+codex";
    me.principal = "user:jonas";
    expect(panel()).toContain('aria-label="Edit title"');
  });

  it("does not offer Edit title to another person or for a deleted task", () => {
    expect(panel()).not.toContain('aria-label="Edit title"');
    me.actor = "user:jonas";
    me.principal = "user:jonas";
    expect(panel(baseTask, "Title", undefined, true)).not.toContain('aria-label="Edit title"');
  });
});

describe("Details disclosure", () => {
  it("starts closed with secondary properties inside and Status / Assignee outside", () => {
    thread.needs = [{ id: "11", title: "Dependency", state: "ready" }];
    thread.dependents = [{ id: "19", title: "Dependent", state: "waiting" }];
    const html = panel({ ...baseTask, needs: ["11"] });
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("w-[calc(100%+0.5rem)]");
    expect(html).toContain('data-variant="ghost-muted" data-size="compact"');
    expect(html).toContain("grid-cols-[96px_minmax(0,1fr)]");
    expect(html).toContain('class="flex flex-col gap-2"');
    const details = html.slice(html.indexOf("<dl hidden"));
    for (const label of ["Labels", "Owner", "Blocked by", "Blocks", "Created"])
      expect(details).toContain(`${label}</dt>`);
    expect(details).not.toContain("Status</dt>");
    expect(details).not.toContain("Assignee</dt>");
    expect(details).toContain("Dependency");
    expect(details).toContain("Dependent");
  });

  it("keeps a waiting task's blockers beside its state, outside Details", () => {
    thread.needs = [{ id: "11", title: "Dependency", state: "ready" }];
    const html = panel({ ...baseTask, state: "waiting", claim: null, needs: ["11"] });
    const details = html.slice(html.indexOf("<dl hidden"));
    expect(details).not.toContain("Blocked by</dt>");
    expect(html.slice(0, html.indexOf("<dl hidden"))).toContain("Blocked by</dt>");
    expect(html.slice(0, html.indexOf("<dl hidden"))).toContain("Dependency");
  });

  it("toggles the disclosure through its button and connects the controlled region", () => {
    const closed = panel();
    const id = /aria-controls="([^"]+)"/.exec(closed)![1];
    expect(closed).toContain(`hidden="" id="${id}"`);
    buttons.get("Details")!();
    expect(preference.open).toBe(true);
    const open = panel();
    expect(open).toContain('aria-expanded="true"');
    expect(open).not.toContain("<dl hidden");
    buttons.get("Details")!();
    expect(panel()).toContain('aria-expanded="false"');
  });

  it("keeps the Assignee trigger connected to assignment while displaying the claim holder", () => {
    actions.canAssign = true;
    const html = panel({ ...baseTask, for: "user:avery" });
    expect(html).toContain('data-assignment="user:avery"');
    expect(html).toContain('data-display-actor="user:jonas+codex"');
    buttons.get("Assignee")!();
    expect(actions.assign).toHaveBeenCalledWith(null);
    expect(html).not.toContain("Change assignment");
  });
});

function action(id: TaskAction["id"], label: string, destructive = false): TaskAction {
  return {
    id,
    label,
    destructive,
    hint: `${label} hint`,
    icon: CircleIcon,
    asks: true,
    run: vi.fn(),
  };
}

describe("visible task actions", () => {
  it("places only non-destructive actions under properties before Details", () => {
    actions.mine = true;
    actions.primary = action("complete", "Mark done");
    actions.secondary = action("release", "Release");
    actions.more = [action("renew", "Renew lease"), action("pause", "Ask for input")];
    actions.destructive = [action("fail", "Fail", true), action("cancel", "Cancel task", true)];
    actions.all = [actions.primary, actions.secondary, ...actions.more, ...actions.destructive];
    const html = panel(baseTask, undefined, undefined, false, true);
    const start = html.indexOf('data-task-actions=""');
    const row = html.slice(start, html.indexOf("</div>", start));
    expect(html.indexOf("</dl>")).toBeLessThan(start);
    expect(start).toBeLessThan(html.indexOf("aria-controls="));
    expect(html).toContain('class="flex flex-wrap items-center gap-2" data-task-actions');
    for (const item of [actions.primary, actions.secondary, ...actions.more]) {
      const position = row.indexOf(`>${item.label}</button>`);
      expect(position).toBeGreaterThan(-1);
      const button = row.slice(row.lastIndexOf("<button", position), position);
      expect(button).toContain(`data-variant="${item.id === "complete" ? "default" : "outline"}"`);
      expect(button).toContain('data-size="sm"');
    }
    expect(row).not.toContain("Cancel task");
    expect(row).not.toContain(">Fail<");
  });

  it("omits a destructive-only bar and puts the holder restriction on a focusable lock", () => {
    actions.destructive = [action("cancel", "Cancel task", true)];
    actions.all = actions.destructive;
    const html = panel(baseTask, undefined, undefined, false, true);
    expect(html).not.toContain(">Cancel task</button>");
    expect(html).not.toContain("data-task-actions");
    const assignee = /Assignee<\/dt><dd[^>]*>(.*?)<\/dd>/.exec(html)![1]!;
    expect(assignee).toContain("Claim expires in 49m");
    expect(assignee).not.toContain(">Only codex can complete or release it.<");
    expect(assignee).toMatch(/<svg(?=[^>]*class="[^"]*lucide-lock)[^>]*aria-hidden="true"/);
    expect(assignee).toContain('aria-label="Only codex can complete or release it."');
    expect(assignee).toContain('role="img"');
    expect(assignee).toContain('tabindex="0"');
    expect(assignee).toContain("focus-visible:ring-2");
  });

  it("shows a solid, normal-width Claim task button in the panel", () => {
    actions.primary = action("claim", "Claim");
    actions.all = [actions.primary];
    const html = panel(
      { ...baseTask, state: "ready", claim: null },
      undefined,
      undefined,
      false,
      true,
    );
    const position = html.indexOf(">Claim task</button>");
    expect(position).toBeGreaterThan(-1);
    const claimButton = html.slice(html.lastIndexOf("<button", position), position);
    expect(claimButton).toContain('data-variant="default"');
    expect(claimButton).not.toContain("w-full");
  });

  it("leaves Answer out when the inline answer form is shown", () => {
    actions.canAnswer = true;
    actions.primary = action("answer", "Answer");
    actions.secondary = action("unblock", "Unblock");
    actions.all = [actions.primary, actions.secondary];
    const html = panel(
      {
        ...baseTask,
        state: "blocked",
        claim: null,
        hold: { kind: "needs_input", reason: "Logs?", by: "user:jonas", at: 1 },
      },
      undefined,
      undefined,
      false,
      true,
    );
    expect(html).toContain("Answer and unblock");
    expect(html).not.toContain(">Answer</button>");
    expect(html).toContain(">Unblock</button>");
    expect(html.indexOf('data-task-actions=""')).toBeLessThan(html.indexOf("Answer and unblock"));
  });

  it("retains overflow for non-embedded destructive-only actions and renders the dialog once", () => {
    actions.destructive = [action("cancel", "Cancel task", true)];
    actions.all = actions.destructive;
    actions.dialog = <div data-action-dialog="">Dialog</div>;
    const html = panel();
    expect(html).not.toContain(">Cancel task</button>");
    expect(html).toContain('aria-label="More task actions"');
    expect(html.match(/data-action-dialog=""/g)).toHaveLength(1);
  });

  it("keeps a destructive secondary action reachable through overflow", () => {
    actions.primary = action("approve", "Approve");
    actions.secondary = action("reject", "Reject", true);
    actions.all = [actions.primary, actions.secondary];
    const html = panel({ ...baseTask, claim: null });
    expect(html).toContain('aria-label="More task actions"');
    expect(html).toContain(">Approve</button>");
    expect(html).not.toContain(">Reject</button>");
  });

  it("renders no row for a restriction alone or a duplicate inline Answer", () => {
    actions.task = baseTask;
    expect(
      renderToStaticMarkup(<TaskActionBar actions={actions as unknown as TaskActions} />),
    ).toBe("");
    actions.all = [action("answer", "Answer")];
    actions.canAnswer = true;
    expect(
      renderToStaticMarkup(
        <TaskActionBar actions={actions as unknown as TaskActions} showOverflow={false} />,
      ),
    ).toBe("");
  });
});

describe("Claim controls", () => {
  it("uses the stock xs outline on rows and a filled compact option for Claim next", () => {
    const claim = action("claim", "Claim");
    const row = renderToStaticMarkup(<ClaimButton action={claim} compact pending={false} />);
    expect(row).toContain('data-variant="outline"');
    expect(row).toContain('data-size="xs"');
    expect(row).toContain("lucide-zap");
    const topBar = renderToStaticMarkup(
      <ClaimButton action={{ ...claim, label: "Claim next" }} pending={false} variant="primary" />,
    );
    expect(topBar).toContain('data-variant="default"');
    expect(topBar).toContain('data-size="compact"');
    expect(topBar).toContain("Claim next");
    const pending = renderToStaticMarkup(<ClaimButton action={claim} pending variant="primary" />);
    expect(pending).toContain('disabled=""');
    expect(pending).not.toContain("lucide-zap");
  });
});

describe("embedded task properties", () => {
  it("lets the header own state while the standalone details retain it", () => {
    expect(panel(baseTask, undefined, undefined, false, true)).not.toContain("Status</dt>");
    expect(panel()).toContain("Status</dt>");
  });
  it("uses the shared panel inset and one wrapping assignee line", () => {
    const html = panel(baseTask, undefined, undefined, false, true);
    expect(html).toContain("px-4");
    expect(html).not.toContain("px-5");
    const assignee = /Assignee<\/dt><dd[^>]*>(.*?)<\/dd>/.exec(html)![1]!;
    expect(assignee).toContain("flex-wrap items-center gap-x-1.5 gap-y-1");
    expect(assignee).toContain("Claim expires in 49m");
    expect(assignee).toContain("lucide-timer");
  });
});
