// Where a session's runner runs (D131): its host, a sandbox or a machine. A session keeps its host
// for its whole life. Types and pure helpers only, so the browser can use them too.

/** A session's host: its own sandbox, or the machine with this machineId. */
export type HostRef = { kind: "sandbox" } | { kind: "machine"; machineId: string };

/** The host a chat turn's input names. Input without one is a sandbox, as before machines. */
export function hostOf(input: { host?: HostRef }): HostRef {
  return input.host ?? { kind: "sandbox" };
}
