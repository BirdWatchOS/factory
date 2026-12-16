import { handleSession } from "~/server/session";

// Whether this browser is signed in (src/lib/session.ts, src/server/session.ts).
export function GET(request: Request): Promise<Response> {
  return handleSession(request);
}
