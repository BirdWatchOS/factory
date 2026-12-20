import { handleAuth } from "~/server/auth-route";

// Better Auth's routes (sign-in, sign-out, password reset), served by Better Auth in this app
// (packages/backend/src/auth.ts), through src/server/auth-route.ts, which clears the browser's
// cache on sign-in and sign-out.
export function GET(request: Request): Promise<Response> {
  return handleAuth(request);
}

export function POST(request: Request): Promise<Response> {
  return handleAuth(request);
}
