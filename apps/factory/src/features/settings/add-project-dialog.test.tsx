import {
  type ButtonHTMLAttributes,
  Children,
  cloneElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { ConvexError } from "convex/values";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "~/lib/api";

const h = vi.hoisted(() => ({
  /** Every button's click handler, by the button's accessible name. */
  clicks: new Map<string, () => void>(),
  repos: {
    data: undefined as unknown,
    isPending: true,
    isError: false,
    isFetching: false,
    error: null as Error | null,
    refetch: vi.fn(),
  },
  reposArgs: [] as unknown[][],
  add: { isPending: false, variables: undefined as unknown, mutateAsync: vi.fn() },
  addOptions: [] as unknown[],
}));

function words(children: ReactNode): string {
  return Children.toArray(children)
    .filter((child) => typeof child === "string")
    .join("")
    .trim();
}

vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/button", () => ({
  Button: (props: ButtonHTMLAttributes<HTMLButtonElement>) => {
    if (props.onClick) h.clicks.set(words(props.children), props.onClick as unknown as () => void);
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
    DialogClose: ({ render, children }: { render: ReactElement; children?: ReactNode }) =>
      cloneElement(render, {}, children),
    DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
    DialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
  };
});
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/scroll-area", () => ({
  ScrollArea: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("./mutations", () => ({
  useAddProject: (options: unknown) => {
    h.addOptions.push(options);
    return h.add;
  },
}));
vi.mock("./queries", async (original) => ({
  ...(await original<typeof import("./queries")>()),
  useServerRepos: (...args: unknown[]) => {
    h.reposArgs.push(args);
    return h.repos;
  },
}));

import { AddProjectDialog } from "./add-project-dialog";
import type { ServerAccount, ServerProject, ServerState } from "./queries";

const id = "server-1" as Id<"codeServers">;
const server = { id, name: "toan-1" };

const signedOut: ServerAccount = { status: "signed_out", login: null, signIn: null, problem: null };
const signedIn: ServerAccount = { status: "signed_in", login: "toan", signIn: null, problem: null };

function project(over: Partial<ServerProject> = {}): ServerProject {
  return {
    path: "/home/factory/projects/acme/app",
    name: "app",
    repo: "acme/app",
    status: "ready",
    error: null,
    detail: null,
    managed: true,
    ...over,
  };
}

function state(github: ServerAccount, projects: ServerProject[] = []): ServerState {
  return {
    environmentId: "env-1",
    accounts: { github, claude: signedOut, codex: signedOut },
    projects,
    projectsError: null,
  };
}

/** Most recently pushed first, as the backend gives them. */
const repos = [
  { repo: "acme/web", private: true, description: "The web app", pushedAt: 3 },
  { repo: "acme/app", private: false, description: null, pushedAt: 2 },
  { repo: "toan/dotfiles", private: false, description: "My setup", pushedAt: 1 },
];

function loaded(more = false) {
  h.repos = {
    data: { repos, more },
    isPending: false,
    isError: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  };
}

const onOpenChange = vi.fn();
const onSignIn = vi.fn();

function dialog(with_: ServerState, open = true) {
  return renderToStaticMarkup(
    <AddProjectDialog
      onOpenChange={onOpenChange}
      onSignIn={onSignIn}
      open={open}
      server={server}
      state={with_}
    />,
  );
}

beforeEach(() => {
  h.clicks.clear();
  h.repos = {
    data: undefined,
    isPending: true,
    isError: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  };
  h.reposArgs = [];
  h.add = { isPending: false, variables: undefined, mutateAsync: vi.fn() };
  h.addOptions = [];
  vi.clearAllMocks();
});

describe("Add project, with the server signed in to GitHub", () => {
  it("has one box to search the person's repos or paste a repo", () => {
    loaded();
    const html = dialog(state(signedIn));
    expect(html).toContain("<h2>Add project</h2>");
    const box = html.match(/<input[^>]*>/)?.[0] ?? "";
    expect(box).toContain('placeholder="Search your repos, or paste owner/name"');
    expect(box).toContain('aria-label="Search your repos, or paste owner/name"');
    expect(html.match(/<input/g)).toHaveLength(1);
    // Picking a repo adds it: there is no Add project button to press.
    expect(html).not.toContain("Add project</button>");
  });

  it("asks the server for the repos while the dialog is open", () => {
    loaded();
    dialog(state(signedIn));
    expect(h.reposArgs).toEqual([[id, true]]);
  });

  it("lists the repos in the order they came, with a Private chip and their description", () => {
    loaded();
    const html = dialog(state(signedIn));
    const order = ["acme/web", "acme/app", "toan/dotfiles"].map((repo) =>
      html.indexOf(`>${repo}<`),
    );
    expect(order.every((at) => at > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html.match(/>Private</g)).toHaveLength(1);
    expect(html).toMatch(/acme\/web<\/span>.*>Private<.*The web app/);
    expect(html).toContain("My setup");
    for (const repo of ["acme/web", "acme/app", "toan/dotfiles"]) {
      expect(html).toContain(`<button aria-label="Add ${repo}"`);
    }
  });

  it("marks a repo that is a project already as Added, and does not offer it", () => {
    loaded();
    const html = dialog(
      state(signedIn, [
        project(),
        project({ path: "/p/dot", repo: "toan/dotfiles", status: "error", error: "network" }),
      ]),
    );
    expect(html.match(/>Added</g)).toHaveLength(1);
    expect(html).not.toContain('aria-label="Add acme/app"');
    // A clone that failed can be picked again.
    expect(html).toContain('aria-label="Add toan/dotfiles"');
  });

  it("says when GitHub has more repos than the 300 it lists", () => {
    loaded(true);
    expect(dialog(state(signedIn))).toContain("Showing your 300 most recently pushed repos.");
    loaded(false);
    expect(dialog(state(signedIn))).not.toContain("Showing your 300");
  });

  it("shows placeholder rows while the repos load", () => {
    const html = dialog(state(signedIn));
    expect(html).toContain('aria-label="Loading your repos"');
  });

  it("says why the repos could not be listed, and asks again on Try again", () => {
    h.repos = {
      data: undefined,
      isPending: false,
      isError: true,
      isFetching: false,
      error: new ConvexError({
        code: "server_unreachable",
        message: "The server did not answer. Try again in a moment.",
        status: 502,
      }),
      refetch: vi.fn(),
    };
    const html = dialog(state(signedIn));
    expect(html).toMatch(/role="alert"[^>]*>The server did not answer\. Try again in a moment\./);
    h.clicks.get("Try again")?.();
    expect(h.repos.refetch).toHaveBeenCalledTimes(1);
  });

  it("says when GitHub lists no repos", () => {
    h.repos = { ...h.repos, data: { repos: [], more: false }, isPending: false };
    expect(dialog(state(signedIn))).toContain(
      "GitHub shows no repos for your account. Paste owner/name to add one.",
    );
  });

  it("shows its own errors: a failed add does not toast", () => {
    loaded();
    dialog(state(signedIn));
    expect(h.addOptions).toEqual([{ errorToast: false }]);
  });

  it("puts a spinner on the repo that is being added, and takes no other meanwhile", () => {
    loaded();
    h.add = { isPending: true, variables: { id, repo: "acme/app" }, mutateAsync: vi.fn() };
    const html = dialog(state(signedIn));
    expect(html.match(/aria-label="Loading"/g)).toHaveLength(1);
    expect(html).toMatch(/acme\/app<\/span>.*aria-label="Loading"/);
    expect(html.match(/<button aria-label="Add [^"]+"[^>]*disabled=""/g)).toHaveLength(3);
  });
});

describe("Add project, without a GitHub sign-in", () => {
  it("offers the GitHub sign-in, and a box for a public repo's name", () => {
    const html = dialog(state(signedOut));
    expect(html).toContain(
      "Sign in to GitHub to pick from your repos. A public repo can be added by name.",
    );
    expect(html).toContain("Sign in to GitHub</button>");
    const box = html.match(/<input[^>]*>/)?.[0] ?? "";
    expect(box).toContain('placeholder="owner/name"');
    expect(html).toContain('<button type="submit">Add project</button>');
    expect(html).toContain("Cancel</button>");
    // The repos are not asked for: the server would refuse.
    expect(h.reposArgs).toEqual([]);
    h.clicks.get("Sign in to GitHub")?.();
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it("is the same while a GitHub sign-in waits", () => {
    const pending: ServerAccount = {
      status: "pending",
      login: null,
      signIn: {
        id: "sign-in-1",
        url: "https://github.com/login/device",
        code: "ABCD-1234",
        needsCode: false,
        expiresAt: 0,
      },
      problem: null,
    };
    const html = dialog(state(pending));
    expect(html).toContain("Sign in to GitHub</button>");
    expect(html).toContain('placeholder="owner/name"');
  });

  it("is closed until Add project is pressed", () => {
    expect(dialog(state(signedOut), false)).toBe("");
  });
});
