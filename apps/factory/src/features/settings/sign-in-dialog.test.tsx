import {
  type ButtonHTMLAttributes,
  Children,
  cloneElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "~/lib/api";

const h = vi.hoisted(() => ({
  /** Every button's click handler, by the button's accessible name. */
  clicks: new Map<string, () => void>(),
  cancel: { isPending: false, mutate: vi.fn() },
  finish: { isPending: false, mutateAsync: vi.fn() },
}));

function words(children: ReactNode): string {
  return Children.toArray(children)
    .filter((child) => typeof child === "string")
    .join("")
    .trim();
}

vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/button", () => ({
  Button: (props: ButtonHTMLAttributes<HTMLButtonElement> & { render?: ReactElement }) => {
    // A button drawn as a link keeps the link's own attributes.
    if (props.render) return cloneElement(props.render, {}, props.children);
    if (props.onClick) {
      h.clicks.set(
        props["aria-label"] ?? words(props.children),
        props.onClick as unknown as () => void,
      );
    }
    return (
      <button disabled={props.disabled} type={props.type}>
        {props.children}
      </button>
    );
  },
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog", () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
      open ? <div role="dialog">{children}</div> : null,
    DialogPopup: Box,
    DialogHeader: Box,
    DialogPanel: Box,
    DialogFooter: Box,
    DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
    DialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
  };
});
vi.mock("~/components/copy-button", () => ({
  CopyButton: ({ value, children }: { value: string; children?: ReactNode }) => (
    <button data-copies={value}>{children}</button>
  ),
}));
vi.mock("./mutations", () => ({
  useCancelSignIn: () => h.cancel,
  useFinishSignIn: () => h.finish,
}));

import type { AccountKind, ServerAccount } from "./queries";
import { SignInDialog } from "./sign-in-dialog";

const id = "server-1" as Id<"codeServers">;
const server = { id, name: "toan-1" };

const signedOut: ServerAccount = { status: "signed_out", login: null, signIn: null, problem: null };

function waiting(url: string, code: string | null): ServerAccount {
  return {
    status: "pending",
    login: null,
    signIn: { id: "sign-in-1", url, code, needsCode: code === null, expiresAt: 0 },
    problem: null,
  };
}

const github = waiting("https://github.com/login/device", "ABCD-1234");
const codex = waiting("https://auth.openai.com/codex/device", "WXYZ-98765");
const claude = waiting("https://claude.ai/oauth/authorize?code=true&client_id=abc", null);

const onStart = vi.fn();
const onClose = vi.fn();

function dialog(
  kind: AccountKind | null,
  account: ServerAccount | null,
  call: { starting?: boolean; startError?: string | null } = {},
) {
  return renderToStaticMarkup(
    <SignInDialog
      account={account}
      kind={kind}
      onClose={onClose}
      onStart={onStart}
      server={server}
      startError={call.startError ?? null}
      starting={call.starting ?? false}
    />,
  );
}

function click(name: string) {
  const handler = h.clicks.get(name);
  if (!handler)
    throw new Error(`No button named "${name}". There are: ${[...h.clicks.keys()].join(", ")}`);
  handler();
}

/** Every link in the markup, as its opening tag. */
function links(html: string): string[] {
  return html.match(/<a [^>]*>/g) ?? [];
}

beforeEach(() => {
  h.clicks.clear();
  h.cancel = { isPending: false, mutate: vi.fn() };
  h.finish = { isPending: false, mutateAsync: vi.fn() };
  vi.clearAllMocks();
});

describe("the sign-in dialog", () => {
  it("is closed without an account to sign in to", () => {
    expect(dialog(null, null)).toBe("");
  });

  it("says what a GitHub sign-in lets the server do, then gives the code and the link", () => {
    const html = dialog("github", github);
    expect(html).toContain("<h2>Sign in to GitHub</h2>");
    expect(html).toContain(
      "This signs this server in to GitHub as you. Coding agents and terminals on this server can then read and change every repo your GitHub account can reach, until you sign out.",
    );
    expect(html).toMatch(/<ol.*Copy this code.*Open GitHub and paste it.*<\/ol>/);
    // The code is text a person can select, with a button that copies it.
    expect(html).toMatch(/<code class="[^"]*select-all[^"]*">ABCD-1234<\/code>/);
    expect(html).toContain('<button data-copies="ABCD-1234">Copy code</button>');
    expect(html).toContain(
      "GitHub will ask you to authorize GitHub CLI. That is the tool on your server.",
    );
    expect(html).toMatch(/role="status"[^>]*>.*Waiting for GitHub…/);
    expect(html).toContain("Cancel</button>");
  });

  it("opens only the link the backend returned, in a new tab", () => {
    for (const [kind, account, name] of [
      ["github", github, "Open GitHub"],
      ["codex", codex, "Open sign-in page"],
      ["claude", claude, "Open sign-in page"],
    ] as const) {
      const html = dialog(kind, account);
      expect(links(html)).toHaveLength(1);
      const link = links(html)[0] ?? "";
      const url = account.signIn?.url.replaceAll("&", "&amp;");
      expect(link).toContain(`href="${url}"`);
      expect(link).toContain('target="_blank"');
      expect(link).toContain('rel="noopener noreferrer"');
      expect(html).toContain(`>${name}<`);
    }
  });

  it("gives Codex its own words", () => {
    const html = dialog("codex", codex);
    expect(html).toContain("<h2>Sign in to Codex</h2>");
    expect(html).toContain(
      "This signs this server in to Codex as you. Coding agents on this server then use your ChatGPT plan.",
    );
    expect(html).toMatch(
      /Copy this code.*WXYZ-98765.*Open the Codex sign-in page, sign in with ChatGPT, and enter the code/,
    );
    expect(html).toContain('<button data-copies="WXYZ-98765">Copy code</button>');
    expect(html).toContain("Waiting for Codex…");
    expect(html).not.toContain("GitHub");
  });

  it("asks for the code Claude shows, in a box with Finish sign-in", () => {
    const html = dialog("claude", claude);
    expect(html).toContain("<h2>Sign in to Claude Code</h2>");
    expect(html).toContain(
      "This signs this server in to Claude Code as you. Coding agents on this server then use your Claude plan.",
    );
    expect(html).toMatch(
      /Open the Claude sign-in page and sign in.*Open sign-in page.*Paste the code it shows you.*<input/,
    );
    // The box is named by its step.
    const box = html.match(/<input[^>]*>/)?.[0] ?? "";
    const label = box.match(/aria-labelledby="([^"]+)"/)?.[1];
    expect(label).toBeTruthy();
    expect(html).toContain(`id="${label}">Paste the code it shows you</p>`);
    expect(html).toContain('<button type="submit">Finish sign-in</button>');
    // There is no code to copy, and nothing to wait for until the person pastes one.
    expect(html).not.toContain("Copy code");
    expect(html).not.toContain("Waiting for");
  });

  it("says it is starting while the server is asked for a link", () => {
    const html = dialog("github", signedOut, { starting: true });
    expect(html).toMatch(/role="status"[^>]*>.*Starting the sign-in…/);
    expect(links(html)).toHaveLength(0);
  });

  it("says how a sign-in ended without working, with a button that starts a new one", () => {
    for (const [problem, text, action] of [
      ["expired", "This code expired.", "Get a new code"],
      ["failed", "The sign-in did not finish.", "Try again"],
      ["stopped", "The sign-in did not finish.", "Try again"],
      ["bad_code", "That code did not work.", "Start again"],
    ] as const) {
      onStart.mockClear();
      const html = dialog("claude", { ...signedOut, problem });
      expect(html).toMatch(new RegExp(`role="alert".*${text.replace(".", "\\.")}`));
      expect(html).toContain(`${action}</button>`);
      click(action);
      expect(onStart).toHaveBeenCalledTimes(1);
    }
  });

  it("says why a sign-in could not be started, in the backend's words", () => {
    const html = dialog("codex", signedOut, {
      startError: "The server did not answer. Try again in a moment.",
    });
    expect(html).toMatch(/role="alert".*The server did not answer\. Try again in a moment\./);
    click("Try again");
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("never draws a link that is not https", () => {
    const html = dialog("github", waiting("javascript:alert(1)", "ABCD-1234"));
    expect(links(html)).toHaveLength(0);
    expect(html).not.toContain("javascript:");
    expect(html).toContain("The sign-in did not finish.");
  });

  it("says who signed in, for GitHub only", () => {
    const done = (login: string | null): ServerAccount => ({
      status: "signed_in",
      login,
      signIn: null,
      problem: null,
    });
    const html = dialog("github", done("toan"));
    expect(html).toMatch(/role="status"[^>]*>.*Signed in to GitHub as toan/);
    expect(html).toContain("Close</button>");
    expect(html).not.toContain("Cancel</button>");
    expect(dialog("codex", done("toan@example.com"))).toContain("Signed in to Codex</p>");
    expect(dialog("claude", done(null))).toContain("Signed in to Claude Code</p>");
  });

  it("offers Sign in when nothing waits and nothing went wrong", () => {
    const html = dialog("github", signedOut);
    expect(html).toContain("Not signed in");
    click("Sign in");
    expect(onStart).toHaveBeenCalledTimes(1);
  });
});

describe("Cancel in the sign-in dialog", () => {
  it("stops a sign-in that waits, and closes", () => {
    dialog("codex", codex);
    click("Cancel");
    expect(h.cancel.mutate).toHaveBeenCalledWith({ id, kind: "codex" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stops a sign-in that is still starting, and closes", () => {
    dialog("github", signedOut, { starting: true });
    click("Cancel");
    expect(h.cancel.mutate).toHaveBeenCalledWith({ id, kind: "github" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("only closes when there is no sign-in to stop", () => {
    dialog("claude", { ...signedOut, problem: "expired" });
    click("Cancel");
    dialog("github", { status: "signed_in", login: "toan", signIn: null, problem: null });
    click("Close");
    expect(h.cancel.mutate).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
