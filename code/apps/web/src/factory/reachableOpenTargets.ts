// Which of the ways a server offers to open its files over SSH a browser can use.
//
// Upstream's server offers "open over SSH" targets: its Tailscale name, and its name on the local
// network (<name>.local). The Open button then sends VS Code to the first one. A Factory server
// runs in Google Cloud, so its .local name only works inside the server's own network, and VS Code
// fails to connect. A Tailscale name still works for a person who set Tailscale up. Without any
// target, upstream says that there is no SSH route to the server.
//
// No React and no app imports, so this can be tested alone.

// The kinds of target that no person's computer can reach on a server in Google Cloud.
const UNREACHABLE_KINDS: ReadonlySet<string> = new Set(["mdns"]);

export function reachableOpenTargets<Target extends { readonly kind: string }>(
  targets: ReadonlyArray<Target> | undefined,
): ReadonlyArray<Target> | undefined {
  return targets?.filter((target) => !UNREACHABLE_KINDS.has(target.kind));
}
