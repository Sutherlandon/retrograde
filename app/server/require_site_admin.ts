// app/server/require_site_admin.ts
// The guard on every action only a site admin may take: managing admins, and
// managing people where Retrograde keeps the accounts.
import { requireRegisteredUser } from "~/hooks/useAuth";
import { checkSiteAdmin } from "./site_admin";

export async function requireSiteAdmin(request: Request) {
  const user = await requireRegisteredUser(request);

  const { isSiteAdmin, externalId } = await checkSiteAdmin(user.id);

  if (!isSiteAdmin || !externalId) {
    throw new Response("Forbidden", { status: 403 });
  }

  return { ...user, externalId };
}
