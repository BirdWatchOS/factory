/**
 * The interface each harness folder implements. It is internal: index.ts does not export it.
 *
 * The runner (src/runner/) owns what is the same for every harness: the heartbeat, the stop
 * key, writing events to Redis in order, and ending the turn. A provider runs one turn with its
 * harness and turns the harness's messages into events.
 */
import type { HarnessError, HarnessEventBody, ProviderId, TurnInput, Usage } from "./types.ts";

export interface TurnContext {
  input: TurnInput;
  /** Whether the conversation already exists on the sandbox's disk (resume) or is new. The runner decides. */
  open: "new" | "resume";
  /** Aborted when a person stops the turn or the runner is told to quit. */
  signal: AbortSignal;
  /** Queues an event. The runner writes events in the order they are emitted. */
  emit(event: HarnessEventBody): void;
  /** A line for the runner's private log. Never put in events. */
  log(line: string): void;
  /** A task run's token for the board's MCP server, only when input.board is set. */
  boardToken?: string;
}

export interface TurnResult {
  outcome: "completed" | "interrupted" | "failed";
  finalText?: string;
  usage?: Usage;
  error?: HarnessError;
}

export interface Provider {
  readonly id: ProviderId;
  runTurn(ctx: TurnContext): Promise<TurnResult>;
  /** Does the conversation exist on disk? */
  hasConversation(conversationId: string): Promise<boolean>;
}
