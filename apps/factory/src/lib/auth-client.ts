import { createAuthClient } from "better-auth/react";

// Better Auth's routes are served by this app (/api/auth/*), so the client needs no base URL.
export const authClient = createAuthClient();
