// A machine's keys (docs/design/17-harness-machines.md, security). Each machine's secret is derived
// from MACHINE_ROOT_SECRET, its machineId and its secret version, and never stored. Its req key
// signs what the server sends, rep checks what the supervisor sends, and seal encrypts the model
// provider's API key inside a run order.
import { deriveMachineSecret, machineKeyset } from "@birdwatch/factory-harness-provider/machine";

import type { MachineRecord } from "./provider";

export interface MachineKeys {
  /** The machine's own secret (32 bytes). It goes to the machine only inside the bootstrap. */
  secret: Buffer;
  req: Buffer;
  rep: Buffer;
  seal: Buffer;
}

/** The keys of the machine's current secret version. Throws when MACHINE_ROOT_SECRET is not set. */
export function keysFor(machine: Pick<MachineRecord, "machineId" | "secretVersion">): MachineKeys {
  const root = process.env.MACHINE_ROOT_SECRET;
  if (!root) throw new Error("MACHINE_ROOT_SECRET is not set.");
  const secret = deriveMachineSecret(root, machine.machineId, machine.secretVersion);
  return { secret, ...machineKeyset(secret) };
}
