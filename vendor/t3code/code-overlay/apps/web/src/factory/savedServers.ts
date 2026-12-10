// This browser's saved servers, in the shape the note's rules read them (openNote.ts).

import { connectionRoutes, routeHttpBaseUrl } from "@t3tools/client-runtime/connection";
import type { EnvironmentCatalogState } from "@t3tools/client-runtime/state/connections";

import { environmentCatalog } from "../connection/catalog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { waitForAtomValue } from "../state/waitForAtomValue";
import { isServerSavedAt } from "./openNote";

// Each saved server with the addresses it is reached at.
export function savedServers(catalog: EnvironmentCatalogState) {
  return Array.from(catalog.entries, ([environmentId, entry]) => ({
    environmentId,
    addresses: connectionRoutes(entry).flatMap((route) => routeHttpBaseUrl(route) ?? []),
  }));
}

// Resolves true once a saved server is reached at `host`, or false when `timeoutMs` pass first.
export function waitForServerSavedAt(host: string, timeoutMs: number): Promise<boolean> {
  return waitForAtomValue({
    registry: appAtomRegistry,
    atom: environmentCatalog.catalogValueAtom,
    predicate: (catalog) => catalog.isReady && isServerSavedAt(host, savedServers(catalog)),
    timeoutMs,
  });
}
