// Task runs in the web app (D150, D155; docs/plans/board/04-tasks.md, "Send to agent"): the hosts
// the Send menu offers, the board's MCP address a run's harness reaches, and the messages a run's
// turns start with (built in the backend, where taskRuns.start stores the first one). Pure, for
// unit tests and the server alike.
//
// Hosts: the sender's own machines only. Whether the sandbox stays in the Send menu is Open
// (O80): until it is decided, no sandbox code is built for task runs, and taskRunHosts is the one
// place that would add it.
export {
  laterTurnPrompt,
  sentAgainPrompt,
  taskRunPrompt,
  taskRunRules,
} from "@birdwatch/factory-backend/lib/taskRunText";

/** A machine of the sender's, as the Send menu and taskRuns.start see it. */
export interface TaskRunHost {
  kind: "machine";
  machineId: string;
  name: string;
}

/** The hosts a task run may use: the sender's own machines, oldest first (O80: no sandbox). */
export function taskRunHosts(machines: ReadonlyArray<{ machineId: string; name: string }>) {
  return machines.map((m): TaskRunHost => ({
    kind: "machine",
    machineId: m.machineId,
    name: m.name,
  }));
}

/** The board's MCP server a run's harness reaches: <SITE_URL>/mcp. Null without SITE_URL. */
export function boardMcpUrl(siteUrl: string | undefined): string | null {
  if (!siteUrl) return null;
  try {
    const url = new URL("/mcp", siteUrl);
    return url.protocol === "https:" || url.hostname === "localhost" ? url.href : null;
  } catch {
    return null;
  }
}
