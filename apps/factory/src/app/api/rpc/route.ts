import { handleRpc } from "~/server/rpc";
import { registerTaskRunHooks } from "~/server/task-runs";

// A board write can stop a task run or continue one (server/task-runs.ts).
registerTaskRunHooks();

// Every board read and write the web app makes (src/data/call.ts, src/server/rpc.ts).
export function POST(request: Request): Promise<Response> {
  return handleRpc(request);
}
