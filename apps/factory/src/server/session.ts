import { sessionFromHeaders } from "@birdwatch/factory-backend/auth";
import { runsEnabled } from "@birdwatch/factory-backend/lib/taskRuns";
import { realtimeNamespace } from "@birdwatch/factory-backend/realtime";

import type { Session } from "~/lib/session";

// GET /api/session: whether the request's cookies carry a valid Better Auth session, the
// session's file tag, this deployment's live update namespace and whether its Send to agent is on
// (src/lib/session.ts asks once per page load).
export async function handleSession(request: Request): Promise<Response> {
  const { identity, setCookies, sessionTag } = await sessionFromHeaders(request.headers);
  const body: Session = {
    signedIn: identity !== null,
    realtimeNamespace: realtimeNamespace(),
    taskRuns: runsEnabled(),
    ...(sessionTag ? { fileTag: sessionTag } : {}),
  };
  const headers = new Headers({ "cache-control": "no-store" });
  // Each page load extends a session that is due, and sends the cookie with the new expiry.
  for (const cookie of setCookies) headers.append("set-cookie", cookie);
  return Response.json(body, { headers });
}
