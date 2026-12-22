// Better Auth's own rows (users, accounts, sessions) live in the same Postgres as Factory's
// tables: auth_user, auth_account and auth_session (migrations/0001_init.sql). These helpers
// change them with SQL inside the caller's transaction: ending a person's sessions when they are
// disabled, and removing an account an invitation could not finish.
import { type Db, sql } from "../db/sql";

/**
 * Signs a person out everywhere: deletes every Better Auth session of this user. Returns how many
 * it deleted.
 */
export async function endSessions(db: Db, authUserId: string): Promise<number> {
  return await db.exec(sql`delete from auth_session where user_id = ${authUserId}`);
}

/** Deletes one session by its token. */
export async function endSession(db: Db, token: string): Promise<void> {
  await db.exec(sql`delete from auth_session where token = ${token}`);
}

/** Deletes a Better Auth user with its sessions and accounts (its password). */
export async function deleteAuthUser(db: Db, authUserId: string): Promise<void> {
  await endSessions(db, authUserId);
  await db.exec(sql`delete from auth_account where user_id = ${authUserId}`);
  await db.exec(sql`delete from auth_user where id = ${authUserId}`);
}

/** The Better Auth user ID for an email, or null when there is none. */
export async function authUserIdByEmail(db: Db, email: string): Promise<string | null> {
  const user = await db.maybe<{ id: string }>(sql`select id from auth_user where email = ${email}`);
  return user?.id ?? null;
}
