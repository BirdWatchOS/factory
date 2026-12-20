import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { NewTaskDialog } from "./new-task-dialog";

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
  useMe: () => ({ actor: "user:avery", principal: "user:avery" }),
  q: { mentionables: () => ({}) },
}));
vi.mock("~/features/chat/queries", () => ({ useActorNames: () => new Map() }));
vi.mock("./mutations", () => ({ useCreateTask: () => ({ mutateAsync: vi.fn() }) }));
vi.mock("./queries", () => ({ taskQueries: { open: () => ({}) } }));

function form(title?: string) {
  return renderToStaticMarkup(
    <NewTaskDialog board="main" open onOpenChange={() => {}} title={title} />,
  );
}

describe("New task form controls", () => {
  it("labels both footer booleans as switches", () => {
    const html = form();
    expect(html.match(/role="switch"/g)).toHaveLength(2);
    expect(html).not.toContain('role="checkbox"');
    expect(html).toMatch(/<label[^>]*>.*?role="switch".*?Claim it now<\/label>/);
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
    for (const label of ["Assignee: Assignee", "Needs: Needs"]) {
      const field = html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))![0];
      expect(field).toContain("h-8");
      expect(field).toContain("sm:h-7");
    }
    expect(html).toContain("lucide-messages-square");
    expect(html).not.toContain("lucide-hash");
    expect(html).toContain("lucide-corner-up-left");
    expect(html).not.toContain("lucide-link-2");
  });
});
