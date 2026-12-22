import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  draftToKeep,
  filesInText,
  focusAfterClose,
  linkChipText,
  linksLabel,
  NewTaskDialog,
  openerOf,
} from "./new-task-dialog";

vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog", () => {
  const Container = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return Object.fromEntries(
    [
      "Dialog",
      "DialogDescription",
      "DialogFooter",
      "DialogHeader",
      "DialogPanel",
      "DialogPopup",
      "DialogTitle",
    ].map((key) => [key, Container]),
  );
});
vi.mock("~/components/confirm-dialog", () => ({ ConfirmDialog: () => null }));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: undefined }) }));
vi.mock("~/lib/router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("~/data/queries", () => ({
  useMe: () => ({ actor: "user:avery", principal: "user:avery", name: "Avery", handle: "avery" }),
  q: { mentionables: () => ({}) },
}));
vi.mock("~/features/chat/queries", () => ({ useActorNames: () => new Map() }));
vi.mock("./mutations", () => ({
  useCreateTask: () => ({ mutateAsync: vi.fn() }),
  useUpdateTask: () => vi.fn(),
  useSetLabels: () => vi.fn(),
}));
vi.mock("./queries", () => ({ taskQueries: { open: () => ({}) } }));

function form(title?: string) {
  return renderToStaticMarkup(
    <NewTaskDialog board="main" open onOpenChange={() => {}} title={title} />,
  );
}

describe("New task form controls", () => {
  it("starts with the status and priority a Tasks group asks for", () => {
    const html = renderToStaticMarkup(
      <NewTaskDialog
        board="main"
        open
        onOpenChange={() => {}}
        preset={{ status: "backlog", priority: "high" }}
      />,
    );
    expect(html).toContain('aria-label="Status: Backlog. Change status"');
    expect(html).toContain('aria-label="Priority: High. Set priority"');
  });

  it("labels Create another as a switch", () => {
    const html = form();
    expect(html.match(/role="switch"/g)).toHaveLength(1);
    expect(html).not.toContain('role="checkbox"');
    expect(html).toMatch(/<label[^>]*>.*?role="switch".*?Create another<\/label>/);
  });
  it("keeps Create task filled with the stock default size and preserves submit-time title validation", () => {
    const html = form();
    const submit = html.match(/<button[^>]*type="submit"[^>]*>/)![0];
    for (const name of [
      "h-9",
      "sm:h-8",
      'data-slot="button"',
      "sm:text-sm",
      "font-medium",
      "bg-primary",
      "text-primary-foreground",
      "disabled:opacity-64",
    ])
      expect(submit).toContain(name);
    expect(submit).not.toContain('disabled=""');
    expect(html).toContain("Create task");
    const cancel = html.match(/<button[^>]*>Cancel<\/button>/)![0];
    expect(cancel).toContain("h-9");
    expect(cancel).toContain("sm:h-8");
    expect(cancel).toContain("sm:text-sm");
  });

  it("uses stock default title and small property fields", () => {
    const html = form("A new task");
    const title = html.match(/<input[^>]*aria-label="Title"[^>]*>/)![0];
    expect(title).toContain("h-8.5");
    expect(title).toContain("sm:h-7.5");
    const titleControl = html.match(/<span[^>]*data-slot="input-control"[^>]*>/)![0];
    expect(titleControl).toContain('data-size="default"');
    expect(titleControl).not.toContain("[&amp;_input]:h-full");
    const blockers = html.match(/<button[^>]*aria-label="Blocked by: Blocked by"[^>]*>/)![0];
    expect(blockers).toContain("h-8");
    expect(blockers).toContain("sm:h-7");
    // Status, priority and assignee start as Todo, No priority and nobody.
    expect(html).toContain('aria-label="Status: Todo. Change status"');
    expect(html).toContain('aria-label="Priority: No priority. Set priority"');
    expect(html).toContain('aria-label="Assign"');
    // Link takes threads and tasks.
    expect(html).toContain("lucide-link ");
    expect(html).toContain('<span class="text-muted-foreground">Link</span>');
    expect(html).not.toContain("lucide-hash");
    expect(html).toContain("lucide-corner-up-left");
    expect(html).not.toContain("lucide-link-2");
  });
});

describe("the New task draft", () => {
  it("is kept on close once it has a title or a description the form did not open with", () => {
    const empty = { title: "", description: "" };
    expect(draftToKeep({ title: " ", description: "\n" }, empty)).toBe(false);
    expect(draftToKeep({ title: "Fix login", description: "" }, empty)).toBe(true);
    expect(draftToKeep({ title: "", description: "Steps" }, empty)).toBe(true);
    // New linked task opens with the thread's title: that alone is no draft.
    const linked = { title: "Login fails", description: "" };
    expect(draftToKeep({ title: "Login fails ", description: "" }, linked)).toBe(false);
    expect(draftToKeep({ title: "", description: "" }, linked)).toBe(false);
    expect(draftToKeep({ title: "Login fails on Safari", description: "" }, linked)).toBe(true);
    expect(draftToKeep({ title: "Login fails", description: "Steps" }, linked)).toBe(true);
  });

  it("offers Cancel until something is typed, also with a prefilled title", () => {
    expect(form()).toMatch(/>Cancel<\/button>/);
    const prefilled = form("A thread's title");
    expect(prefilled).toMatch(/>Cancel<\/button>/);
    expect(prefilled).not.toMatch(/Discard/);
  });
});

describe("the Link field's words", () => {
  const root = (id: string, kind: "thread" | "task") => ({
    id,
    kind,
    title: `Root ${id}`,
    channel: kind === "thread" ? "eng" : null,
  });
  it("names what is linked, threads first", () => {
    expect(linksLabel([])).toBe("Link");
    expect(linksLabel([root("1", "thread")])).toBe("1 thread");
    expect(linksLabel([root("1", "task"), root("2", "thread"), root("3", "thread")])).toBe(
      "2 threads, 1 task",
    );
    expect(linkChipText(root("9", "task"))).toBe("#9 Root 9");
    expect(linkChipText(root("4", "thread"))).toBe("Root 4");
  });
});

describe("New task description files", () => {
  it("sends only the uploaded files the text still shows", () => {
    const text = "Look: ![shot.png](/api/files/f1) and [notes.txt](/api/files/f3)";
    expect(filesInText(text, ["f1", "f2", "f3"])).toEqual(["f1", "f3"]);
    expect(filesInText("", ["f1"])).toEqual([]);
  });
});

describe("focus after the new task dialog", () => {
  const page = { tagName: "BODY", focus: () => {} } as unknown as Element;
  const button = {
    tagName: "BUTTON",
    focus: () => {},
    isConnected: true,
  } as unknown as HTMLElement;

  it("goes back to what opened it: the New task button, a row or the list", () => {
    expect(openerOf(button, page)).toBe(button);
    expect(focusAfterClose(openerOf(button, page))).toBe(button);
  });

  it("is the dialog's own choice when the page had focus or the opener has gone", () => {
    expect(openerOf(page, page)).toBeNull();
    expect(openerOf(null, page)).toBeNull();
    expect(focusAfterClose(null)).toBe(true);
    const gone = { ...button, isConnected: false } as unknown as HTMLElement;
    expect(focusAfterClose(gone)).toBe(true);
  });
});
