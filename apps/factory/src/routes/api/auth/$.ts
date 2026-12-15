import { authHandler } from "@birdwatch/factory-backend/auth";
import { createFileRoute } from "@tanstack/react-router";

// Better Auth's routes (sign-in, sign-out, password reset), served by Better Auth in this app
// (packages/backend/src/auth.ts).
export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => authHandler(request),
      POST: ({ request }) => authHandler(request),
    },
  },
});
