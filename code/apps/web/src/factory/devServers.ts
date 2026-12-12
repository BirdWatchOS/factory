// Keeps this computer's browser from opening a dev server that runs on a server.
//
// When an agent starts a dev server on a server, upstream lists it in the session's Servers list
// at an address like localhost:5173, which is the server's own localhost. A plain click shows it
// in the browser panel through the server's own browser, so that works. But a Cmd-click or a
// middle click there, and the panel's "Open in browser", hand the address to this computer's
// browser, which then opens this computer's localhost: an error, or some other app. A Factory
// server lets in only its web ports, so this computer has no way to reach that dev server yet.
// The person is told so instead.

import type { EnvironmentId } from "@t3tools/contracts";
import { isLoopbackHost } from "@t3tools/shared/preview";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { isElectron } from "../env";
import { readPreparedConnection } from "../state/session";

function urlOf(address: string): URL | null {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

// True when `url` is the server's own localhost and this computer's browser would open its own
// instead. The person is then told why, and the caller opens nothing.
export function refuseServerLocalhost(environmentId: EnvironmentId, url: string): boolean {
  // The desktop app has its own rules for this: tunnels and port forwards.
  if (isElectron) return false;
  const target = urlOf(url);
  if (target === null || !isLoopbackHost(target.hostname)) return false;
  // A server that runs on this computer shares its localhost.
  const server = urlOf(readPreparedConnection(environmentId)?.httpBaseUrl ?? "");
  if (server !== null && isLoopbackHost(server.hostname)) return false;
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: "Cannot open in your browser",
      description: `${target.host} runs on the server, not on this computer. The browser panel here can show it.`,
    }),
  );
  return true;
}
