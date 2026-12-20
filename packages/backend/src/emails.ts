// Sends Factory's emails through SendGrid: invitations (people.invite, people.resendInvite)
// and password resets (Better Auth's sendResetPassword in auth.ts). Click, open and
// subscription tracking are off, so links reach people unchanged and nothing tracks them.
import sgMail from "@sendgrid/mail";
import * as z from "zod";

import { cancelPasswordReset, startPasswordReset } from "./authGuard";
import { internalAction } from "./functions";
import { type Email, emailConfig, inviteEmail, resetEmail } from "./lib/email";
import { fail } from "./lib/errors";
import { isUndeliverable } from "./lib/people";

const role = z.union([z.literal("owner"), z.literal("member")]);

/** Sends one email. Never to an address under .invalid, such as a load-test person's. */
async function send(to: string, email: Email): Promise<void> {
  if (isUndeliverable(to)) {
    fail("invalid_request", "Addresses under .invalid never receive email.");
  }
  const config = emailConfig();
  sgMail.setApiKey(config.apiKey);
  try {
    await sgMail.send({
      // An object, so SendGrid never reads a display name and a second address out of it.
      to: { email: to },
      from: config.from,
      subject: email.subject,
      text: email.text,
      html: email.html,
      trackingSettings: {
        clickTracking: { enable: false, enableText: false },
        openTracking: { enable: false },
        subscriptionTracking: { enable: false },
      },
    });
  } catch (error) {
    const status = (error as { code?: number }).code;
    const reasons = (
      (error as { response?: { body?: { errors?: Array<{ message?: string }> } } }).response?.body
        ?.errors ?? []
    )
      .map((e) => e.message)
      .filter(Boolean)
      .join("; ");
    console.error(
      `SendGrid refused an email (${status ?? "no status"}): ${reasons || "no detail"}`,
    );
    fail(
      "email_failed",
      `The email could not be sent${status ? ` (SendGrid answered ${status})` : ""}. Try again.`,
    );
  }
}

/** Sends an invitation link. Throws email_not_configured or email_failed. */
export const sendInvite = internalAction({
  args: { email: z.string(), token: z.string(), invitedByName: z.string(), role },
  returns: z.null(),
  handler: async (_ctx, a) => {
    const { siteUrl } = emailConfig();
    await send(
      a.email,
      inviteEmail({ siteUrl, token: a.token, invitedByName: a.invitedByName, role: a.role }),
    );
    return null;
  },
});

/**
 * Sends a password reset link, only to a person who may sign in, and at most once per 15
 * minutes per person (authGuard.startPasswordReset), however often the reset is asked for.
 * Started by auth.ts after the response. The greeting uses the person's Factory name. Nothing
 * goes to an address under .invalid.
 */
export const sendPasswordReset = internalAction({
  args: { email: z.string(), name: z.string(), token: z.string() },
  returns: z.null(),
  handler: async (ctx, a) => {
    // Load-test people (lib/people.ts) never get email; nothing is recorded for them either.
    if (isUndeliverable(a.email)) return null;
    const person: { name: string } | null = await ctx.runMutation(startPasswordReset, {
      email: a.email,
    });
    if (!person) return null;
    try {
      const { siteUrl } = emailConfig();
      await send(a.email, resetEmail({ siteUrl, token: a.token, name: person.name }));
    } catch (error) {
      // Nothing went out, so the next request may try again at once.
      await ctx.runMutation(cancelPasswordReset, { email: a.email });
      throw error;
    }
    return null;
  },
});
