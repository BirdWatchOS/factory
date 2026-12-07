// Sign-in with Better Auth, stored in its Convex component. Email and password only.
// Public sign-up is off: owners invite people (people.invite, invites.accept), and seed.ts
// adds the first owner. A forgotten password is reset by email (emails.sendPasswordReset).
// Limits (docs/plans/board/05-identity-access.md#rate-limits): per IP on the sensitive routes,
// counted in the component's rateLimit table so they hold across Convex isolates, and per
// email in authGuard.ts. Disabled people cannot start a session.
import { createClient, type GenericCtx } from "@convex-dev/better-auth";
import { convex } from "@convex-dev/better-auth/plugins";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import { betterAuth } from "better-auth/minimal";

import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import authConfig from "./auth.config";

export const authComponent = createClient<DataModel>(components.betterAuth);

/** Seconds a password reset link works. */
const RESET_TOKEN_SECONDS = 60 * 60;

/**
 * The header the web app's proxy (apps/factory/src/lib/auth-server.ts) sets to the caller's
 * IP, from Vercel's x-real-ip. Convex replaces x-forwarded-for with the address that called it,
 * which for the proxy is a Vercel server, so x-forwarded-for comes second: it is the caller's
 * own address when someone calls the Convex site directly.
 */
export const CLIENT_IP_HEADER = "x-factory-client-ip";

/**
 * Requests per IP and window (seconds) on the routes that send email or check a password.
 * Every other route is not limited here: they need a session, and counting them would add a
 * database write to each page load.
 */
const RATE_RULES = {
  "/sign-in/email": { window: 60, max: 10 },
  "/sign-up/email": { window: 60, max: 5 },
  "/request-password-reset": { window: 15 * 60, max: 5 },
  "/reset-password": { window: 15 * 60, max: 10 },
  "/change-password": { window: 60, max: 5 },
  "/**": false,
} as const;

/** The action context, when Better Auth runs in an HTTP action or an action. */
function actionCtx(ctx: GenericCtx<DataModel>): ActionCtx | null {
  return "runAction" in ctx ? (ctx as ActionCtx) : null;
}

function emailOf(body: unknown): string | null {
  const email = (body as { email?: unknown } | null)?.email;
  return typeof email === "string" && email.length > 0 && email.length <= 254 ? email : null;
}

export const createAuth = (
  ctx: GenericCtx<DataModel>,
  { allowSignUp = false }: { allowSignUp?: boolean } = {},
) =>
  betterAuth({
    baseURL: process.env.SITE_URL,
    trustedOrigins: process.env.SITE_URL ? [process.env.SITE_URL] : [],
    database: authComponent.adapter(ctx),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      disableSignUp: !allowSignUp,
      minPasswordLength: 12,
      resetPasswordTokenExpiresIn: RESET_TOKEN_SECONDS,
      revokeSessionsOnPasswordReset: true,
      // Better Auth makes the token; the email links to SITE_URL/reset-password?token=<token>.
      // The email goes out from a scheduled action, so a slow send never holds the request.
      sendResetPassword: async ({ user, token }) => {
        if (!("scheduler" in ctx)) {
          throw new Error("Password reset emails need a mutation or action context.");
        }
        await ctx.scheduler.runAfter(0, internal.emails.sendPasswordReset, {
          email: user.email,
          name: user.name,
          token,
        });
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: { ...RATE_RULES },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER, "x-forwarded-for"] },
    },
    hooks: {
      // Per email: after too many wrong passwords, password sign-in for that email waits.
      before: createAuthMiddleware(async (hook) => {
        const run = actionCtx(ctx);
        const email = emailOf(hook.body);
        if (hook.path !== "/sign-in/email" || !run || !email) return;
        if (await run.runQuery(internal.authGuard.signInBlocked, { email })) {
          throw new APIError("TOO_MANY_REQUESTS", {
            message: "Too many wrong passwords for this email. Try again in 15 minutes.",
          });
        }
      }),
      after: createAuthMiddleware(async (hook) => {
        const run = actionCtx(ctx);
        const email = emailOf(hook.body);
        if (hook.path !== "/sign-in/email" || !run || !email) return;
        const returned = hook.context.returned;
        const wrong = isAPIError(returned) && returned.statusCode === 401;
        if (!wrong && isAPIError(returned)) return;
        await run.runMutation(internal.authGuard.recordSignIn, { email, ok: !wrong });
      }),
    },
    databaseHooks: {
      session: {
        create: {
          // A disabled person never gets a new session, so giving access back later never
          // depends on old sessions (people.setDisabled deletes those).
          before: async (session) => {
            const run = actionCtx(ctx);
            const allowed = run
              ? await run.runQuery(internal.authGuard.sessionAllowed, {
                  authUserId: session.userId,
                })
              : "db" in ctx
                ? await ctx.db
                    .query("people")
                    .withIndex("by_auth_user", (q) => q.eq("authUserId", session.userId))
                    .unique()
                    .then((p) => p === null || p.disabledAt === undefined)
                : true;
            return allowed ? undefined : false;
          },
        },
      },
    },
    plugins: [convex({ authConfig })],
  });
