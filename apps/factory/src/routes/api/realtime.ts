import { identityFromHeaders } from "@birdwatch/factory-backend/auth";
import { realtimeHandler } from "@birdwatch/factory-backend/realtime";
import { authorizeRealtime } from "@birdwatch/factory-backend/realtimeAccess";
import { createFileRoute } from "@tanstack/react-router";

// The live update stream (Upstash Realtime) the signed-in app listens to: GET
// /api/realtime?channel=<name>&... streams the "something changed" events of those channels
// (packages/backend/src/realtime-channels.ts). Only a signed-in person may listen, and only to
// the people channel and the channels of boards that exist (packages/backend/src/realtimeAccess.ts).
function stream(request: Request): Promise<Response> {
  return realtimeHandler(async (req, channels) =>
    authorizeRealtime(await identityFromHeaders(req.headers), channels),
  )(request);
}

export const Route = createFileRoute("/api/realtime")({
  server: {
    handlers: {
      GET: ({ request }) => stream(request),
    },
  },
});
