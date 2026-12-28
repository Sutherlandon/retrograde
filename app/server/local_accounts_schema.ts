// app/server/local_accounts_schema.ts
// The parts of the schema build only a self-hosted instance runs (ADR-0029).
// db_init.ts calls both inside its transaction; the hosted database never gets
// the table.
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { hashPassword, verifyPassword } from "./password_hash";

/** users.external_id of a built-in account, which has no OAuth `sub`. */
export const LOCAL_ID_PREFIX = "local-";

/**
 * Lets several copies of the container start against one database at once.
 * CREATE TABLE IF NOT EXISTS is not safe to race: the loser of the race fails
 * on a duplicate catalog row, and a failed schema build exits. The lock is
 * released when the build's transaction ends.
 */
export async function waitForOtherInstances(client: Pick<PoolClient, "query">): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('retrograde schema build'))");
}

export async function createLocalAccountsTable(client: Pick<PoolClient, "query">): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS local_accounts (
      user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      -- A temporary password only opens the page that replaces it.
      must_change BOOLEAN NOT NULL DEFAULT FALSE,
      -- Sessions carry this number; raising it signs the account out everywhere.
      session_version INTEGER NOT NULL DEFAULT 1,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TIMESTAMPTZ,
      -- Hash of the ADMIN_PASSWORD last applied, so a restart with the same
      -- value changes nothing and a new value resets the password.
      env_password_hash TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

/** Creates the user row a built-in account hangs from, and returns its id. */
export async function insertLocalUser(
  client: Pick<PoolClient, "query">,
  { email, username }: { email: string; username: string }
): Promise<string> {
  const result = await client.query<{ id: string }>(
    `INSERT INTO users (external_id, email, email_verified, name, preferred_username)
     VALUES ($1, $2, TRUE, $3, $3)
     RETURNING id`,
    [`${LOCAL_ID_PREFIX}${randomUUID()}`, email, username]
  );
  return result.rows[0].id;
}

/**
 * Creates the ADMIN_EMAIL account with ADMIN_PASSWORD the first time the
 * instance starts. Later starts leave a password the administrator has changed
 * alone, unless ADMIN_PASSWORD itself is different: that is how an
 * administrator who is locked out gets back in.
 */
export async function ensureFirstAdmin(
  client: Pick<PoolClient, "query">,
  { email, password }: { email: string; password: string }
): Promise<"created" | "reset" | "unchanged"> {
  const existing = await client.query<{ user_id: string; env_password_hash: string | null }>(
    "SELECT user_id, env_password_hash FROM local_accounts WHERE email = $1",
    [email]
  );
  const account = existing.rows[0];
  if (account?.env_password_hash && (await verifyPassword(password, account.env_password_hash))) return "unchanged";

  const hash = await hashPassword(password);
  if (account) {
    await client.query(
      `UPDATE local_accounts
       SET password_hash = $2, env_password_hash = $2, must_change = FALSE, failed_attempts = 0,
           locked_until = NULL, session_version = session_version + 1, updated_at = NOW()
       WHERE user_id = $1`,
      [account.user_id, hash]
    );
    return "reset";
  }

  const userId = await insertLocalUser(client, { email, username: email.split("@")[0] });
  await client.query(
    "INSERT INTO local_accounts (user_id, email, password_hash, env_password_hash) VALUES ($1, $2, $3, $3)",
    [userId, email, hash]
  );
  return "created";
}
