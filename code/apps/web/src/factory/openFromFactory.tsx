// Opens the project a person asked for in Factory.
//
// Factory's New session button leaves a note (openNote.ts) and sends the person here through a
// pairing link. The home page then starts a new session in exactly the project the note names, on
// exactly the server it names. Open Code's note names a server and no project: the session then
// starts in that server's most recent project, the one upstream would pick if that server were
// the only one. It never picks another server, and upstream's load balancing may not move that
// session either. When nothing can be opened, the person is told so and can go back to Factory.
//
// Upstream's home page starts a session once, in the first project it is given. So it gets no
// project from here until the answer is final, and the answer waits for the server's live data:
// what this browser cached about a server can be out of date.
//
// The home page can show while the pairing still runs, because upstream's router can leave the
// pairing page before the server has answered (pairFromFactory.tsx). That home page answers
// nothing: it shows "Opening ..." until the pairing has ended. A pairing that worked loads the
// app again, and the home page that arrives then gives the answer. A pairing that failed is said
// here.

import { useAtomValue } from "@effect/atom-react";
import {
  inferProjectTitleFromPath,
  normalizeProjectPathForComparison,
} from "@t3tools/client-runtime/state/projects";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ServerProvider } from "@t3tools/contracts";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { composerDraftHasUserContent, DraftId, useComposerDraftStore } from "../composerDraftStore";
import { environmentCatalog } from "../connection/catalog";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { resolveSelectableProviderInstance } from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useEnvironment, useEnvironmentProviders } from "../state/environments";
import { environmentPresentations } from "../state/presentation";
import { serverEnvironment } from "../state/server";
import { useEnvironmentShellStatus } from "../state/shell";
import { waitForAtomValue } from "../state/waitForAtomValue";
import {
  AGENTS_LISTED_GRACE_MS,
  decideOpen,
  decideOpenCode,
  FACTORY_SERVERS_URL,
  findSavedServer,
  forgetOpenNote,
  isOpenNoteYoungerThan,
  isServerSavedAt,
  OPEN_NOTE_MAX_AGE_MS,
  OPEN_WAIT_LIMIT_MS,
  type OpenCodeAnswer,
  type OpenNote,
  problemTitle,
  projectsOfServer,
  readOpenNote,
  readStartedPairing,
  subscribeToStartedPairing,
} from "./openNote";
import { savedServers } from "./savedServers";

// What New session's note asks the home page for.
interface OpenRequest {
  readonly note: OpenNote;
  // The note's folder, written the way upstream compares project folders.
  readonly folder: string;
  // The project's name for people. A note without a title shows the folder's own name.
  readonly title: string;
}

// A final answer: this project, a problem, or for Open Code a server with no projects. It never
// changes back to waiting.
type OpenOutcome = Exclude<OpenCodeAnswer<EnvironmentProject>, { readonly kind: "waiting" }>;

// The note this page arrived with, when it is young enough to act on.
function readArrivalNote(): OpenNote | null {
  const note = readOpenNote();
  return note !== null && isOpenNoteYoungerThan(note, OPEN_NOTE_MAX_AGE_MS) ? note : null;
}

// A note without a folder (Open Code) asks for no project here, but for a server
// (serverRequestOf).
function openRequestOf(note: OpenNote | null): OpenRequest | null {
  if (note === null || note.folder === null) return null;
  return {
    note,
    folder: normalizeProjectPathForComparison(note.folder),
    title: note.title?.trim() || inferProjectTitleFromPath(note.folder),
  };
}

// Open Code's note: it names a server and no project, and that server's most recent project opens.
function serverRequestOf(note: OpenNote | null): OpenNote | null {
  return note !== null && note.folder === null ? note : null;
}

// What the "Opening ..." line names: the project, or the server when the note names no project.
function openingNameOf(note: OpenNote): string {
  return openRequestOf(note)?.title ?? note.server;
}

// The problem that the check at the end of this file has on the screen right now, as the note
// it is about.
//
// The home page swaps that check for the home page proper by itself when a server gets saved,
// for example by a pairing that the person confirmed by hand and that ended late. React state
// does not live through the swap, and the note is forgotten by then. So the problem is handed
// over here: it stays until the person chooses, and upstream opens no project of its own.
let problemOnEmptyScreen: OpenNote | null = null;

function handOverProblem(note: OpenNote | null): void {
  problemOnEmptyScreen = note;
}

interface OpenFromFactory {
  // The project to start a session in, or null to start none yet.
  readonly project: EnvironmentProject | null;
  // What to show in place of upstream's "no projects" screen, or null to leave that as it is.
  readonly screen: ReactNode;
}

// Replaces the home page's project choice. `sortedProjects` are the active projects of every
// saved server, most recent first: upstream opens the first one. The answer is one of five:
//   no request     upstream's own choice and no screen: there is no note.
//   waiting        no project and the "Opening ..." screen: the named server has not answered, or
//                  it is still looking whether a coding agent can be used.
//   this project   the note's project, or for Open Code the named server's most recent one, and
//                  no screen: upstream's code starts the session in it.
//   no projects    for Open Code only: no project and a screen that says the server has none.
//   a problem      no project and the "Could not open ..." or "Could not reach ..." screen.
// A pairing that the pairing page started on this page comes before all five: the screen says
// "Opening ..." until the app loads again, or that this browser could not connect.
export function useOpenFromFactory(
  projects: ReadonlyArray<EnvironmentProject>,
  sortedProjects: ReadonlyArray<EnvironmentProject>,
): OpenFromFactory {
  // Read once, when the page arrives: later renders must not see the note come or go. A problem
  // that is on the screen already comes along with its note (problemOnEmptyScreen).
  const [note, setNote] = useState(() => problemOnEmptyScreen ?? readArrivalNote());
  const [outcome, setOutcome] = useState<OpenOutcome | null>(() =>
    problemOnEmptyScreen === null ? null : { kind: "problem" },
  );
  const request = openRequestOf(note);
  const serverRequest = serverRequestOf(note);
  // The note that asks for something: New session's or Open Code's.
  const asking = request?.note ?? serverRequest;
  const pairing = useSyncExternalStore(subscribeToStartedPairing, readStartedPairing);

  // Only the server the note names is looked at, never another one.
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const server = asking === null ? null : findSavedServer(asking, savedServers(catalog));
  const serverId = server?.environmentId ?? null;
  const connection = useEnvironment(serverId)?.connection.phase;
  // "live" means synchronized over the open connection. The "bootstrapped" flag upstream's home
  // page reads is already true with cached data, so it cannot say the project list is current.
  const live = useEnvironmentShellStatus(serverId) === "live";
  const agents = useEnvironmentProviders();
  const [agentsRechecked, setAgentsRechecked] = useState(false);
  const [timeIsUp, setTimeIsUp] = useState(false);

  // Not on a page that followed a pairing. Until the pairing ends, "this browser has not saved
  // that server" is no answer yet, and when it has ended the app loads again.
  const deciding = asking !== null && outcome === null && pairing === null;
  if (deciding) {
    const facts =
      serverId === null
        ? null
        : {
            // The supervisor's "offline" and "blocked": it waits there until something changes.
            cannotConnect:
              connection === "offline" || connection === "error" || connection === "unsupported",
            live,
            projects:
              request === null
                ? // Open Code: the server's projects, most recent first, as upstream sorts them.
                  projectsOfServer(sortedProjects, serverId)
                : projects.filter(
                    (project) =>
                      project.environmentId === serverId &&
                      project.archivedAt == null &&
                      normalizeProjectPathForComparison(project.workspaceRoot) === request.folder,
                  ),
            agentsSettled: agentsRechecked || hasUsableAgent(agents.get(serverId)),
          };
    const input = { serversLoaded: catalog.isReady, server: facts, timeIsUp };
    // For Open Code, a server that answered and has no projects is not a problem. It has its own
    // screen, which says so.
    const answer = request === null ? decideOpenCode(input) : decideOpen(input);
    // The first final answer is kept. Upstream starts a session only once, so the project must
    // not change after it is given, and a problem must not turn back into waiting.
    if (answer.kind !== "waiting") setOutcome(answer);
  }

  useEffect(() => {
    // Not on a page that followed a pairing: the home page that arrives after it asks.
    if (note === null || pairing !== null) return;
    void recheckCodingAgentsOnce(note).then(() => setAgentsRechecked(true));
  }, [note, pairing]);

  useEffect(() => {
    if (!deciding) return;
    const timer = setTimeout(() => setTimeIsUp(true), OPEN_WAIT_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [deciding]);

  // Leaving this page before the answer ends the request, so a later visit to the home page is
  // upstream's own. A reload runs no cleanup, so it still asks again. A ref, not a cleanup that
  // follows `deciding`: that would run too when the answer comes, and forget the project's note
  // before the session opens. A page that waits for a pairing is not deciding: the home page
  // that arrives after the pairing needs the note.
  const stillDeciding = useRef(deciding);
  useEffect(() => {
    stillDeciding.current = deciding;
  });
  useEffect(
    () => () => {
      if (stillDeciding.current) forgetOpenNote();
    },
    [],
  );

  // Runs before upstream's effect that starts the session, because this hook is called first.
  useEffect(() => {
    if (outcome?.kind === "problem" || outcome?.kind === "empty") forgetOpenNote();
    if (outcome?.kind !== "project") return undefined;
    const stopKeeping = keepSessionOnServer(outcome.project);
    // Leaving this page with the project given means the session opened. Until then the note
    // stays, so a reload asks for the same project again instead of opening another one.
    return () => {
      stopKeeping();
      forgetOpenNote();
    };
  }, [outcome]);

  if (pairing?.progress === "failed") {
    return { project: null, screen: <NotConnectedScreen server={pairing.note.server} /> };
  }
  if (pairing !== null) {
    return { project: null, screen: <OpeningScreen name={openingNameOf(pairing.note)} /> };
  }
  if (asking === null) return { project: sortedProjects[0] ?? null, screen: null };
  if (outcome === null) {
    return { project: null, screen: <OpeningScreen name={openingNameOf(asking)} /> };
  }
  if (outcome.kind === "project") return { project: outcome.project, screen: null };
  const openAnyway = () => {
    forgetOpenNote();
    setNote(null);
    setOutcome(null);
  };
  if (outcome.kind === "empty") {
    return {
      project: null,
      screen: <NoProjectsScreen server={asking.server} onOpenAnyway={openAnyway} />,
    };
  }
  return {
    project: null,
    screen: (
      <ProblemScreen
        title={request?.title ?? null}
        server={asking.server}
        onOpenAnyway={openAnyway}
      />
    ),
  };
}

// Stands in front of upstream's empty screen, which shows when this browser has saved no server
// at all. With a note from Factory that is not the whole story: the pairing may still run, it may
// have failed, or the project the person asked for cannot open. `otherwise` is upstream's empty
// screen.
export function OpenFromFactoryCheck({ otherwise }: { readonly otherwise: ReactNode }) {
  const [note, setNote] = useState(readArrivalNote);
  const [problemShown, setProblemShown] = useState(false);
  const request = openRequestOf(note);
  const pairing = useSyncExternalStore(subscribeToStartedPairing, readStartedPairing);
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  // The server can be saved a moment before this screen gives way to the home page proper.
  const saved = note !== null && isServerSavedAt(note.host, savedServers(catalog));
  // This browser has not saved the server, and no pairing is on its way to save it. Kept once
  // seen: a problem must not turn back when a server is saved later.
  if (!problemShown && request !== null && !saved && pairing === null) setProblemShown(true);

  useEffect(() => {
    if (!problemShown || note === null) return undefined;
    forgetOpenNote();
    handOverProblem(note);
    return () => handOverProblem(null);
  }, [problemShown, note]);

  if (pairing?.progress === "failed") return <NotConnectedScreen server={pairing.note.server} />;
  if (pairing !== null) return <OpeningScreen name={openingNameOf(pairing.note)} />;
  if (request !== null && problemShown) {
    return (
      <ProblemScreen
        title={request.title}
        server={request.note.server}
        onOpenAnyway={() => {
          forgetOpenNote();
          setNote(null);
          setProblemShown(false);
        }}
      />
    );
  }
  if (note !== null && saved) return <OpeningScreen name={openingNameOf(note)} />;
  return otherwise;
}

// Keeps the session that is about to open on the server the person picked in Factory.
//
// Upstream's "Automatically balance load" switch moves a new session to the machine with the most
// free CPU and memory, unless its machine was picked by hand. So the session is marked as picked
// by hand. The mark must be there while upstream opens the session: set any later, it makes
// upstream skip the workspace mode that the repo's t3.json asks for (lib/draftWorkspaceDefaults.ts).
// Returns how to stop.
function keepSessionOnServer(project: EnvironmentProject): () => void {
  const markNewSessions = () => {
    const { draftThreadsByThreadKey, getComposerDraft, setDraftThreadContext } =
      useComposerDraftStore.getState();
    for (const [key, session] of Object.entries(draftThreadsByThreadKey)) {
      const draftId = DraftId.make(key);
      if (
        session.environmentId !== project.environmentId ||
        session.projectId !== project.id ||
        session.environmentSelection === "manual" ||
        session.promotedTo != null ||
        // Upstream opens a new session empty. One with text in it is older, and stays as it was.
        composerDraftHasUserContent(getComposerDraft(draftId))
      ) {
        continue;
      }
      setDraftThreadContext(draftId, {
        environmentSelection: "manual",
        loadBalancedEnvironmentId: null,
      });
    }
  };
  // Upstream can open an empty session again without writing to the store, so one that is there
  // already is marked now.
  markNewSessions();
  return useComposerDraftStore.subscribe(markNewSessions);
}

// Whether a new session would have a coding agent to send to. This is the message box's own rule
// (components/ChatView.logic.ts): without one it says to set an agent up, and sending is off.
function hasUsableAgent(agents: ReadonlyArray<ServerProvider> | null | undefined): boolean {
  return resolveSelectableProviderInstance(agents ?? [], undefined) !== undefined;
}

// React can run an effect twice, and a note asks only once.
let recheck: { readonly noteAt: number; readonly ended: Promise<void> } | null = null;

// Resolves when the server has looked at its coding agents again, or when that did not work out.
function recheckCodingAgentsOnce(note: OpenNote): Promise<void> {
  if (recheck?.noteAt !== note.at) recheck = { noteAt: note.at, ended: recheckCodingAgents(note) };
  return recheck.ended;
}

// Factory signs coding agents in on the server, and the server looks at them only now and then.
// Asking it to look again makes a session that opens right after a sign-in see them. This runs
// apart from the page, because upstream's home page can leave before the server is connected.
async function recheckCodingAgents(note: OpenNote): Promise<void> {
  try {
    const serversLoaded = await waitForAtomValue({
      registry: appAtomRegistry,
      atom: environmentCatalog.catalogValueAtom,
      predicate: (catalog) => catalog.isReady,
      timeoutMs: OPEN_WAIT_LIMIT_MS,
    });
    if (!serversLoaded) return;
    const server = findSavedServer(
      note,
      savedServers(appAtomRegistry.get(environmentCatalog.catalogValueAtom)),
    );
    if (server === null) return;
    // The call travels over the server's connection, so it waits for one.
    const connected = await waitForAtomValue({
      registry: appAtomRegistry,
      atom: environmentPresentations.connectionPhaseAtom(server.environmentId),
      predicate: (phase) => phase === "connected",
      timeoutMs: OPEN_WAIT_LIMIT_MS,
    });
    if (!connected) return;
    // The same call as upstream's Welcome page (components/onboarding/WelcomePage.tsx).
    const answer = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.refreshProviders,
      { environmentId: server.environmentId, input: {} },
      { reportFailure: false },
    );
    if (answer._tag !== "Success" || !hasUsableAgent(answer.value.providers)) return;
    // The app's own list of agents does not come from this answer. The server sends it apart, a
    // moment later, and the session must not open before the list shows the agent too.
    await waitForAtomValue({
      registry: appAtomRegistry,
      atom: serverEnvironment.providersValueAtom(server.environmentId),
      predicate: hasUsableAgent,
      timeoutMs: AGENTS_LISTED_GRACE_MS,
    });
  } catch {
    // The re-check is a courtesy. The session opens without it.
  }
}

// The frame of upstream's own home screens (routes/_chat.index.tsx), so these look like the app.
function HomeScreen({ children }: { readonly children: ReactNode }) {
  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, "Home")}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <Empty className="flex-1">
        <EmptyHeader className="max-w-md">{children}</EmptyHeader>
      </Empty>
    </SidebarInset>
  );
}

function OpeningScreen({ name }: { readonly name: string }) {
  return (
    <HomeScreen>
      <EmptyDescription role="status">Opening {name}…</EmptyDescription>
    </HomeScreen>
  );
}

// `title` is the project that New session asked for, or null for Open Code, which asks for none.
function ProblemScreen({
  title,
  server,
  onOpenAnyway,
}: {
  readonly title: string | null;
  readonly server: string;
  readonly onOpenAnyway: () => void;
}) {
  return (
    <HomeScreen>
      <EmptyTitle>{problemTitle(title, server)}</EmptyTitle>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {/* A plain link, not the router's: Factory is outside this app. */}
        <Button size="sm" render={<a href={FACTORY_SERVERS_URL} />}>
          Open Servers in Factory
        </Button>
        <Button size="sm" variant="ghost" onClick={onOpenAnyway}>
          Open T3 Code anyway
        </Button>
      </div>
    </HomeScreen>
  );
}

// Open Code on a server that answered and has no projects. In Factory, projects are added on the
// server's card.
function NoProjectsScreen({
  server,
  onOpenAnyway,
}: {
  readonly server: string;
  readonly onOpenAnyway: () => void;
}) {
  return (
    <HomeScreen>
      <EmptyTitle>{server} has no projects yet.</EmptyTitle>
      <EmptyDescription>
        Add a GitHub repo on its card in Factory. When its clone is done, press New session there.
      </EmptyDescription>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {/* A plain link, not the router's: Factory is outside this app. */}
        <Button size="sm" render={<a href={FACTORY_SERVERS_URL} />}>
          Open Servers in Factory
        </Button>
        <Button size="sm" variant="ghost" onClick={onOpenAnyway}>
          Open T3 Code anyway
        </Button>
      </div>
    </HomeScreen>
  );
}

// The pairing page's failure, for when upstream's router has left that page before the pairing
// failed.
function NotConnectedScreen({ server }: { readonly server: string }) {
  return (
    <HomeScreen>
      <EmptyTitle>Could not connect this browser to {server}.</EmptyTitle>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {/* A plain link, not the router's: Factory is outside this app. */}
        <Button size="sm" render={<a href={FACTORY_SERVERS_URL} />}>
          Open Servers in Factory
        </Button>
      </div>
    </HomeScreen>
  );
}
