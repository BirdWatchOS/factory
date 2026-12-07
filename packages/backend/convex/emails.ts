"use node";
// Sends Factory's emails through SendGrid: invitations (people.invite, people.resendInvite)
// and password resets (Better Auth's sendResetPassword in auth.ts). Click, open and
// subscription tracking are off, so links reach people unchanged and nothing tracks them.
import sgMail from "@sendgrid/mail";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { type Email, emailConfig, inviteEmail, resetEmail } from "./lib/email";
import { fail } from "./lib/errors";

const role = v.union(v.literal("owner"), v.literal("member"));

async function send(to: string, email: Email): Promise<void> {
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
  args: { email: v.string(), token: v.string(), invitedByName: v.string(), role },
  returns: v.null(),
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
 * Scheduled by auth.ts. The greeting uses the person's Factory name.
 */
export const sendPasswordReset = internalAction({
  args: { email: v.string(), name: v.string(), token: v.string() },
  returns: v.null(),
  handler: async (ctx, a) => {
    const person: { name: string } | null = await ctx.runMutation(
      internal.authGuard.startPasswordReset,
      { email: a.email },
    );
    if (!person) return null;
    try {
      const { siteUrl } = emailConfig();
      await send(a.email, resetEmail({ siteUrl, token: a.token, name: person.name }));
    } catch (error) {
      // Nothing went out, so the next request may try again at once.
      await ctx.runMutation(internal.authGuard.cancelPasswordReset, { email: a.email });
      throw error;
    }
    return null;
  },
});
