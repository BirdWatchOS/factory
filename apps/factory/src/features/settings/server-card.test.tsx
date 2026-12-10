import {
  type ButtonHTMLAttributes,
  Children,
  cloneElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "~/lib/api";

const h = vi.hoisted(() => ({
  /** The card's clock: 11 minutes after the server turned Ready, unless a test says otherwise. */
  minute: "2026-12-10T09:11",
  read: {
    data: undefined as unknown,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  },
  /** Every button's click handler, by the button's accessible name. */
  clicks: new Map<string, () => void>(),
  pair: { isPending: false, isSuccess: false, mutate: vi.fn(), reset: vi.fn() },
  start: { isPending: false, isError: false, error: null, mutate: vi.fn(), reset: vi.fn() },
  signOut: { isPending: false, mutate: vi.fn() },
  add: { isPending: false, mutate: vi.fn(), mutateAsync: vi.fn(), variables: undefined },
  dismiss: { isPending: false, mutate: vi.fn() },
  stateArgs: [] as unknown[][],
}));

function words(children: ReactNode): string {
  return Children.toArray(children)
    .filter((child) => typeof child === "string")
    .join("")
    .trim();
}

vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/button", () => ({
  Button: (props: ButtonHTMLAttributes<HTMLButtonElement>) => {
    const name = props["aria-label"] ?? words(props.children);
    if (props.onClick) h.clicks.set(name, props.onClick as unknown as () => void);
    return (
      <button aria-label={props["aria-label"]} disabled={props.disabled}>
        {props.children}
      </button>
    );
  },
  InlineButton: ({ children }: { children?: ReactNode }) => <button>{children}</button>,
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu", () => ({
  Menu: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  MenuPopup: ({ children }: { children: ReactNode }) => <div role="menu">{children}</div>,
  MenuTrigger: ({ render, children }: { render: ReactElement; children: ReactNode }) =>
    cloneElement(render, {}, children),
  MenuItem: ({ children, onClick }: { children: ReactNode; onClick?: () => void }) => {
    if (onClick) h.clicks.set(`menu: ${words(children)}`, onClick);
    return <div role="menuitem">{children}</div>;
  },
}));
// A dialog that is closed renders nothing, and none is open in a card's first render.
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog", () => {
  const Closed = () => null;
  return Object.fromEntries(
    [
      "Dialog",
      "DialogClose",
      "DialogDescription",
      "DialogFooter",
      "DialogHeader",
      "DialogPanel",
      "DialogPopup",
      "DialogTitle",
    ].map((key) => [key, Closed]),
  );
});
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowMinute", () => ({
  useNowMinute: () => h.minute,
}));
vi.mock("./mutations", () => ({
  usePairServer: () => h.pair,
  useStartSignIn: () => h.start,
  useSignOut: () => h.signOut,
  useAddProject: () => h.add,
  useDismissProject: () => h.dismiss,
  useCancelSignIn: () => ({ isPending: false, mutate: vi.fn() }),
  useFinishSignIn: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));
vi.mock("./queries", async (original) => ({
  ...(await original<typeof import("./queries")>()),
  useServerState: (...args: unknown[]) => {
    h.stateArgs.push(args);
    return h.read;
  },
  useServerRepos: () => ({ data: undefined, isPending: true, isError: false }),
}));

import type {
  CodeServerRow,
  ServerAccount,
  ServerProject,
  ServerRead,
  ServerState,
} from "./queries";
import { ServerCard } from "./server-card";
import { ServersTable } from "./servers-table";

const MINUTE = 60_000;
const READY_AT = Date.UTC(2026, 11, 10, 9, 0);
const id = "server-1" as Id<"codeServers">;

function server(over: Partial<CodeServerRow> = {}): CodeServerRow {
  return {
    id,
    name: "toan-1",
    owner: "user:toan",
    mine: true,
    status: "ready",
    message: null,
    url: "https://34.1.2.3",
    machineType: "e2-standard-2",
    diskGb: 100,
    zone: "us-central1-a",
    cloudAccount: "Main",
    createdAt: READY_AT - 5 * MINUTE,
    readyAt: READY_AT,
    ...over,
  };
}

const signedOut: ServerAccount = { status: "signed_out", login: null, signIn: null, problem: null };
const signedIn = (login: string | null): ServerAccount => ({
  status: "signed_in",
  login,
  signIn: null,
  problem: null,
});
const pending: ServerAccount = {
  status: "pending",
  login: null,
  signIn: {
    id: "sign-in-1",
    url: "https://auth.openai.com/codex/device",
    code: "ABCD-12345",
    needsCode: false,
    expiresAt: READY_AT + 30 * MINUTE,
  },
  problem: null,
};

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

function ok(over: Partial<ServerState> = {}): ServerRead {
  return {
    reach: "ok",
    state: {
      environmentId: "env-1",
      accounts: { github: signedIn("toan"), claude: signedOut, codex: pending },
      projects: [],
      projectsError: null,
      ...over,
    },
  };
}

const actions = {
  onStart: vi.fn(),
  onStop: vi.fn(),
  onRefresh: vi.fn(),
  onDelete: vi.fn(),
  refreshingId: null,
};

function card(row: CodeServerRow = server()) {
  return renderToStaticMarkup(<ServerCard actions={actions} server={row} />);
}

function click(name: string) {
  const handler = h.clicks.get(name);
  if (!handler)
    throw new Error(`No button named "${name}". There are: ${[...h.clicks.keys()].join(", ")}`);
  handler();
}

beforeEach(() => {
  h.minute = "2026-12-10T09:11";
  h.read = { data: undefined, isError: false, isFetching: false, refetch: vi.fn() };
  h.clicks.clear();
  h.stateArgs = [];
  h.pair = { isPending: false, isSuccess: false, mutate: vi.fn(), reset: vi.fn() };
  h.start = { isPending: false, isError: false, error: null, mutate: vi.fn(), reset: vi.fn() };
  h.signOut = { isPending: false, mutate: vi.fn() };
  h.add = { isPending: false, mutate: vi.fn(), mutateAsync: vi.fn(), variables: undefined };
  h.dismiss = { isPending: false, mutate: vi.fn() };
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a server's card", () => {
  it("shows the name, the status and the size", () => {
    const html = card();
    expect(html).toContain("<h3");
    expect(html).toContain("toan-1</h3>");
    expect(html).toContain("Ready");
    expect(html).toContain("2 vCPU, 8 GB, 100 GB disk · us-central1-a · Main");
  });

  it("reads the state of its server by its own clock", () => {
    card();
    expect(h.stateArgs).toEqual([[server(), READY_AT + 11 * MINUTE]]);
  });

  it("tells the owner of a stopped server to start it", () => {
    h.read.data = ok();
    const html = card(server({ status: "stopped", message: "Stopped by toan" }));
    expect(html).toContain("Stopped. Start it to work in your projects.");
    expect(html).toContain('aria-label="Start toan-1"');
    expect(html).not.toContain("Open Code");
    expect(html).not.toContain("Sign-ins");
    expect(html).not.toContain("Projects");
    expect(html).not.toContain("New session");
  });

  it("shows the progress line of a server that is not Ready yet", () => {
    const html = card(
      server({ status: "setting_up", message: "Installing T3 Code", readyAt: null }),
    );
    expect(html).toContain("Installing T3 Code");
    expect(html).toContain("text-muted-foreground");
    expect(html).not.toContain("Open Code");
  });

  it("shows a failed server's line in red", () => {
    const html = card(server({ status: "error", message: "The machine did not start." }));
    expect(html).toMatch(/text-destructive-foreground[^>]*>.*The machine did not start\./);
  });

  it("says it is checking while a Ready server's state loads", () => {
    const html = card();
    expect(html).toContain("Checking sign-ins and projects…");
    expect(html).toMatch(/<p[^>]*role="status"/);
    expect(html).toContain('aria-label="Open Code on toan-1"');
  });

  it("says the server is updating for its first 10 Ready minutes", () => {
    h.minute = "2026-12-10T09:05";
    h.read.data = { reach: "old", state: null };
    expect(card()).toContain(
      "Updating this server. Sign-ins and projects show here in a few minutes.",
    );
    h.read.data = { reach: "unreachable", state: null };
    expect(card()).toContain(
      "Updating this server. Sign-ins and projects show here in a few minutes.",
    );
  });

  it("asks for a stop and a start when the server's helper is old", () => {
    h.read.data = { reach: "old", state: null };
    const html = card();
    expect(html).toContain("Stop this server, then start it, to turn on sign-ins and projects.");
    expect(html).not.toContain("Try again");
  });

  it("says when the server cannot be reached, and reads it again on Try again", () => {
    h.read.data = { reach: "unreachable", state: null };
    const html = card();
    expect(html).toContain("Could not reach this server.");
    expect(html).toContain("Try again</button>");
    click("Try again: check toan-1");
    expect(h.read.refetch).toHaveBeenCalledTimes(1);
    // The machine can be off without Factory knowing, and then no read works: Google Cloud knows.
    expect(actions.onRefresh).toHaveBeenCalledTimes(1);
    expect(actions.onRefresh).toHaveBeenCalledWith(server());
  });

  it("keeps Try again busy while Google Cloud is asked about the machine", () => {
    h.read.data = { reach: "unreachable", state: null };
    const html = renderToStaticMarkup(
      <ServerCard actions={{ ...actions, refreshingId: id }} server={server()} />,
    );
    expect(html).toMatch(/<button aria-label="Try again: check toan-1" disabled="">/);
  });

  it("treats a read that failed like a server that cannot be reached", () => {
    h.read.isError = true;
    expect(card()).toContain("Could not reach this server.");
  });

  it("keeps Open Code on a Ready server that gives no state", () => {
    h.read.data = { reach: "old", state: null };
    expect(card()).toContain('aria-label="Open Code on toan-1"');
  });

  it("keeps Stop, Refresh and Delete in the menu", () => {
    card();
    click("menu: Stop");
    click("menu: Refresh");
    click("menu: Delete");
    expect(actions.onStop).toHaveBeenCalledWith(server());
    expect(actions.onRefresh).toHaveBeenCalledWith(server());
    expect(actions.onDelete).toHaveBeenCalledWith(server());
  });
});

describe("the Sign-ins on a card", () => {
  it("lists GitHub, Claude Code and Codex with their state and one button each", () => {
    h.read.data = ok();
    const html = card();
    expect(html).toContain("Sign-ins</h4>");
    expect(html).toMatch(/GitHub<\/span>.*Signed in as toan<\/span>/);
    expect(html).toContain("For private repos and to push.");
    expect(html).toMatch(/Claude Code<\/span>.*Not signed in<\/span>/);
    expect(html).toMatch(/Codex<\/span>.*Waiting for you to finish<\/span>/);
    expect(html).toContain("One coding agent is enough.");
    expect(html).toMatch(/aria-label="Sign out of GitHub on toan-1"[^>]*>Sign out<\/button>/);
    expect(html).toMatch(/aria-label="Sign in to Claude Code on toan-1"[^>]*>Sign in<\/button>/);
    expect(html).toMatch(
      /aria-label="Continue signing in to Codex on toan-1"[^>]*>Continue<\/button>/,
    );
  });

  it("says Signed in when the server does not know who", () => {
    h.read.data = ok({ accounts: { github: signedOut, claude: signedIn(null), codex: signedOut } });
    expect(card()).toMatch(/Claude Code<\/span>.*Signed in<\/span>/);
  });

  it("signs out with one press", () => {
    h.read.data = ok();
    card();
    click("Sign out of GitHub on toan-1");
    expect(h.signOut.mutate).toHaveBeenCalledWith({ id, kind: "github" });
  });

  it("starts a sign-in when Sign in is pressed", () => {
    h.read.data = ok();
    card();
    click("Sign in to Claude Code on toan-1");
    expect(h.start.mutate).toHaveBeenCalledWith({ id, kind: "claude" });
  });

  it("continues the sign-in that waits, without starting another", () => {
    h.read.data = ok();
    card();
    click("Continue signing in to Codex on toan-1");
    expect(h.start.mutate).not.toHaveBeenCalled();
  });
});

describe("the Projects on a card", () => {
  it("lists each project with what can be done with it", () => {
    h.read.data = ok({
      projects: [
        project(),
        project({ path: "/p/web", name: "web", repo: "acme/web", status: "cloning" }),
        project({
          path: "/p/bad",
          name: "bad",
          repo: "acme/bad",
          status: "error",
          error: "network",
        }),
        project({ path: "/home/factory/scratch", name: "scratch", repo: null }),
      ],
    });
    const html = card();
    expect(html).toContain("Projects</h4>");
    expect(html).toMatch(/aria-label="Add project to toan-1"[^>]*>.*Add project<\/button>/);
    expect(html).toMatch(/aria-label="New session in acme\/app"[^>]*>.*New session<\/button>/);
    expect(html).toContain("Cloning…");
    expect(html).toContain("The server could not reach GitHub. Try again.");
    expect(html).toMatch(/aria-label="Try again: clone acme\/bad"[^>]*>Try again<\/button>/);
    expect(html).toMatch(/aria-label="Dismiss acme\/bad"[^>]*>Dismiss<\/button>/);
    // A project without a repo goes by its folder.
    expect(html).toContain('aria-label="New session in /home/factory/scratch"');
    expect(html.match(/New session<\/button>/g)).toHaveLength(2);
    expect(html).toContain(
      "New session opens T3 Code in that repo. T3 Code calls a session a thread. To remove a project once it is cloned, use its project settings in T3 Code.",
    );
    expect(html).not.toContain("No projects yet.");
  });

  it("says so when there are no projects", () => {
    h.read.data = ok();
    const html = card();
    expect(html).toContain("No projects yet. A project is one GitHub repo on this server.");
    expect(html).not.toContain("New session");
  });

  it("says T3 Code is still starting, not that there are no projects", () => {
    h.read.data = ok({ projectsError: "starting" });
    const html = card();
    expect(html).toContain("T3 Code is still starting on this server.");
    expect(html).not.toContain("No projects yet.");
  });

  it("asks to try again first when GitHub did not give a repo, then whom to get access for", () => {
    h.read.data = ok({
      projects: [project({ status: "error", error: "not_found_or_private" })],
    });
    expect(card()).toContain(
      "The server could not open acme/app on GitHub. Try again. If it fails again, check the name, or ask for access for toan.",
    );
  });

  it("clones a failed repo again on Try again, and forgets it on Dismiss", () => {
    h.read.data = ok({
      projects: [project({ status: "error", error: "disk_full" })],
    });
    const html = card();
    expect(html).toContain("The server&#x27;s disk is full.");
    click("Try again: clone acme/app");
    expect(h.add.mutate).toHaveBeenCalledWith({ id, repo: "acme/app" });
    click("Dismiss acme/app");
    expect(h.dismiss.mutate).toHaveBeenCalledWith({ id, repo: "acme/app" });
  });
});

describe("Open Code and New session", () => {
  const NOW = READY_AT + 11 * MINUTE + 42_000;
  const paired = { host: "https://34.1.2.3", token: "pairing+token", label: "toan-1" };
  const withAgent = { github: signedOut, claude: signedIn(null), codex: signedOut };

  function browser() {
    const setItem = vi.fn();
    const assign = vi.fn();
    vi.stubGlobal("window", { sessionStorage: { setItem }, location: { assign } });
    vi.useFakeTimers({ now: NOW });
    return { setItem, assign };
  }

  /** What the last pairing call was given: its arguments, and what to do when it worked. */
  function pairing() {
    const call = h.pair.mutate.mock.calls.at(-1) as
      | [unknown, { onSuccess: (result: typeof paired) => void }]
      | undefined;
    if (!call) throw new Error("No pairing was started.");
    return { args: call[0], succeed: () => call[1].onSuccess(paired) };
  }

  it("Open Code pairs, leaves the note for T3 Code, then goes to the pairing page", () => {
    const { setItem, assign } = browser();
    h.read.data = ok();
    card();
    click("Open Code on toan-1");
    expect(pairing().args).toEqual({ id });
    // Nothing is written and nothing opens until the server answers.
    expect(setItem).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();

    pairing().succeed();
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledWith(
      "factory:code:open",
      `{"v":1,"host":"https://34.1.2.3","environmentId":"env-1","folder":null,"server":"toan-1","title":null,"at":${NOW}}`,
    );
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith(
      "/code/pair?host=https%3A%2F%2F34.1.2.3&label=toan-1#token=pairing%2Btoken",
    );
    expect(setItem.mock.invocationCallOrder[0]).toBeLessThan(
      assign.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("New session names the project's folder and repo in the note", () => {
    const { setItem, assign } = browser();
    h.read.data = ok({ accounts: withAgent, projects: [project()] });
    card();
    click("New session in acme/app");
    pairing().succeed();
    expect(setItem).toHaveBeenCalledWith(
      "factory:code:open",
      `{"v":1,"host":"https://34.1.2.3","environmentId":"env-1","folder":"/home/factory/projects/acme/app","server":"toan-1","title":"acme/app","at":${NOW}}`,
    );
    // The address names the server only as pairing always did: no project, no repo.
    expect(assign).toHaveBeenCalledWith(
      "/code/pair?host=https%3A%2F%2F34.1.2.3&label=toan-1#token=pairing%2Btoken",
    );
  });

  it("Open Code works on a server that gave no state, with no id for T3 Code", () => {
    const { setItem } = browser();
    h.read.data = { reach: "old", state: null };
    card();
    click("Open Code on toan-1");
    pairing().succeed();
    expect(JSON.parse(setItem.mock.calls[0]?.[1] as string)).toMatchObject({
      environmentId: null,
      folder: null,
    });
  });

  it("still opens T3 Code when the note cannot be stored", () => {
    const { setItem, assign } = browser();
    setItem.mockImplementation(() => {
      throw new Error("The quota has been exceeded.");
    });
    h.read.data = ok();
    card();
    click("Open Code on toan-1");
    pairing().succeed();
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("New session asks for a coding agent first when none is signed in", () => {
    browser();
    h.read.data = ok({
      accounts: { github: signedIn("toan"), claude: signedOut, codex: pending },
      projects: [project()],
    });
    card();
    click("New session in acme/app");
    expect(h.pair.mutate).not.toHaveBeenCalled();
  });

  it("starts one pairing at a time, with a spinner on the button that was pressed", () => {
    h.read.data = ok({ accounts: withAgent, projects: [project()] });
    h.pair = { isPending: true, isSuccess: false, mutate: vi.fn(), reset: vi.fn() };
    const html = card();
    expect(html).toMatch(/<button aria-label="Open Code on toan-1" disabled="">/);
    expect(html).toMatch(/<button aria-label="New session in acme\/app" disabled="">/);
    click("Open Code on toan-1");
    click("New session in acme/app");
    expect(h.pair.mutate).not.toHaveBeenCalled();
  });

  it("stays busy after the pairing worked, while the browser loads T3 Code", () => {
    h.read.data = ok({ accounts: withAgent, projects: [project()] });
    h.pair = { isPending: false, isSuccess: true, mutate: vi.fn(), reset: vi.fn() };
    const html = card();
    expect(html).toMatch(/<button aria-label="Open Code on toan-1" disabled="">/);
    expect(html).toMatch(/<button aria-label="New session in acme\/app" disabled="">/);
    click("Open Code on toan-1");
    click("New session in acme/app");
    expect(h.pair.mutate).not.toHaveBeenCalled();
  });
});

describe("other people's servers", () => {
  it("are a table without Open Code: only a server's owner can pair with it", () => {
    const html = renderToStaticMarkup(
      <ServersTable
        actions={actions}
        servers={[server({ mine: false, owner: "user:avery", name: "avery-1" })]}
      />,
    );
    expect(html).toContain("avery-1");
    expect(html).toContain("@avery");
    expect(html).not.toContain("Open Code");
    expect(html).not.toContain("Open in Code");
    expect(html).toContain('aria-label="More actions for avery-1"');
  });
});
