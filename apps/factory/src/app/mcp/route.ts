import { serveMcp } from "~/lib/mcp";
import { registerTaskRunHooks } from "~/server/task-runs";

// A board write can stop a task run or continue one (server/task-runs.ts).
registerTaskRunHooks();

// The board's MCP server for coding agents, at https://factory.birdwatch.com/mcp
// (src/lib/mcp.ts). Setup guide: docs/board/agents.md.
export function GET(request: Request): Promise<Response> | Response {
  return serveMcp(request);
}

export function POST(request: Request): Promise<Response> | Response {
  return serveMcp(request);
}

export function DELETE(request: Request): Promise<Response> | Response {
  return serveMcp(request);
}
