import { type ButtonHTMLAttributes, Children, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  /** Every button's click handler, by the button's words. */
  clicks: new Map<string, () => void>(),
}));

vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/button", () => {
  const Stub = (props: ButtonHTMLAttributes<HTMLButtonElement>) => {
    const name = Children.toArray(props.children)
      .filter((child) => typeof child === "string")
      .join("")
      .trim();
    if (props.onClick) h.clicks.set(name, props.onClick as unknown as () => void);
    return <button>{props.children}</button>;
  };
  return { Button: Stub, InlineButton: Stub };
});
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog", () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
      open ? <div role="dialog">{children}</div> : null,
    DialogPopup: Box,
    DialogHeader: Box,
    DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
    DialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
  };
});

import { SignInFirstDialog } from "./sign-in-first-dialog";

const onSignIn = vi.fn();
const onOpenAnyway = vi.fn();

function dialog(open = true) {
  return renderToStaticMarkup(
    <SignInFirstDialog
      onOpenAnyway={onOpenAnyway}
      onOpenChange={() => {}}
      onSignIn={onSignIn}
      open={open}
    />,
  );
}

beforeEach(() => {
  h.clicks.clear();
  vi.clearAllMocks();
});

describe("the dialog that asks for a coding agent before a session", () => {
  it("asks for one of the two coding agents, and still lets the project open", () => {
    const html = dialog();
    expect(html).toContain("<p>Sign in to Claude Code or Codex first. One is enough.</p>");
    // In the order a person reads them.
    expect(html).toMatch(
      /Sign in to Claude Code<\/button>.*Sign in to Codex<\/button>.*Open the project anyway<\/button>/,
    );
  });

  it("opens the sign-in for the chosen coding agent", () => {
    dialog();
    h.clicks.get("Sign in to Claude Code")?.();
    expect(onSignIn).toHaveBeenLastCalledWith("claude");
    h.clicks.get("Sign in to Codex")?.();
    expect(onSignIn).toHaveBeenLastCalledWith("codex");
    expect(onOpenAnyway).not.toHaveBeenCalled();
  });

  it("opens the project without a sign-in when the person says so", () => {
    dialog();
    h.clicks.get("Open the project anyway")?.();
    expect(onOpenAnyway).toHaveBeenCalledTimes(1);
    expect(onSignIn).not.toHaveBeenCalled();
  });

  it("is closed until New session needs it", () => {
    expect(dialog(false)).toBe("");
  });
});
