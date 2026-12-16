import { handleRpc } from "~/server/rpc";

// Every board read and write the web app makes (src/data/call.ts, src/server/rpc.ts).
export function POST(request: Request): Promise<Response> {
  return handleRpc(request);
}
