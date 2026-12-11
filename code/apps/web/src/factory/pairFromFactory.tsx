// Lets a pairing that Factory started finish without a question.
//
// Upstream's pairing page asks "Add this backend?" because a pairing link can come from anyone.
// A link that Factory just opened needs no question: the note Factory left (openNote.ts) shows
// that the person asked for this server moments ago, in this tab. So the page presses
// "Add backend" by itself, once. Without such a note the page is upstream's own, question and all.
//
// The press takes the token out of the address. After a press by hand, upstream's router sees that
// and leaves this page for the home page at once. This page's own press comes before the router
// listens, so the page normally stays until the pairing has ended. Upstream does not promise that,
// so the pairing is followed from outside the page, and the home page (openFromFactory.tsx) can
// also show "Opening ..." while the pairing runs, and say so when it failed.

import {
  type ReactNode,
  useEffectEvent,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";

import { Button, type ButtonVariant } from "../components/ui/button";
import { StandalonePage, StandalonePageHeader } from "../components/ui/standalone-page";
import {
  endPairing,
  FACTORY_SERVERS_URL,
  markOpenNoteUsedForPairing,
  type OpenNote,
  PAIRING_SAVED_GRACE_MS,
  readPairingNote,
  readStartedPairing,
  startPairing,
  subscribeToStartedPairing,
} from "./openNote";
import { waitForServerSavedAt } from "./savedServers";

// The pairing page's own steps (components/auth/PairingRouteSurface.tsx).
type PairingStatus = "confirm" | "pairing" | "paired" | "error";

// `origin` is the address the link pairs with, `status` is the page's step, and `addBackend` is
// what its "Add backend" button does. Returns what to show in place of the page, or null to leave
// the page as it is.
export function usePairFromFactory(
  origin: string | null,
  status: PairingStatus,
  addBackend: () => unknown,
): ReactNode {
  // Read once: the press below marks the note as used, and it must still count as this page's.
  const [note] = useState(() => (origin === null ? null : readPairingNote(origin)));
  const started = useSyncExternalStore(subscribeToStartedPairing, readStartedPairing);
  // Only a pairing this page pressed by itself is Factory's. Any other one stays upstream's.
  const pressedByItself = note !== null && started?.note.at === note.at;

  const press = useEffectEvent((pressedFor: OpenNote) => {
    void followPairing(pressedFor, addBackend);
  });

  // Before the first paint, so the question never shows for a pairing that needs none.
  useLayoutEffect(() => {
    // The mark comes before the press, so a reload or a second link never presses again.
    if (note !== null && markOpenNoteUsedForPairing(note)) press(note);
  }, [note]);

  if (note === null || !pressedByItself) return null;
  if (started?.progress !== "failed") {
    // Upstream's page says "Pairing failed" before followPairing has worked out how this pairing
    // counts. This browser may have saved the server before: then the app loads again and opens
    // it anyway. So a failure is said only when followPairing says it.
    if (status !== "error") return null;
    return (
      <StandalonePage>
        <StandalonePageHeader
          title={`Opening ${note.title?.trim() || note.server}…`}
          description={null}
        />
      </StandalonePage>
    );
  }
  return (
    <StandalonePage>
      <StandalonePageHeader
        title={`Could not connect this browser to ${note.server}.`}
        description={null}
      />
      <div className="mt-6 flex flex-wrap gap-2">
        <BackToServersButton variant="default" />
      </div>
    </StandalonePage>
  );
}

// A way back to Factory's Servers page, where pairing links come from. The failure screen above
// shows it. So does upstream's own question "Add this backend?", which a person sees when Factory's
// note is missing: storage is blocked, or the link is old or was used before. Outlined there, next
// to upstream's Cancel.
export function BackToServersButton({ variant = "outline" }: { variant?: ButtonVariant }) {
  return (
    // A plain link, not the router's: Factory is outside this app.
    <Button size="sm" variant={variant} render={<a href={FACTORY_SERVERS_URL} />}>
      Open Servers in Factory
    </Button>
  );
}

// Presses "Add backend" and follows the pairing to its end. This runs apart from the page,
// because upstream's router can leave the page while the pairing runs.
async function followPairing(note: OpenNote, addBackend: () => unknown): Promise<void> {
  // Before the press: the press can open the home page, which must find the pairing running.
  startPairing(note);
  try {
    await addBackend();
  } catch {
    // The check below finds a pairing that failed, however it failed.
  }
  // Upstream's handler does not say how the pairing ended. A pairing that worked saved the
  // server, and this browser's list of saved servers can take a moment to show it.
  endPairing(note, await waitForServerSavedAt(note.host, PAIRING_SAVED_GRACE_MS));
  const ended = readStartedPairing();
  if (ended?.note.at !== note.at || ended.progress !== "connected") return;
  // A pairing that worked loads the app again at its home, whichever page shows now. Replacing
  // the page keeps Back from returning to the used link. The home page that arrives then starts
  // with nothing left over from before the pairing, such as the old connection of a server that
  // this browser had saved already.
  window.location.replace(import.meta.env.BASE_URL);
}
