/**
 * The public types of the harness provider.
 *
 * A harness is a coding agent's own program, such as Claude Code. Nothing here names one
 * harness's own types: Claude Code is the first provider behind these types, and others (such
 * as Codex) come later without changing them.
 *
 * The flow: each chat session has its own sandbox. For each turn, the app starts a runner in
 * that sandbox. The runner runs the turn with the harness and writes every event to the
 * session's Redis stream (see keys.ts). A workflow outside the sandbox watches the runner's
 * heartbeat and starts it again when it stops before the turn ends.
 */

/** Which harness runs the work. Each one has its own folder in this package. */
export type ProviderId = "claude-code";

export type ToolKind = "command" | "file_change" | "read" | "web" | "mcp" | "subagent" | "other";

/** Text cut to a size limit. truncated says whether it was cut. */
export interface Preview {
  text: string;
  truncated: boolean;
}

/** One piece of a turn: a message from the harness, or one tool call. Previews are at most 4 KiB. */
export type Item =
  | { id: string; kind: "message"; text: string }
  | {
      id: string;
      kind: "tool";
      tool: ToolKind;
      /** The harness's own tool name, unchanged. */
      name: string;
      input: Preview;
      status: "running" | "done" | "failed" | "denied" | "interrupted";
      output?: Preview;
    };

/** Running totals for the whole session, not for one turn. inputTokens does not include cache reads. */
export interface Usage {
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  /** Absent when the harness reports no cost. */
  costUsd?: number;
}

/** What the runner is asked to do. The app passes it to the runner as JSON in the FACTORY_TURN env variable. */
export interface TurnInput {
  sessionId: string;
  turnId: string;
  /** 1 for the first runner start of this turn; the workflow adds 1 for each restart. */
  attempt: number;
  /** The person's message. */
  text: string;
  /** The harness conversation to start or resume. Equals sessionId in v1. */
  conversationId: string;
  /** Absolute working directory in the sandbox. */
  cwd: string;
  model?: string;
}

export interface HarnessError {
  code: "auth" | "rate_limit" | "api" | "startup" | "conversation_missing" | "unknown";
  /** Never holds the harness's stderr, which may contain private text. */
  message: string;
}

/** lost: the runner stopped before the turn ended and was not started again. */
export type TurnOutcome = "completed" | "interrupted" | "failed" | "lost";

interface EventBase {
  v: 1;
  /** 1, 2, 3, ... per session. The Redis stream entry ID is `<seq>-0`; readers set it from the ID. */
  seq: number;
  /** ISO time. */
  at: string;
  sessionId: string;
}

/** One entry in a session's event stream. It is stored as JSON without seq. */
export type HarnessEvent = EventBase &
  (
    | {
        /** The person sent a message. Written by the app. */
        type: "turn.requested";
        turnId: string;
        text: string;
        /** The person's principal. */
        by: string;
      }
    /** A runner started work on a turn. opened: new conversation, or resumed from the sandbox's disk. */
    | { type: "runner.started"; turnId: string; attempt: number; opened: "new" | "resumed" }
    | { type: "item.started"; turnId: string; item: Item }
    | { type: "item.completed"; turnId: string; item: Item }
    | {
        type: "turn.ended";
        turnId: string;
        outcome: TurnOutcome;
        finalText?: string;
        usage?: Usage;
        error?: HarnessError;
      }
    | { type: "notice"; turnId?: string; level: "info" | "warning"; code: string; message: string }
  );

export type HarnessEventType = HarnessEvent["type"];

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** An event before it is written: writers add v, at and sessionId; Redis assigns seq. */
export type HarnessEventBody = DistributiveOmit<HarnessEvent, "v" | "seq" | "at" | "sessionId">;
