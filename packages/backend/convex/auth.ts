// Sign-in with Better Auth, stored in its Convex component. Email and password only.
// Public sign-up is off: owners invite people (people.invite, invites.accept), and seed.ts
// adds the first owner. A forgotten password is reset by email (emails.sendPasswordReset).
import { createClient, type GenericCtx } from "@convex-dev/better-auth";
import { convex } from "@convex-dev/better-auth/plugins";
import { betterAuth } from "better-auth/minimal";

import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import authConfig from "./auth.config";

export const authComponent = createClient<DataModel>(components.betterAuth);

/** Seconds a password reset link works. */
const RESET_TOKEN_SECONDS = 60 * 60;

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
    plugins: [convex({ authConfig })],
  });
