/**
 * The public types of the harness provider.
 *
 * A harness is a coding agent's own program, such as Claude Code. Nothing here names one
 * harness's own types: Claude Code is the first harness behind these types, and others (such
 * as Codex) come later without changing them.
 *
 * The flow: each session runs on one host, a sandbox or a machine, for its whole life. Each chat
 * turn is one Vercel Workflow run, which starts a runner on the session's host: through Vercel's
 * API on a sandbox, through the supervisor on a machine. The same runner runs on both hosts. It
 * runs the chat turn with the harness and writes every event to the session's Redis stream (see
 * keys.ts). The workflow run's heartbeat check reads the runner's heartbeat and starts the runner
 * again when it stops before the chat turn ends.
 */

/** Which harness runs the work. Each one has its own folder in this package. */
export type ProviderId = "claude-code";

export type ToolKind = "command" | "file_change" | "read" | "web" | "mcp" | "subagent" | "other";

/** Text cut to a size limit. truncated says whether it was cut. */
export interface Preview {
  text: string;
  truncated: boolean;
}

/** One piece of a chat turn: a message from the harness, or one tool call. Previews are at most 4 KiB. */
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

/** Running totals for the whole session, not for one chat turn. inputTokens does not include cache reads. */
export interface Usage {
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  /** Absent when the harness reports no cost. */
  costUsd?: number;
}

/** How a harness signs in to its model provider: a model provider's API key, or a person's own plan (only on a machine). */
export type AuthMethod = "api_key" | "subscription";

/**
 * What the runner is asked to do, as JSON in the FACTORY_TURN env variable. On a sandbox the chat
 * turn's workflow run sets it; on a machine the supervisor does.
 */
export interface TurnInput {
  sessionId: string;
  turnId: string;
  /** 1 for the first runner start of this chat turn; the heartbeat check adds 1 for each restart. */
  attempt: number;
  /** The person's message. */
  text: string;
  /** The harness conversation to start or resume. Equals sessionId in v1. */
  conversationId: string;
  /** Absolute working directory on the host. */
  cwd: string;
  /** The model, as a name the harness accepts (such as the alias "opus"). Absent means the harness's default. */
  model?: string;
  /** How the harness signs in to its model provider. Absent means "api_key". */
  authMethod?: AuthMethod;
  /**
   * A task run's chat turn only (D150): the board's MCP server the harness reaches, and the fixed
   * rules for its system prompt. No secret: the run token travels as FACTORY_BOARD_TOKEN, which
   * the harness's own env never has.
   */
  board?: TurnBoard;
}

/** The board a task run's chat turn works on (TurnInput.board). */
export interface TurnBoard {
  /** The board's MCP server, https://<site>/mcp. */
  url: string;
  /** The run's reserved profile. */
  profile: "task-run";
  /** The fixed rules, appended to the harness's system prompt. */
  rules: string;
  runId: string;
}

export interface HarnessError {
  code: "auth" | "rate_limit" | "api" | "startup" | "conversation_missing" | "unknown";
  /** Never holds the harness's stderr, which may contain private text. */
  message: string;
}

/** lost: the runner stopped before the chat turn ended and was not started again. */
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
        /** The person's principal. For an automatic continue, the session owner's. */
        by: string;
        /**
         * Set when the chat turn's workflow run sent this message itself, because the chat turn
         * before reached the chat turn time limit (auto-continue): the nth automatic continue in a
         * row, of at most `of`.
         */
        auto?: { n: number; of: number };
      }
    /** A runner started work on a chat turn. opened: new conversation, or resumed from the host's disk. */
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
