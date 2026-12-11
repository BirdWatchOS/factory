// Removes servers that were deleted in Factory from this browser's saved servers.
//
// Deleting a server in Factory does not reach this app. The browser would keep the server, the
// sessions it saved from it, and a banner that says it is offline. A new server often gets the
// same name, so the list would show two servers of one name, one of them always offline. So
// Factory's Delete leaves a note in this browser, and each page load of this app removes the
// servers it names (the note's rules are in forgetOtherPerson.ts). A browser that has no note, such
// as another computer, removes it in Settings, Environments, "Remove from this device…".

import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";

import { environmentCatalog } from "../connection/catalog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { waitForAtomValue } from "../state/waitForAtomValue";
import {
  DELETED_SERVERS_KEY,
  parseDeletedServers,
  remainingDeletedServers,
  savedServersToForget,
} from "./forgetOtherPerson";
import { savedServers } from "./savedServers";

// How long the page waits for this browser's list of saved servers. It loads from the browser's
// own storage, so this is only a limit for a browser in trouble. The notes then wait for the
// next page load.
const SAVED_SERVERS_WAIT_MS = 30_000;

// A browser that blocks storage throws on every touch. It has no notes then.
function readNotes(): string | null {
  try {
    return localStorage.getItem(DELETED_SERVERS_KEY);
  } catch {
    return null;
  }
}

// Removes the saved servers that Factory's notes name, then drops those notes. Called once, as
// the app starts. The list it reads is the one this browser loaded, before any pairing on this
// page: a new server that later gets a deleted server's address is never in it.
export async function forgetDeletedServers(): Promise<void> {
  const deleted = parseDeletedServers(readNotes());
  if (deleted.length === 0) return;
  const loaded = await waitForAtomValue({
    registry: appAtomRegistry,
    atom: environmentCatalog.catalogValueAtom,
    predicate: (catalog) => catalog.isReady,
    timeoutMs: SAVED_SERVERS_WAIT_MS,
  });
  const catalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
  if (!loaded || !catalog.isReady) return;
  for (const server of savedServersToForget(deleted, savedServers(catalog))) {
    // Removing works on a server that is gone: it only changes this browser's list.
    await runAtomCommand(appAtomRegistry, environmentCatalog.remove, server.environmentId, {
      reportFailure: false,
    });
  }
  try {
    const left = remainingDeletedServers(readNotes(), deleted);
    if (left === null) localStorage.removeItem(DELETED_SERVERS_KEY);
    else localStorage.setItem(DELETED_SERVERS_KEY, left);
  } catch {
    // The notes stay, and name no saved server on the next load.
  }
}
