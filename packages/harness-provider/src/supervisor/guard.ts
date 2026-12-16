/**
 * The metadata guard: an nftables table, loaded at every boot by the startup script, that keeps
 * the agent user (runners, the harness and its sign-in) away from the metadata server. The
 * supervisor starts no runner while it is missing.
 */
import type { Exec } from "./units.ts";

export const GUARD_TABLE = "factory_guard";

export async function guardInPlace(exec: Exec): Promise<boolean> {
  const result = await exec("nft", ["list", "table", "inet", GUARD_TABLE]);
  return result.code === 0;
}
