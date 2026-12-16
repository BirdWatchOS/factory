import { handleMachinesApi } from "~/server/machines-api";

// The machines API behind Settings → Machines and the /chat pickers (src/server/machines-api.ts).
export function GET(request: Request): Promise<Response> {
  return handleMachinesApi(request);
}

export function POST(request: Request): Promise<Response> {
  return handleMachinesApi(request);
}
