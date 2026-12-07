// The password rules Better Auth enforces on the server (packages/backend/convex/auth.ts sets the
// minimum; lib/people.ts checkPassword mirrors both). The forms check them first, so a person
// sees the problem next to the field instead of after a round trip.
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

/** What is wrong with a new password, or null when it is fine. */
export function passwordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  return null;
}

/** The problem with a confirmation field, or null when it matches. */
export function confirmProblem(password: string, confirm: string): string | null {
  return confirm.length > 0 && confirm !== password ? "Passwords do not match." : null;
}
