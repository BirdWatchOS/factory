/**
 * The public entry of the harness provider. Everything here is generic: no harness's own types
 * appear, and importing it loads no harness SDK. The app uses the event types, the Redis layout,
 * and the runner's files, which it writes into each session's sandbox.
 */
export type * from "./generic/types.ts";
export {
  APPEND_SCRIPT,
  BEAT_EVERY_MS,
  BEAT_TTL_SECONDS,
  DONE_TTL_SECONDS,
  FINISH_SCRIPT,
  STOP_TTL_SECONDS,
  TURN_LOCK_TTL_SECONDS,
  chatKeys,
  eventsFromEntries,
} from "./generic/keys.ts";
export {
  CLAUDE_AGENT_SDK_VERSION,
  RUNNER_ENTRY,
  RUNNER_FILES,
  RUNNER_VERSION,
} from "./runner/files.generated.ts";
