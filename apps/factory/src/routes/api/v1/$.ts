import { handleBoardApi } from "@birdwatch/factory-backend/http";
import { createFileRoute } from "@tanstack/react-router";

// The board's HTTP API (packages/backend/src/http.ts, docs/board/api.md), served by this app,
// so agents call https://factory.birdwatch.com/api/v1/... with Authorization: Bearer <token>.
export const Route = createFileRoute("/api/v1/$")({
  server: {
    handlers: {
      GET: ({ request }) => handleBoardApi(request),
      POST: ({ request }) => handleBoardApi(request),
      DELETE: ({ request }) => handleBoardApi(request),
    },
  },
});
