import { authHandler } from "@birdwatch/factory-backend/auth";

// Better Auth's routes (sign-in, sign-out, password reset), served by Better Auth in this app
// (packages/backend/src/auth.ts).
export function GET(request: Request): Promise<Response> {
  return authHandler(request);
}

export function POST(request: Request): Promise<Response> {
  return authHandler(request);
}
