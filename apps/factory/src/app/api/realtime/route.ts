import { identityFromHeaders } from "@birdwatch/factory-backend/auth";
import { realtimeHandler } from "@birdwatch/factory-backend/realtime";
import { authorizeRealtime } from "@birdwatch/factory-backend/realtimeAccess";

// The live update stream (Upstash Realtime) the signed-in app listens to: GET
// /api/realtime?channel=<name>&... streams the "something changed" events of those channels
// (packages/backend/src/realtime-channels.ts). Only a signed-in person may listen, and only to
// the people channel and the channels of boards that exist (packages/backend/src/realtimeAccess.ts).
const stream = realtimeHandler(async (request, channels) =>
  authorizeRealtime(await identityFromHeaders(request.headers), channels),
);

export function GET(request: Request): Promise<Response> {
  return stream(request);
}
