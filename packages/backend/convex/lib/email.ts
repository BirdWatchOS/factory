// What Factory emails say, and where they come from. emails.ts sends them through SendGrid.
// Plain words, our own product voice, no tracking. Links come from SITE_URL, so each
// deployment links to its own web app.
import { fail } from "./errors";
import type { Role } from "./people";

export interface EmailConfig {
  apiKey: string;
  from: string;
  siteUrl: string;
}

export interface Email {
  subject: string;
  text: string;
  html: string;
}

/** Days an invitation link works. */
export const INVITE_DAYS = 7;
export const INVITE_TTL_MS = INVITE_DAYS * 24 * 60 * 60 * 1000;

/** SENDGRID_API_KEY, EMAIL_FROM and SITE_URL from the deployment, or email_not_configured. */
export function emailConfig(): EmailConfig {
  const apiKey = process.env.SENDGRID_API_KEY;
  const from = process.env.EMAIL_FROM;
  const siteUrl = process.env.SITE_URL;
  if (!apiKey) {
    fail(
      "email_not_configured",
      "Email is not set up: SENDGRID_API_KEY is missing on this deployment.",
    );
  }
  if (!from) {
    fail("email_not_configured", "Email is not set up: EMAIL_FROM is missing on this deployment.");
  }
  if (!siteUrl) {
    fail("email_not_configured", "Email is not set up: SITE_URL is missing on this deployment.");
  }
  return { apiKey, from, siteUrl: siteUrl.replace(/\/+$/, "") };
}

export function inviteLink(siteUrl: string, token: string): string {
  return `${siteUrl}/invite/${encodeURIComponent(token)}`;
}

export function resetLink(siteUrl: string, token: string): string {
  return `${siteUrl}/reset-password?token=${encodeURIComponent(token)}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** One simple page: paragraphs, one button, and the raw link for clients that hide buttons. */
function page(input: {
  title: string;
  before: string[];
  button: string;
  link: string;
  after: string[];
}): string {
  const p = (text: string) =>
    `<p style="margin:0 0 16px;font-size:15px;line-height:22px;color:#262626">${escapeHtml(text)}</p>`;
  const link = escapeHtml(input.link);
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">',
    `<title>${escapeHtml(input.title)}</title></head>`,
    "<body style=\"margin:0;padding:24px;background:#f5f5f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif\">",
    '<div style="max-width:480px;margin:0 auto;padding:32px;background:#ffffff;border:1px solid #e5e5e5;border-radius:12px">',
    '<p style="margin:0 0 24px;font-size:14px;font-weight:600;color:#171717">Factory</p>',
    ...input.before.map(p),
    `<p style="margin:8px 0 24px"><a href="${link}" style="display:inline-block;padding:10px 16px;background:#2563eb;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;border-radius:8px">${escapeHtml(input.button)}</a></p>`,
    `<p style="margin:0 0 16px;font-size:13px;line-height:20px;color:#525252;word-break:break-all">Or open this link: <a href="${link}" style="color:#2563eb">${link}</a></p>`,
    ...input.after.map(p),
    "</div></body></html>",
  ].join("");
}

export function inviteEmail(input: {
  siteUrl: string;
  token: string;
  invitedByName: string;
  role: Role;
}): Email {
  const link = inviteLink(input.siteUrl, input.token);
  const as = input.role === "owner" ? "an owner" : "a member";
  const intro = `${input.invitedByName} invited you to Factory as ${as}.`;
  const what =
    "Factory is the board where people and coding agents work together in channels, threads and tasks.";
  const expiry = `The link works for ${INVITE_DAYS} days and only once. If you did not expect this invitation, you can ignore this email.`;
  return {
    subject: `${input.invitedByName} invited you to Factory`,
    text: [
      "Hi,",
      "",
      intro,
      what,
      "",
      "Accept the invitation and choose your password:",
      link,
      "",
      expiry,
    ].join("\n"),
    html: page({
      title: "You are invited to Factory",
      before: ["Hi,", intro, what],
      button: "Accept invitation",
      link,
      after: [expiry],
    }),
  };
}

export function resetEmail(input: { siteUrl: string; token: string; name: string }): Email {
  const link = resetLink(input.siteUrl, input.token);
  const hello = input.name.trim() ? `Hi ${input.name.trim()},` : "Hi,";
  const ask =
    "Someone asked to reset the password of your Factory account. To choose a new password, open this link.";
  const expiry =
    "The link works for 1 hour and only once. If you did not ask for this, you can ignore this email: your password stays the same.";
  return {
    subject: "Reset your Factory password",
    text: [hello, "", ask, link, "", expiry].join("\n"),
    html: page({
      title: "Reset your Factory password",
      before: [hello, ask],
      button: "Choose a new password",
      link,
      after: [expiry],
    }),
  };
}
