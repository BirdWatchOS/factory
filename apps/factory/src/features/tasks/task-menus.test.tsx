import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { MessageView, TaskView } from "~/lib/board";

// Send to agent loads its own queries; these tests cover the row and the menus.
vi.mock("./agent-run/send-to-agent", () => ({
  SendToAgent: () => null,
  openSendMenu: () => {},
  sendMenuAvailable: () => false,
}));
vi.mock("./agent-run/runs-list", () => ({ AgentRunsDialog: () => null }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: [
      { actor: "user:avery", name: "Avery", handle: "avery", kind: "person" },
      { actor: "user:jonas", name: "Jonas", handle: "jonas", kind: "person" },
      { actor: "user:jonas+codex", name: "codex", handle: "jonas", kind: "agent" },
    ],
  }),
}));
vi.mock("~/data/queries", () => ({
  useMe: () => ({ actor: "user:avery", principal: "user:avery", name: "Avery", handle: "avery" }),
  q: { mentionables: () => ({}) },
}));
vi.mock("~/features/chat/queries", () => ({ useActorNames: () => new Map() }));
vi.mock("~/components/message-text", () => ({ appOrigin: () => "https://factory.test" }));
vi.mock("./mutations", () => ({
  useUpdateTask: () => vi.fn(),
  useSetLabels: () => vi.fn(),
}));
vi.mock("~/features/chat/mutations", () => ({ useRemoveMutation: () => ({ mutate: vi.fn() }) }));

import {
  focusBeforeToast,
  focusShowsRing,
  ringAfterCheck,
  rowFocusAfterPick,
  type RowFocusSeen,
  rowFocusStep,
  TASK_PANEL_KEYS,
  taskKeyTarget,
  taskTargetKey,
} from "./task-keys";
import { blockedLabel, TaskHeaderControls, taskLink } from "./task-header-controls";
import {
  assigneeMenuOptions,
  labelMenuOptions,
  labelReplaces,
  labelsAfterPick,
  labelToCreate,
  keepsTypedText,
  optionForFilterKey,
  optionForKey,
  PRIORITY_OPTIONS,
  skipsTriggerTypeahead,
  STATUS_OPTIONS,
  stopTriggerTypeahead,
} from "./task-menus";
import { menuReturnFocus } from "./menu-focus";

const task: TaskView = {
  status: "in_progress",
  statusChangedAt: 1,
  assignee: null,
  priority: "high",
  createdBy: "user:jonas",
  blockedBy: [
    { id: "9", status: "todo" },
    { id: "4", status: "done" },
  ],
  blocking: [],
  run: null,
  completedAt: null,
  canceledAt: null,
  updatedAt: 1,
} as unknown as TaskView;

const root = {
  id: "12",
  board: "main",
  channel: null,
  author: { actor: "user:jonas", principal: "user:jonas", profile: null },
  labels: { area: "db" },
  deleted: false,
  task,
} as unknown as MessageView;

describe("menu keys", () => {
  it("numbers the statuses 1 to 6 and the priorities 0 to 4, as Linear does", () => {
    expect(STATUS_OPTIONS.map((option) => [option.shortcut, option.label])).toEqual([
      ["1", "Backlog"],
      ["2", "Todo"],
      ["3", "In Progress"],
      ["4", "In Review"],
      ["5", "Done"],
      ["6", "Canceled"],
    ]);
    expect(PRIORITY_OPTIONS.map((option) => [option.shortcut, option.label])).toEqual([
      ["0", "No priority"],
      ["1", "Urgent"],
      ["2", "High"],
      ["3", "Medium"],
      ["4", "Low"],
    ]);
    expect(optionForKey(STATUS_OPTIONS, "5")?.value).toBe("done");
    expect(optionForKey(PRIORITY_OPTIONS, "1")?.value).toBe("urgent");
    expect(optionForKey(STATUS_OPTIONS, "x")).toBeNull();
  });

  it("lets letters filter the assignee menu: typing i finds Ian, it never assigns you", () => {
    const options = assigneeMenuOptions({
      me: { principal: "user:avery", name: "Avery", handle: "avery" },
      people: [{ actor: "user:ian", name: "Ian", handle: "ian" }],
      assignee: null,
      nameOf: (actor) => actor,
    });
    const key = (k: string, query = "") =>
      optionForFilterKey(options, query, { key: k, metaKey: false, ctrlKey: false, altKey: false });
    expect(key("i")).toBeNull();
    expect(key("I")).toBeNull();
    // The I key assigns you outside the menu only: the menu shows no I beside Assign to me.
    expect(options[0]).toMatchObject({ label: "Assign to me" });
    expect(options[0]).not.toHaveProperty("hint");
    expect(options[0]?.shortcut).toBeUndefined();
    // Number keys still pick in the status menu, but only while the box is empty.
    const pick = (k: string, query = "") =>
      optionForFilterKey(STATUS_OPTIONS, query, {
        key: k,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
      });
    expect(pick("5")?.value).toBe("done");
    expect(pick("5", "do")).toBeNull();
  });

  it("sends L on a row to the open panel only when it shows that row's task", () => {
    expect(taskKeyTarget("row:main:12", "panel:main:12", "labels")).toBe("panel:main:12");
    expect(taskKeyTarget("row:main:12", "panel:main:7", "labels")).toBeNull();
    expect(taskKeyTarget("row:main:12", "panel:main:7", "status")).toBe("row:main:12");
    expect(taskKeyTarget(null, "panel:main:7", "status")).toBe("panel:main:7");
  });

  it("puts focus back on the row, or on the row that took its place", () => {
    const links = ["a", "b", "c"].map((id) => ({ id }) as unknown as HTMLElement);
    expect(rowFocusAfterPick(links, links[0]!, 0)).toBe(links[0]);
    // The row left (moved to Done): the row now at its place, or the last row.
    expect(rowFocusAfterPick(links, null, 1)).toBe(links[1]);
    expect(rowFocusAfterPick(links, null, 5)).toBe(links[2]);
    expect(rowFocusAfterPick([], null, 0)).toBeNull();
  });

  it("keeps a task key on a closed menu button from also picking an item by its letter", () => {
    // On dev, L on the focused Priority button opened Labels and also set Low; I on the Status
    // button set In Progress as well as toggling the assignee. Base UI's closed button picks the
    // first item whose name starts with a typed letter, unless our handler stops it first.
    const press = (key: string, mods: Partial<KeyboardEvent> = {}) => {
      const event = {
        key,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        ...mods,
        preventBaseUIHandler: vi.fn(),
      };
      stopTriggerTypeahead(event);
      return event.preventBaseUIHandler.mock.calls.length > 0;
    };
    for (const key of ["l", "L", "i", "I", "s", "p", "a", "3", "5"]) expect(press(key)).toBe(true);
    // Keys that open the menu or move focus still reach the button.
    for (const key of ["Enter", " ", "ArrowDown", "ArrowUp", "Tab", "Escape"]) {
      expect(press(key)).toBe(false);
    }
    expect(press("l", { metaKey: true })).toBe(false);
    expect(skipsTriggerTypeahead({ key: "k", metaKey: false, ctrlKey: true, altKey: false })).toBe(
      false,
    );
  });

  it("lets focus follow a task that moved to another group", () => {
    const [a, b, c, moved] = ["a", "b", "c", "moved"].map(
      (id) => ({ id }) as unknown as HTMLElement,
    );
    const seen = (over: Partial<RowFocusSeen>): RowFocusSeen => ({
      closing: false,
      lost: false,
      onOwnRow: false,
      onStandIn: false,
      own: null,
      links: [a!, b!, c!],
      index: 1,
      ...over,
    });
    // The menu is still closing: wait.
    expect(rowFocusStep(seen({ closing: true }))).toMatchObject({ focus: null, done: false });
    // The row left its group and its new group has not loaded it yet: the row now in its
    // place stands in, and the watch goes on.
    const standIn = rowFocusStep(seen({ lost: true }));
    expect(standIn).toEqual({ focus: b, standIn: true, done: false });
    expect(rowFocusStep(seen({ onStandIn: true }))).toEqual({
      focus: null,
      standIn: true,
      done: false,
    });
    // The row shows in its new group (#58 in Urgent): focus goes to it, so j goes on from it.
    expect(rowFocusStep(seen({ onStandIn: true, own: moved! }))).toEqual({
      focus: moved,
      standIn: false,
      done: false,
    });
    expect(rowFocusStep(seen({ lost: true, own: moved! }))).toMatchObject({ focus: moved });
    // On its own row: leave it there, and keep watching in case it moves again.
    expect(rowFocusStep(seen({ onOwnRow: true, own: moved! }))).toEqual({
      focus: null,
      standIn: false,
      done: false,
    });
    // Every row left the view: the empty list's message takes focus, standing in.
    const empty = { id: "empty" } as unknown as HTMLElement;
    expect(rowFocusStep(seen({ lost: true, links: [], fallback: empty }))).toEqual({
      focus: empty,
      standIn: true,
      done: false,
    });
    expect(rowFocusStep(seen({ lost: true, links: [] }))).toMatchObject({ focus: null });
    // The person moved focus (j, k, a click): stop.
    expect(rowFocusStep(seen({ own: moved! }))).toEqual({
      focus: null,
      standIn: false,
      done: true,
    });
  });

  it("carries a focus ring over to the row that takes focus back", () => {
    // The empty list showed a ring (it took focus after a change made with the mouse); Undo
    // brings the row back while focus is nowhere for a moment: the row shows the ring too.
    let ring = ringAfterCheck(false, { closing: false, lost: false }, true);
    ring = ringAfterCheck(ring, { closing: false, lost: true }, false);
    expect(focusShowsRing({ standIn: false }, ring)).toBe(true);
    // Focus in the closing menu or on the bar says nothing about the row's place.
    expect(ringAfterCheck(false, { closing: true, lost: false }, true)).toBe(false);
    // A row clicked with the mouse shows none, so the row that follows it shows none either;
    // a stand-in always does.
    ring = ringAfterCheck(true, { closing: false, lost: false }, false);
    expect(focusShowsRing({ standIn: false }, ring)).toBe(false);
    expect(focusShowsRing({ standIn: true }, ring)).toBe(true);
  });

  it("puts focus back where it was after Undo in a toast", () => {
    const element = (isConnected: boolean, inToast = false) =>
      ({
        isConnected,
        focus() {},
        closest: (selector: string) => (inToast && selector.includes("toast-viewport") ? {} : null),
      }) as unknown as HTMLElement;
    const body = element(true);
    const row = element(true);
    const control = element(true);
    const gone = element(false);
    expect(focusBeforeToast([row], control, body)).toBe(row);
    expect(focusBeforeToast([body], control, body)).toBe(control);
    expect(focusBeforeToast([gone], control, body)).toBe(control);
    expect(focusBeforeToast([null], null, body)).toBeNull();
    // Shift+Tab from the toast's close button to Undo: the close button goes with the toast.
    expect(focusBeforeToast([element(true, true)], control, body)).toBe(control);
    // F6 then Tab to Undo from the panel's Priority button: Undo got focus from the toast, so
    // focus goes back to the last control outside the toasts, not the panel's first control.
    const priority = element(true);
    expect(focusBeforeToast([element(true, true), priority], control, body)).toBe(priority);
    expect(focusBeforeToast([null, priority], control, body)).toBe(priority);
  });

  it("names key targets per surface, board and task", () => {
    expect(taskTargetKey("row", "main", "12")).toBe("row:main:12");
    expect(taskTargetKey("panel", "main", "12")).toBe("panel:main:12");
    expect(TASK_PANEL_KEYS).toBe("spail");
  });
});

describe("labels menu", () => {
  it("lists the task's labels first, then the board's, each once", () => {
    const options = labelMenuOptions({ area: "db", "board.task": "todo" }, [
      ["kind", "bug"],
      ["area", "planning"],
      ["area", "db"],
      ["board.x", "y"],
      ["urgent", ""],
    ]);
    expect(options.map((option) => option.value)).toEqual([
      "area=db",
      "area=planning",
      "kind=bug",
      "urgent",
    ]);
    expect(options[1]).toMatchObject({ key: "area", text: "planning", label: "area: planning" });
  });

  it("keeps each label in its place while the menu is open", () => {
    const board: [string, string][] = [
      ["kind", "bug"],
      ["area", "db"],
    ];
    const opened = { area: "db" };
    const values = (current: Record<string, string>) =>
      labelMenuOptions(opened, board, current).map((option) => option.value);
    // Picking kind=bug leaves it where it was; it does not jump to the top.
    expect(values({ area: "db", kind: "bug" })).toEqual(["area=db", "kind=bug"]);
    // Removing area=db by mistake keeps it in the list, to pick again.
    expect(values({})).toEqual(["area=db", "kind=bug"]);
    // A label just created shows at the end until the board's labels load it.
    expect(values({ area: "db", team: "web" })).toEqual(["area=db", "kind=bug", "team=web"]);
  });

  it("offers Create label for key=value text that no label is", () => {
    const options = labelMenuOptions({}, [["area", "planning"]]);
    expect(labelToCreate("", options)).toBeNull();
    expect(labelToCreate("area=planning", options)).toBeNull();
    expect(labelToCreate("area = planning", options)).toBeNull();
    const create = labelToCreate("e2e=status", options);
    expect(create).toMatchObject({
      option: { label: "Create label “e2e: status”", create: { e2e: "status" } },
    });
    expect(labelToCreate("planning", options)).toEqual({
      error: 'Write labels as key: value, not "planning".',
    });
    expect(labelToCreate("board.task=done", options)).toEqual({
      error: "Labels that start with board. belong to the board.",
    });
  });

  it("takes labels as they are shown, key: value, as well as key=value", () => {
    const options = labelMenuOptions({}, [["area", "planning"]]);
    // The shown form of a listed label, with or without the space, names that label.
    expect(labelToCreate("area: planning", options)).toBeNull();
    expect(labelToCreate("area:planning", options)).toBeNull();
    expect(labelToCreate("e2e: recheck", options)).toMatchObject({
      option: { label: "Create label “e2e: recheck”", create: { e2e: "recheck" } },
    });
    // The first = or : splits: a value may hold either.
    expect(labelToCreate("url=https://x.test", options)).toMatchObject({
      option: { create: { url: "https://x.test" } },
    });
    expect(labelToCreate("note: a=b", options)).toMatchObject({
      option: { create: { note: "a=b" } },
    });
    // A pasted web address is no label "https: //x.test"; under a key it is a value.
    expect(labelToCreate("https://x.test", options)).toEqual({
      error: 'Write labels as key: value, such as "link: https://x.test".',
    });
    expect(labelToCreate("link: https://x.test", options)).toMatchObject({
      option: { create: { link: "https://x.test" } },
    });
  });

  it("explains a label the server would refuse instead of sending it", () => {
    expect(labelToCreate("Area: DB", [])).toMatchObject({
      option: { create: { area: "DB" } },
    });
    expect(labelToCreate("e2e:", [])).toEqual({
      error: 'Write a value after "e2e:", such as "e2e: yes".',
    });
    expect(labelToCreate("my area: db", [])).toMatchObject({
      error: expect.stringContaining('"my area"'),
    });
  });

  it("keeps the menu open on Enter when nothing matches what is typed", () => {
    const enter = { key: "Enter", nativeEvent: { isComposing: false } };
    expect(keepsTypedText(enter, "e2e", 0)).toBe(true);
    expect(keepsTypedText(enter, "e2e", 1)).toBe(false);
    expect(keepsTypedText(enter, "  ", 0)).toBe(false);
    expect(keepsTypedText({ ...enter, nativeEvent: { isComposing: true } }, "e2e", 0)).toBe(false);
    expect(keepsTypedText({ ...enter, key: "a" }, "e2e", 0)).toBe(false);
  });

  describe("where focus goes when a menu closes", () => {
    type Fake = {
      name: string;
      isConnected: boolean;
      nodeName: string;
      tabIndex: number;
      querySelector: (selectors: string) => unknown;
    };
    const returnFocus = menuReturnFocus<Fake>;
    const noControls = () => null;
    const element = (name: string, isConnected = true): Fake => ({
      name,
      isConnected,
      nodeName: "A",
      tabIndex: 0,
      querySelector: noControls,
    });
    const body: Fake = {
      name: "body",
      isConnected: true,
      nodeName: "BODY",
      tabIndex: -1,
      querySelector: noControls,
    };
    const filterBox = element("filter box");
    const inPopup = (el: Fake) => el === filterBox;
    const button = element("button");
    const base = { inPopup, before: null, target: button, fallback: true } as const;

    it("gives focus back to the button that opened the menu, while it is on the page", () => {
      expect(returnFocus({ ...base, active: body })).toBe(button);
      expect(returnFocus({ ...base, active: filterBox })).toBe(button);
      expect(returnFocus({ ...base, active: null, target: element("button", false) })).toBe(true);
      expect(returnFocus({ ...base, active: null, target: null, fallback: false })).toBe(false);
    });

    it("gives focus back to the row when L on a focused row opened the menu", () => {
      const row = element("row link");
      expect(returnFocus({ ...base, active: filterBox, before: row })).toBe(row);
      // The row was drawn again elsewhere: the button.
      expect(returnFocus({ ...base, active: body, before: element("row link", false) })).toBe(
        button,
      );
    });

    it("never gives focus back to a region Base UI would hand it on from, such as the main region", () => {
      // Rows picked with clicks left focus on the main region, then S opened the bar's menu:
      // Base UI would give the region's focus to its first control, the top bar's Back.
      const back = element("Back");
      const main: Fake = {
        name: "main",
        isConnected: true,
        nodeName: "DIV",
        tabIndex: -1,
        querySelector: () => back,
      };
      expect(returnFocus({ ...base, active: filterBox, before: main })).toBe(button);
      const row = element("row link");
      expect(returnFocus({ ...base, active: body, before: main, target: row })).toBe(row);
      expect(
        returnFocus({ ...base, active: body, before: main, target: null, fallback: false }),
      ).toBe(false);
      // Editable text (the description editor) takes it back.
      const editor = { ...main, name: "editor", isContentEditable: true };
      expect(returnFocus({ ...base, active: filterBox, before: editor })).toBe(editor);
    });

    it("gives focus back to a title Tab cannot reach that holds no control", () => {
      // The task panel's title has focus after a rename, then S opened the Status menu.
      const title: Fake = {
        name: "title",
        isConnected: true,
        nodeName: "H2",
        tabIndex: -1,
        querySelector: noControls,
      };
      expect(returnFocus({ ...base, active: filterBox, before: title })).toBe(title);
      expect(returnFocus({ ...base, active: body, before: title })).toBe(title);
    });

    it("keeps focus on the field the person clicked while the menu was open", () => {
      const replyBox = element("reply box");
      expect(returnFocus({ ...base, active: replyBox })).toBe(false);
      expect(returnFocus({ ...base, active: replyBox, before: element("row link") })).toBe(false);
    });
  });

  it("says when a pick would replace the task's other value of the key", () => {
    const labels = { e2e: "status", kind: "bug" };
    const create = labelToCreate("e2e: recheck", []);
    expect(create && "option" in create && labelReplaces(create.option, labels)).toBe(
      "Replaces e2e: status",
    );
    const [, planning, team] = labelMenuOptions({ e2e: "status" }, [
      ["e2e", "planning"],
      ["team", "web"],
    ]);
    expect(labelReplaces(planning!, labels)).toBe("Replaces e2e: status");
    // A new key replaces nothing, and the label the task has is removed, not replaced.
    expect(labelReplaces(team!, labels)).toBeNull();
    expect(labelReplaces(labelMenuOptions({ e2e: "status" }, [])[0]!, labels)).toBeNull();
  });

  it("adds a label, replaces the key's other value, and removes a label the task has", () => {
    const [db, planning] = labelMenuOptions({ area: "db" }, [["area", "planning"]]);
    expect(labelsAfterPick({ area: "db", kind: "bug" }, planning!)).toEqual({
      area: "planning",
      kind: "bug",
    });
    expect(labelsAfterPick({ area: "db", kind: "bug" }, db!)).toEqual({ kind: "bug" });
    const create = labelToCreate("e2e=status", []);
    expect(create && "option" in create && labelsAfterPick({ kind: "bug" }, create.option)).toEqual(
      { kind: "bug", e2e: "status" },
    );
  });
});

describe("task panel header", () => {
  it("shows status, priority, assignee, labels, the open blockers and the number", () => {
    const html = renderToStaticMarkup(<TaskHeaderControls canEdit root={root} />);
    expect(html).toContain('aria-label="Status: In Progress. Change status (S)"');
    expect(html).toContain('aria-label="Priority: High. Set priority (P)"');
    expect(html).toContain('aria-label="Assign (A)"');
    expect(html).toContain('aria-label="Edit labels (L)"');
    expect(html).toContain("Blocked by #9");
    expect(html).not.toContain("#4");
    expect(html).toContain('aria-label="Copy the link to task #12"');
    expect(html).not.toMatch(/claim|lease/i);
  });

  it("gives Priority and Assignee 44 px touch targets on touch phones, spaced apart", () => {
    const html = renderToStaticMarkup(<TaskHeaderControls canEdit root={root} />);
    const button = (label: string) =>
      new RegExp(`<button[^>]*aria-label="${label.replace(/[.()]/g, "\\$&")}"[^>]*>`).exec(
        html,
      )![0];
    const target = "max-sm:pointer-coarse:after:size-11";
    expect(button("Priority: High. Set priority (P)")).toContain(target);
    expect(button("Assign (A)")).toContain(target);
    // Status shows its name and is wide enough already.
    expect(button("Status: In Progress. Change status (S)")).not.toContain(target);
    expect(html).toContain("max-sm:pointer-coarse:gap-x-4.5");
    expect(html).toContain("max-sm:pointer-coarse:gap-y-2");
  });

  it("disables every control for someone who may not post", () => {
    const html = renderToStaticMarkup(<TaskHeaderControls canEdit={false} root={root} />);
    for (const label of [
      "Status: In Progress. Change status (S)",
      "Priority: High. Set priority (P)",
      "Assign (A)",
      "Edit labels (L)",
    ]) {
      const button = new RegExp(
        `<button[^>]*aria-label="${label.replace(/[.()]/g, "\\$&")}"[^>]*>`,
      ).exec(html)![0];
      expect(button).toContain("disabled");
    }
  });

  it("shows the assignee by name", () => {
    const html = renderToStaticMarkup(
      <TaskHeaderControls canEdit root={{ ...root, task: { ...task, assignee: "user:jonas" } }} />,
    );
    expect(html).toContain("Change assignee (A)");
  });

  it("links to the task on the Tasks page and words open blockers", () => {
    expect(taskLink("main", "12")).toBe("https://factory.test/board/main/tasks?task=12");
    expect(blockedLabel(root)).toBe("Blocked by #9");
    expect(blockedLabel({ ...root, task: { ...task, blockedBy: [] } })).toBeNull();
  });
});
