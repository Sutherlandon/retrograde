// app/server/site_admin.ts
// Who the site admins are: the accounts the environment names, through
// SITE_ADMIN_IDS or, on a self-hosted instance, ADMIN_EMAIL (ADR-0030). The
// admins they grant in the app live in admin_model.ts.
import { adminEmail, pool, selfHosted, siteAdminIds } from "./db_config";

interface SiteAdminCheck {
  isSiteAdmin: boolean;
  externalId: string | undefined;
}

export async function checkSiteAdmin(userId: string): Promise<SiteAdminCheck> {
  const result = await pool.query("SELECT external_id FROM users WHERE id = $1", [userId]);
  const externalId: string | undefined = result.rows[0]?.external_id;
  if (externalId && siteAdminIds.includes(externalId)) return { isSiteAdmin: true, externalId };
  const isSiteAdmin = selfHosted && adminEmail ? await hasAdminEmail(userId, adminEmail) : false;
  return { isSiteAdmin, externalId };
}

// Only an address the identity provider says is verified. Many let people type
// any address into their own profile, and one typed there must not make its
// owner the administrator.
async function hasAdminEmail(userId: string, email: string): Promise<boolean> {
  const result = await pool.query(
    "SELECT 1 FROM users WHERE id = $1 AND lower(email) = $2 AND email_verified AND NOT is_anonymous",
    [userId, email]
  );
  return result.rows.length > 0;
}

/**
 * What to log when ADMIN_EMAIL signs in but its provider did not mark the
 * address verified, which some never do: the operator needs the account's id
 * for SITE_ADMIN_IDS, and has no other way to see it.
 */
export function unverifiedAdminNotice(profile: { sub?: unknown; email?: unknown; email_verified?: unknown }): string | null {
  if (!selfHosted || !adminEmail || profile.email_verified === true) return null;
  if (typeof profile.email !== "string" || profile.email.toLowerCase() !== adminEmail) return null;
  return (
    `[auth] ${adminEmail} signed in, but the identity provider did not mark the address as verified, ` +
    `so it is not an administrator. If this is the right person, set SITE_ADMIN_IDS=${JSON.stringify(profile.sub)} (without the quotes) and restart.`
  );
}
