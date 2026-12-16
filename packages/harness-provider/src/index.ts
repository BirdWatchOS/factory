/**
 * The public entry of the harness provider. Importing it loads no harness SDK and no node:
 * module, so the browser can use it. The web app uses the event types, the Redis layout, the list
 * of harnesses with their models and auth methods, and the runner's files, which go to each session's host. The machine protocol is in the server-only
 * entry `@birdwatch/factory-harness-provider/machine`.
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
export { CLAUDE_CODE, HARNESSES, isKnownModel, type HarnessInfo } from "./claude-code/info.ts";
export {
  CLAUDE_AGENT_SDK_VERSION,
  RUNNER_ENTRY,
  RUNNER_FILES,
  RUNNER_VERSION,
} from "./runner/files.generated.ts";
