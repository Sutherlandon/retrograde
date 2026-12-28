// app/server/local_accounts.ts
// Built-in accounts for a self-hosted instance with no identity provider
// (ADR-0030): signing in, changing a password, and the administrator's list of
// people. The table and the first administrator come from
// local_accounts_schema.ts.
import { pool } from "./db_config";
import { insertLocalUser, LOCAL_ID_PREFIX } from "./local_accounts_schema";
import { generateTemporaryPassword, hashPassword, verifyPassword } from "./password_hash";

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 5;

export interface SignedIn {
  userId: string;
  /** Stored in the session and compared on every request. */
  version: number;
  /** The password is temporary: it opens only the page that replaces it. */
  mustChange: boolean;
}

export interface LocalAccount {
  userId: string;
  email: string;
  username: string;
  /** Has not replaced the temporary password yet. */
  invited: boolean;
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

// Checked when the email has no account, so the answer takes as long as for one
// that does and does not reveal which addresses exist.
let decoyHash: Promise<string> | undefined;

/**
 * Null when the email or password is wrong, or the account is locked. The
 * caller cannot tell which, so neither can someone guessing.
 *
 * The attempt is counted before the password is checked, in one statement, so
 * a burst of parallel guesses gets no more tries than a slow one.
 */
export async function signIn(email: string, password: string): Promise<SignedIn | null> {
  const attempt = await pool.query<{
    user_id: string;
    password_hash: string;
    session_version: number;
    must_change: boolean;
  }>(
    `UPDATE local_accounts
     SET failed_attempts = CASE WHEN locked_until IS NULL THEN failed_attempts + 1 ELSE 1 END,
         locked_until = CASE WHEN locked_until IS NULL AND failed_attempts + 1 >= $2
                             THEN NOW() + make_interval(mins => $3) END
     WHERE email = $1 AND (locked_until IS NULL OR locked_until < NOW())
     RETURNING user_id, password_hash, session_version, must_change`,
    [normalizeEmail(email), MAX_FAILED_ATTEMPTS, LOCK_MINUTES]
  );
  const account = attempt.rows[0];
  if (!account) {
    decoyHash ??= hashPassword(generateTemporaryPassword());
    await verifyPassword(password, await decoyHash);
    return null;
  }
  if (!(await verifyPassword(password, account.password_hash))) return null;

  await pool.query("UPDATE local_accounts SET failed_attempts = 0, locked_until = NULL WHERE user_id = $1", [
    account.user_id,
  ]);
  return { userId: account.user_id, version: account.session_version, mustChange: account.must_change };
}

/**
 * The user behind a session, or undefined once the account has been removed or
 * its password has changed since that session signed in.
 */
export async function findSessionAccount(userId: string, version: unknown) {
  if (typeof version !== "number") return undefined;
  const result = await pool.query(
    `SELECT u.* FROM users u
     JOIN local_accounts a ON a.user_id = u.id
     WHERE u.id = $1 AND a.session_version = $2 AND NOT a.must_change`,
    [userId, version]
  );
  return result.rows[0];
}

export async function getAccountEmail(userId: string): Promise<string | null> {
  const result = await pool.query<{ email: string }>("SELECT email FROM local_accounts WHERE user_id = $1", [userId]);
  return result.rows[0]?.email ?? null;
}

/**
 * Replaces a password and signs out every other session of the account. Null
 * when the account has changed since `version` was read.
 */
export async function changePassword(userId: string, version: number, newPassword: string): Promise<number | null> {
  const result = await pool.query<{ session_version: number }>(
    `UPDATE local_accounts
     SET password_hash = $3, must_change = FALSE, failed_attempts = 0, locked_until = NULL,
         session_version = session_version + 1, updated_at = NOW()
     WHERE user_id = $1 AND session_version = $2
     RETURNING session_version`,
    [userId, version, await hashPassword(newPassword)]
  );
  return result.rows[0]?.session_version ?? null;
}

export async function listAccounts(): Promise<LocalAccount[]> {
  const result = await pool.query<LocalAccount>(
    `SELECT a.user_id AS "userId", a.email, u.preferred_username AS username, a.must_change AS invited
     FROM local_accounts a JOIN users u ON u.id = a.user_id
     ORDER BY a.created_at ASC`
  );
  return result.rows;
}

const UNIQUE_VIOLATION = "23505";

/**
 * Adds someone with a temporary password. An address that had an account
 * before gets its old user back, with the boards and notes that belong to it.
 */
export async function createAccount(input: {
  email: string;
  username: string;
}): Promise<{ temporaryPassword: string } | { error: string }> {
  const email = normalizeEmail(input.email);
  const username = input.username.trim();
  const temporaryPassword = generateTemporaryPassword();
  const hash = await hashPassword(temporaryPassword);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Crew invitations and admin grants look people up by this name.
    const taken = await client.query(
      `SELECT 1 FROM users u JOIN local_accounts a ON a.user_id = u.id
       WHERE lower(u.preferred_username) = lower($1) AND a.email <> $2`,
      [username, email]
    );
    if (taken.rows.length > 0) {
      await client.query("ROLLBACK");
      return { error: `Someone is already called "${username}". Use a name that tells them apart.` };
    }
    const returning = await client.query<{ id: string }>(
      `UPDATE users SET name = $3, preferred_username = $3, updated_at = NOW()
       WHERE email = $1 AND external_id LIKE $2
         AND NOT EXISTS (SELECT 1 FROM local_accounts WHERE user_id = users.id)
       RETURNING id`,
      [email, `${LOCAL_ID_PREFIX}%`, username]
    );
    const userId = returning.rows[0]?.id ?? (await insertLocalUser(client, { email, username }));
    await client.query(
      "INSERT INTO local_accounts (user_id, email, password_hash, must_change) VALUES ($1, $2, $3, TRUE)",
      [userId, email, hash]
    );
    await client.query("COMMIT");
    return { temporaryPassword };
  } catch (error) {
    await client.query("ROLLBACK");
    if ((error as { code?: string }).code === UNIQUE_VIOLATION) return { error: `${email} already has an account.` };
    throw error;
  } finally {
    client.release();
  }
}

/** Issues a new temporary password and signs the account out. Null if there is no such account. */
export async function resetPassword(userId: string): Promise<string | null> {
  const temporaryPassword = generateTemporaryPassword();
  const result = await pool.query(
    `UPDATE local_accounts
     SET password_hash = $2, must_change = TRUE, failed_attempts = 0, locked_until = NULL,
         session_version = session_version + 1, updated_at = NOW()
     WHERE user_id = $1 RETURNING user_id`,
    [userId, await hashPassword(temporaryPassword)]
  );
  return result.rows.length > 0 ? temporaryPassword : null;
}

/**
 * Ends someone's access: their sessions, their admin grant and the API key of
 * their personal crew. Their boards and notes stay.
 */
export async function removeAccount(userId: string): Promise<void> {
  await pool.query(
    `WITH gone AS (DELETE FROM local_accounts WHERE user_id = $1 RETURNING user_id),
          grants AS (DELETE FROM admin_users WHERE user_id IN (SELECT user_id FROM gone))
     UPDATE api_keys SET revoked_at = NOW()
     WHERE revoked_at IS NULL AND team_id IN (
       SELECT t.id FROM teams t JOIN team_members m ON m.team_id = t.id
       WHERE t.is_personal AND m.user_id IN (SELECT user_id FROM gone)
     )`,
    [userId]
  );
}
