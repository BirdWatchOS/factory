// One of your own code servers as a card: its name, status and size, with Open Code, Start and
// the menu (Stop, Refresh, Delete). Under them, while the server is Ready, its sign-ins and its
// projects, read from the server itself: when the card appears, when the window gets focus, and
// on a timer while a sign-in or a clone is under way or T3 Code has not given its project list.
// A server that is not Ready shows its progress line instead, and one that does not answer a few
// reads in a row says so.
// Open Code and New session pair this browser with the server, leave a note for T3 Code in the
// tab's sessionStorage, and go to T3 Code's pairing page: a full page load.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SettingsGroup } from "@birdwatch/factory-ui/src/vendor/t3code/components/settings/SettingsGroup";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useNowMinute } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowMinute";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { SquareArrowOutUpRightIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { errorText } from "~/lib/board";

import { AddProjectDialog } from "./add-project-dialog";
import {
  agentSignedIn,
  CARD_TEXT,
  OPEN_NOTE_KEY,
  openNote,
  pairUrl,
  serverActions,
  type ServerCardView,
  serverCardView,
  sizeText,
} from "./code-servers";
import { usePairServer, useStartSignIn } from "./mutations";
import {
  type AccountKind,
  type CodeServerRow,
  type ServerProject,
  type ServerState,
  useServerState,
} from "./queries";
import { ServerProjects } from "./server-projects";
import { ServerSignIns } from "./server-sign-ins";
import { ServerButtons, type ServerRowActions, StatusChip } from "./servers-table";
import { SignInDialog } from "./sign-in-dialog";
import { SignInFirstDialog } from "./sign-in-first-dialog";

/** What a pairing on a card is for: T3 Code as it is, or a session in one project. */
type OpenTarget = ServerProject | null;

/** How long the card waits for T3 Code's page before its buttons work again. */
const LEAVE_LIMIT_MS = 10_000;

/** One line in place of the sign-ins and projects. */
function CardNote({
  children,
  error = false,
  busy = false,
}: {
  children: string;
  /** The server's own error line. */
  error?: boolean;
  /** Something is under way: a spinner before the words. */
  busy?: boolean;
}) {
  return (
    <p
      className={cn(
        "flex items-center gap-2 px-3 py-3 text-xs sm:px-4",
        error ? "text-destructive-foreground" : "text-muted-foreground",
      )}
      role={busy ? "status" : undefined}
    >
      {busy ? <Spinner aria-hidden="true" className="shrink-0" size="xs" tone="muted" /> : null}
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

/** A Ready server's sign-ins and projects, with the dialogs they open. */
function SignInsAndProjects({
  server,
  state,
  pairing,
  openingPath,
  onOpen,
}: {
  server: CodeServerRow;
  state: ServerState;
  /** A pairing is under way on this card. */
  pairing: boolean;
  /** The folder of the project that pairing is for. Null when there is none. */
  openingPath: string | null;
  /** Pairs with the server and opens the project in T3 Code. */
  onOpen: (project: ServerProject) => void;
}) {
  const start = useStartSignIn();
  // The account the sign-in dialog is open for.
  const [signingIn, setSigningIn] = useState<AccountKind | null>(null);
  const [adding, setAdding] = useState(false);
  // The GitHub sign-in was opened from Add project, which opens again when the sign-in closes.
  const [addAfterSignIn, setAddAfterSignIn] = useState(false);
  // The project New session was pressed for while no coding agent was signed in. It opens when
  // the sign-in that the person then picks is done.
  const [sessionFor, setSessionFor] = useState<ServerProject | null>(null);

  const signIn = (kind: AccountKind) => {
    start.reset();
    setSigningIn(kind);
    // A sign-in that waits keeps its link and its code: Continue shows them again.
    if (state.accounts[kind].status !== "pending") start.mutate({ id: server.id, kind });
  };

  const closeSignIn = () => {
    setSigningIn(null);
    if (addAfterSignIn) {
      setAddAfterSignIn(false);
      setAdding(true);
    }
    if (sessionFor) {
      setSessionFor(null);
      // Only the sign-in this dialog was for: Cancel opens nothing, even when another coding
      // agent was signed in meanwhile.
      if (signingIn && state.accounts[signingIn].status === "signed_in") onOpen(sessionFor);
    }
  };

  return (
    <>
      <ServerSignIns accounts={state.accounts} onSignIn={signIn} server={server} />
      <ServerProjects
        onAdd={() => setAdding(true)}
        onNewSession={(project) => {
          // A session needs a coding agent. Without one, the person is asked to sign in first.
          if (agentSignedIn(state)) onOpen(project);
          else setSessionFor(project);
        }}
        openingPath={openingPath}
        pairing={pairing}
        server={server}
        state={state}
      />
      <SignInDialog
        account={signingIn ? state.accounts[signingIn] : null}
        kind={signingIn}
        onClose={closeSignIn}
        onStart={() => {
          if (signingIn) start.mutate({ id: server.id, kind: signingIn });
        }}
        server={server}
        startError={start.isError ? errorText(start.error) : null}
        starting={start.isPending}
      />
      <AddProjectDialog
        onOpenChange={setAdding}
        onSignIn={() => {
          setAdding(false);
          setAddAfterSignIn(true);
          signIn("github");
        }}
        open={adding}
        server={server}
        state={state}
      />
      <SignInFirstDialog
        onOpenAnyway={() => {
          setSessionFor(null);
          if (sessionFor) onOpen(sessionFor);
        }}
        onOpenChange={(open) => {
          if (!open) setSessionFor(null);
        }}
        onSignIn={signIn}
        open={sessionFor !== null && signingIn === null}
      />
    </>
  );
}

/** What the card shows under its name, button row and size. */
function CardBody({
  server,
  view,
  checking,
  pairing,
  openingPath,
  onRetry,
  onOpen,
}: {
  server: CodeServerRow;
  view: ServerCardView;
  /** The server's state is being read. */
  checking: boolean;
  pairing: boolean;
  openingPath: string | null;
  /** Reads the server's state again, and checks its machine with Google Cloud. */
  onRetry: () => void;
  onOpen: (project: ServerProject) => void;
}) {
  switch (view.kind) {
    case "message":
      return view.text ? <CardNote error={view.error}>{view.text}</CardNote> : null;
    case "checking":
      return <CardNote busy>{CARD_TEXT.checking}</CardNote>;
    case "updating":
      return <CardNote busy>{CARD_TEXT.updating}</CardNote>;
    case "old":
      return <CardNote>{CARD_TEXT.old}</CardNote>;
    case "unreachable":
      return (
        <div className="flex items-center justify-between pe-3 sm:pe-4">
          <CardNote>{CARD_TEXT.unreachable}</CardNote>
          <Button
            aria-label={`Try again: check ${server.name}`}
            disabled={checking}
            onClick={onRetry}
            size="compact"
            variant="outline"
          >
            {checking ? <Spinner /> : null}
            Try again
          </Button>
        </div>
      );
    case "ok":
      return (
        <SignInsAndProjects
          onOpen={onOpen}
          openingPath={openingPath}
          pairing={pairing}
          server={server}
          state={view.state}
        />
      );
  }
}

export function ServerCard({
  server,
  actions,
}: {
  server: CodeServerRow;
  actions: ServerRowActions;
}) {
  // The card's clock, to the minute: "Ready for less than 10 minutes" is measured against it.
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const read = useServerState(server, now);
  const pair = usePairServer();
  // What the pairing under way is for.
  const [target, setTarget] = useState<OpenTarget>(null);
  const view = serverCardView(server, { data: read.data, failed: read.isError }, now);
  // A pairing that worked loads T3 Code's page. The card stays busy until this page is gone.
  const { isSuccess: leaving, reset } = pair;
  const pairing = pair.isPending || leaving;

  useEffect(() => {
    if (!leaving) return;
    // This page can stay after all (the load was stopped), or come back as it was (Back).
    const free = () => reset();
    window.addEventListener("pageshow", free);
    const limit = window.setTimeout(free, LEAVE_LIMIT_MS);
    return () => {
      window.removeEventListener("pageshow", free);
      window.clearTimeout(limit);
    };
  }, [leaving, reset]);

  // Always the newest one: a dialog that is still closing calls what it was given before, when no
  // pairing was under way yet.
  const open = useStableCallback((project: OpenTarget) => {
    if (pairing) return;
    setTarget(project);
    pair.mutate(
      { id: server.id },
      {
        // A failed pairing toasts, and the person stays on this page.
        onSuccess: (paired) => {
          const note = openNote({
            host: paired.host,
            environmentId: read.data?.state?.environmentId ?? null,
            server: server.name,
            project,
            now: Date.now(),
          });
          try {
            window.sessionStorage.setItem(OPEN_NOTE_KEY, note);
          } catch {
            // Storage can be blocked or full. T3 Code then pairs as it does without a note: the
            // person confirms the server there, and opens the project by hand.
          }
          window.location.assign(pairUrl(paired));
        },
      },
    );
  });

  return (
    <li>
      <SettingsGroup>
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-3 py-3 sm:px-4">
          {/* The base width makes the buttons fold under the name in a narrow window. */}
          <div className="min-w-0 flex-1 basis-40 space-y-1">
            <div className="flex min-h-7 min-w-0 items-center gap-2">
              <h3 className="truncate font-medium text-foreground text-sm">{server.name}</h3>
              <StatusChip server={server} />
            </div>
            <p className="text-muted-foreground text-xs">
              {sizeText(server.machineType, server.diskGb)} · {server.zone} · {server.cloudAccount}
            </p>
          </div>
          <ServerButtons actions={actions} server={server}>
            {serverActions(server).open ? (
              <Button
                aria-label={`Open Code on ${server.name}`}
                disabled={pairing}
                onClick={() => open(null)}
                size="compact"
                variant="outline"
              >
                {pairing && target === null ? (
                  <Spinner />
                ) : (
                  <SquareArrowOutUpRightIcon aria-hidden="true" />
                )}
                Open Code
              </Button>
            ) : null}
          </ServerButtons>
        </div>
        <CardBody
          checking={read.isFetching || actions.refreshingId === server.id}
          onOpen={open}
          onRetry={() => {
            // The machine can be off without Factory knowing: only Google Cloud says so.
            actions.onRefresh(server);
            void read.refetch();
          }}
          openingPath={pairing ? (target?.path ?? null) : null}
          pairing={pairing}
          server={server}
          view={view}
        />
      </SettingsGroup>
    </li>
  );
}
