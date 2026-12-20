// Sign-in with Better Auth, stored in Factory's Postgres (the auth_* tables in
// migrations/0001_init.sql). Email and password only.
// Public sign-up is off: owners invite people (people.invite, invites.accept), and seed.ts
// adds the first owner. A forgotten password is reset by email (emails.sendPasswordReset).
// Limits (docs/plans/board/05-identity-access.md#rate-limits): per IP on the sensitive routes,
// counted in the auth_rate_limit table so they hold across server instances, and per
// email in authGuard.ts. Disabled people cannot start a session.
// The audit log (lib/audit.ts) records sign-ins, failed sign-ins of known people, password
// changes and resets, and reset requests, with the request's IP address and browser. Better Auth
// writes through its own pool, so these rows are written right after its own write, not in it.
import { createHash } from "node:crypto";

import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";

import { auditAuthEvent, recordSignIn, sessionAllowed, signInBlocked } from "./authGuard";
import { sendPasswordReset } from "./emails";
import { type Identity, runAction, runMutation, runQuery } from "./functions";
import { IP_HEADERS, type RequestInfo, requestInfo } from "./lib/request";
import { getRuntime, type Runtime } from "./runtime";

/** Seconds a password reset link works. */
const RESET_TOKEN_SECONDS = 60 * 60;

/**
 * Requests per IP and window (seconds) on the routes that send email or check a password.
 * Every other route is not limited here: they need a session, and counting them would add a
 * database write to each API call.
 */
const RATE_RULES = {
  "/sign-in/email": { window: 60, max: 10 },
  "/sign-up/email": { window: 60, max: 5 },
  "/request-password-reset": { window: 15 * 60, max: 5 },
  "/reset-password": { window: 15 * 60, max: 10 },
  "/change-password": { window: 60, max: 5 },
  "/**": false,
} as const;

/** Better Auth's models and fields, by the snake_case names of their tables and columns. */
const TIMES = { createdAt: "created_at", updatedAt: "updated_at" } as const;
const TABLES = {
  user: {
    modelName: "auth_user",
    fields: { ...TIMES, emailVerified: "email_verified" },
  },
  session: {
    modelName: "auth_session",
    fields: {
      ...TIMES,
      expiresAt: "expires_at",
      ipAddress: "ip_address",
      userAgent: "user_agent",
      userId: "user_id",
    },
  },
  account: {
    modelName: "auth_account",
    fields: {
      ...TIMES,
      accountId: "account_id",
      providerId: "provider_id",
      userId: "user_id",
      accessToken: "access_token",
      refreshToken: "refresh_token",
      idToken: "id_token",
      accessTokenExpiresAt: "access_token_expires_at",
      refreshTokenExpiresAt: "refresh_token_expires_at",
    },
  },
  verification: {
    modelName: "auth_verification",
    fields: { ...TIMES, expiresAt: "expires_at" },
  },
};

function emailOf(body: unknown): string | null {
  const email = (body as { email?: unknown } | null)?.email;
  return typeof email === "string" && email.length > 0 && email.length <= 254 ? email : null;
}

/** The user ID in a Better Auth answer ({ user: { id } }), or null. */
function userIdOf(returned: unknown): string | null {
  const id = (returned as { user?: { id?: unknown } } | null)?.user?.id;
  return typeof id === "string" ? id : null;
}

/**
 * Records a password change or reset that Better Auth already saved. A failed audit write is
 * logged, never thrown, so a change that happened is never reported as failed.
 */
async function auditPassword(
  action: "auth.password_changed" | "auth.password_reset",
  authUserId: string,
  details: Record<string, unknown>,
  request: RequestInfo | null,
): Promise<void> {
  try {
    await runMutation(auditAuthEvent, { action, authUserId, details }, { request });
  } catch (error) {
    console.error(`Recording ${action} in the audit log failed:`, error);
  }
}

export const createAuth = ({ allowSignUp = false }: { allowSignUp?: boolean } = {}) =>
  betterAuth({
    baseURL: process.env.SITE_URL,
    trustedOrigins: process.env.SITE_URL ? [process.env.SITE_URL] : [],
    database: getRuntime().authPool,
    ...TABLES,
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      disableSignUp: !allowSignUp,
      minPasswordLength: 12,
      resetPasswordTokenExpiresIn: RESET_TOKEN_SECONDS,
      revokeSessionsOnPasswordReset: true,
      // Better Auth makes the token; the email links to SITE_URL/reset-password?token=<token>.
      // The email goes out after the response, so a slow send never holds the request.
      sendResetPassword: async ({ user, token }, request) => {
        const sender = request ? requestInfo(request.headers) : null;
        getRuntime().waitUntil(
          runAction(
            sendPasswordReset,
            { email: user.email, name: user.name, token },
            { request: sender },
          ).catch((error: unknown) => {
            console.error("Sending a password reset email failed:", error);
          }),
        );
      },
      // Better Auth has saved the new password and ended the person's sessions.
      onPasswordReset: async ({ user }, request) => {
        await auditPassword(
          "auth.password_reset",
          user.id,
          { sessionsEnded: true },
          request ? requestInfo(request.headers) : null,
        );
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: { ...RATE_RULES },
      modelName: "auth_rate_limit",
      fields: { lastRequest: "last_request" },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: IP_HEADERS },
    },
    hooks: {
      // Per email: after too many wrong passwords, password sign-in for that email waits.
      before: createAuthMiddleware(async (hook) => {
        const email = emailOf(hook.body);
        if (hook.path !== "/sign-in/email" || !email) return;
        if (await runQuery(signInBlocked, { email })) {
          throw new APIError("TOO_MANY_REQUESTS", {
            message: "Too many wrong passwords for this email. Try again in 15 minutes.",
          });
        }
      }),
      // Server code calling auth.api with no headers (invites.ts checks a password that way, and
      // deletes the session at once) is counted but not recorded in the audit log.
      after: createAuthMiddleware(async (hook) => {
        const returned = hook.context.returned;
        const request = hook.headers ? requestInfo(hook.headers) : null;
        if (hook.path === "/change-password") {
          const authUserId = userIdOf(returned);
          if (isAPIError(returned) || !authUserId) return;
          const body = hook.body as { revokeOtherSessions?: unknown } | null;
          await auditPassword(
            "auth.password_changed",
            authUserId,
            { otherSessionsEnded: body?.revokeOtherSessions === true },
            request,
          );
          return;
        }
        const email = emailOf(hook.body);
        if (hook.path !== "/sign-in/email" || !email) return;
        const wrong = isAPIError(returned) && returned.statusCode === 401;
        if (!wrong && isAPIError(returned)) return;
        // A disabled person's right password: Better Auth refuses the session (databaseHooks).
        const disabled = wrong && returned.body?.code === "FAILED_TO_CREATE_SESSION";
        await runMutation(
          recordSignIn,
          {
            email,
            ok: !wrong,
            ...(wrong
              ? { reason: disabled ? ("disabled" as const) : ("wrong_password" as const) }
              : {}),
            audit: request !== null,
          },
          { request },
        );
      }),
    },
    databaseHooks: {
      session: {
        create: {
          // A disabled person never gets a new session, so giving access back later never
          // depends on old sessions (people.setDisabled deletes those).
          before: async (session) => {
            const allowed = await runQuery(sessionAllowed, { authUserId: session.userId });
            return allowed ? undefined : false;
          },
        },
      },
    },
  });

export type Auth = ReturnType<typeof createAuth>;

let built: { runtime: Runtime; auth: Auth } | undefined;

/**
 * Better Auth for this runtime, made on first use. A new runtime (each test sets its own) gets
 * its own, so it never writes to another runtime's database.
 */
export function getAuth(): Auth {
  const runtime = getRuntime();
  if (built?.runtime !== runtime) built = { runtime, auth: createAuth() };
  return built.auth;
}

/**
 * Who the request's session cookie belongs to, or null when it has no live session. It never
 * extends the session: only sessionFromHeaders does, because only it hands back the cookie that
 * carries the new expiry.
 */
export async function identityFromHeaders(headers: Headers): Promise<Identity> {
  const session = await getAuth().api.getSession({ headers, query: { disableRefresh: true } });
  return session ? { subject: session.user.id } : null;
}

/**
 * Who the request's session cookie belongs to, extending the session when it is due (once a
 * day), with the Set-Cookie headers that carry its new expiry. The caller sends them with its
 * response; otherwise the browser's cookie would run out while the session lived on.
 * `sessionTag` names this session alone (a hash of its ID, so it gives nothing away): the web
 * app puts it in its file addresses, so a browser never shows a file it kept for another session
 * without asking the server.
 */
export async function sessionFromHeaders(
  headers: Headers,
): Promise<{ identity: Identity; setCookies: string[]; sessionTag: string | null }> {
  const { headers: sent, response } = await getAuth().api.getSession({
    headers,
    returnHeaders: true,
  });
  return {
    identity: response ? { subject: response.user.id } : null,
    setCookies: sent.getSetCookie(),
    sessionTag: response ? sessionTagOf(response.session.id) : null,
  };
}

/** 16 hex characters from the session's ID. */
function sessionTagOf(sessionId: string): string {
  return createHash("sha256").update(`factory-session-tag:${sessionId}`).digest("hex").slice(0, 16);
}

/** Answers Better Auth's own routes (/api/auth/*): sign-in, sign-out, password reset. */
export async function authHandler(request: Request): Promise<Response> {
  return await getAuth().handler(request);
}
