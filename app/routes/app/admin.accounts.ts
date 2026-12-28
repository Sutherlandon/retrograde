// app/routes/app/admin.accounts.ts
// Adding people, resetting passwords and removing people, for built-in
// accounts (ADMIN-006 to ADMIN-008, ADR-0030). Site admins only; 404 wherever
// an identity provider keeps the accounts.
import { adminEmail, passwordSignIn } from "~/server/db_config";
import { createAccount, getAccountEmail, normalizeEmail, removeAccount, resetPassword } from "~/server/local_accounts";
import { logMetric } from "~/server/logger";
import { requireSiteAdmin } from "~/server/require_site_admin";

export interface AccountActionResult {
  error?: string;
  /** Shown once, for the administrator to pass on. */
  issued?: { email: string; temporaryPassword: string };
  removed?: string;
}

const MAX_USERNAME_LENGTH = 60;

async function add(form: FormData, adminId: string): Promise<AccountActionResult> {
  const email = normalizeEmail(String(form.get("email") ?? ""));
  const username = String(form.get("username") ?? "").trim();
  if (!/^[^\s@,]+@[^\s@,]+$/.test(email) || email.length > 255) return { error: "Enter an email address." };
  if (!username || username.length > MAX_USERNAME_LENGTH) {
    return { error: `Enter a name of up to ${MAX_USERNAME_LENGTH} characters.` };
  }
  const result = await createAccount({ email, username });
  if ("error" in result) return result;
  logMetric("Add Account", { adminId });
  return { issued: { email, temporaryPassword: result.temporaryPassword } };
}

export async function action({ request }: { request: Request }): Promise<AccountActionResult> {
  if (!passwordSignIn) throw new Response("Not Found", { status: 404 });
  const admin = await requireSiteAdmin(request);
  const form = await request.formData();
  const intent = form.get("intent");
  if (intent === "add") return add(form, admin.id);

  const userId = String(form.get("userId") ?? "");
  const email = await getAccountEmail(userId);
  if (!email) return { error: "That account no longer exists." };

  if (intent === "reset") {
    if (userId === admin.id) return { error: "Change your own password from the account menu." };
    const temporaryPassword = await resetPassword(userId);
    if (!temporaryPassword) return { error: "That account no longer exists." };
    logMetric("Reset Password", { adminId: admin.id, targetUserId: userId });
    return { issued: { email, temporaryPassword } };
  }

  if (intent === "remove") {
    if (email === adminEmail) {
      return { error: `${email} is the administrator set by ADMIN_EMAIL and would come back at the next restart. Change ADMIN_EMAIL first.` };
    }
    await removeAccount(userId);
    logMetric("Remove Account", { adminId: admin.id, targetUserId: userId });
    return { removed: email };
  }

  throw new Response("Bad Request", { status: 400 });
}
