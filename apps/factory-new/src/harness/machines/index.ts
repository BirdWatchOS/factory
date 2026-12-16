// The machine provider this server uses: Google Cloud, made on first use from the server settings.
// Server only. Design: docs/design/17-harness-machines.md.
import { machineSettings, missingMachineConfig } from "./config";
import { createGoogleCloudProvider } from "./google-cloud";
import type { MachineProvider } from "./provider";

export { missingMachineConfig } from "./config";

let provider: MachineProvider | undefined;

/** The machine provider. Throws, naming the missing settings, when machines are not set up. */
export function machineProvider(): MachineProvider {
  if (provider) return provider;
  const missing = missingMachineConfig();
  if (missing.length > 0) {
    throw new Error(
      `Machines are not set up on this server. Missing settings: ${missing.join(", ")}.`,
    );
  }
  provider = createGoogleCloudProvider(machineSettings());
  return provider;
}
