// Keeping the company's API key out of a task run's reach on a machine (design 2.9). Every
// session on a machine runs as its one `agent` Linux user, so a task run's agent could read the
// API key of a /chat session running beside it (doc 17), and the task's text, written by many
// people, steers that agent. So the two never run on one machine at the same time: a task run
// never starts or continues while one of the owner's API key chats runs there, and an API key chat
// never starts while a task run is open there. Pure, for the server's checks, the Send menu and
// tests alike.

/** A machine's sessions as the backend lists them (taskRuns.keyUse). */
export interface KeyUse {
  /** The owner's /chat sessions on the machine that use the API key auth method. */
  apiKeyChats: readonly string[];
  /** The machine's task run sessions. */
  taskSessions: readonly string[];
  /** A task run on the machine has not ended. */
  openRun: boolean;
}

/** What Redis says runs on the machine now. */
export interface LiveSessions {
  /** Sessions holding a turn lock: a chat turn of theirs is running or starting. */
  locked: ReadonlySet<string>;
  /** Sessions with a runner in the machine's latest heartbeat. */
  runners: ReadonlySet<string>;
}

/**
 * Whether an API key chat runs on the machine now (a task run must not start or continue), and
 * whether a task run is open or still running there (an API key chat must not start).
 */
export function keySeparation(
  use: KeyUse,
  live: LiveSessions,
): { apiKeyChat: boolean; taskRun: boolean } {
  const running = (sessionId: string) => live.locked.has(sessionId) || live.runners.has(sessionId);
  return {
    apiKeyChat: use.apiKeyChats.some(running),
    taskRun: use.openRun || use.taskSessions.some(running),
  };
}

/** Why a task run does not start or continue on this machine (the Send menu shows it too). */
export function apiKeyChatRefusal(machine: string): string {
  return `Stop your API key chat on ${machine} first. A task run never runs beside a chat that uses the company's API key.`;
}

/** Why an API key chat does not start on this machine (the /chat page shows it). */
export function taskRunOpenRefusal(machine: string): string {
  return `A task run is working on ${machine}. Use your Claude subscription, or wait until the run ends: a chat that uses the company's API key never runs beside a task run.`;
}
