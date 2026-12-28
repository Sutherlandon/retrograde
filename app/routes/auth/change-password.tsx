// app/routes/auth/change-password.tsx
// Choosing a new password for a built-in account (AUTH-006, ADR-0030): after
// signing in with a temporary one, or from the account menu, where the current
// password is asked for again.
import { Form, redirect, useActionData, useLoaderData } from "react-router";
import AuthCard, { AuthField } from "~/components/AuthCard";
import Button from "~/components/Button";
import { requireRegisteredUser } from "~/hooks/useAuth";
import { commitSession, getSession } from "~/session.server";
import { MIN_PASSWORD_LENGTH, passwordSignIn, siteLogo } from "~/server/db_config";
import { changePassword, getAccountEmail, signIn } from "~/server/local_accounts";
import { logMetric } from "~/server/logger";
import { ensurePersonalTeam } from "~/server/team_model";
import { safeReturnPath } from "~/utils/returnPath";

export const meta = () => [{ title: "Change password – Retrograde" }];

const MAX_PASSWORD_LENGTH = 200;

function requirePasswordSignIn() {
  if (!passwordSignIn) throw new Response("Not Found", { status: 404 });
}

type Pending = { userId: string; version: number };

export async function loader({ request }: { request: Request }) {
  requirePasswordSignIn();
  const session = await getSession(request.headers.get("Cookie"));
  const pending = session.get("passwordChange") as Pending | undefined;
  if (!pending) await requireRegisteredUser(request);
  const returnTo = safeReturnPath(new URL(request.url).searchParams.get("returnTo"));
  return { siteLogo, returnTo, temporary: Boolean(pending), minLength: MIN_PASSWORD_LENGTH };
}

function refuse(error: string) {
  return Response.json({ error }, { status: 422 });
}

// Whose password to change: whoever just used a temporary one, or the
// signed-in user once they have given the current one again.
async function accountToChange(request: Request, pending: Pending | undefined, current: string): Promise<Pending | null> {
  if (pending) return pending;
  const user = await requireRegisteredUser(request);
  const email = await getAccountEmail(user.id);
  return email ? signIn(email, current) : null;
}

export async function action({ request }: { request: Request }) {
  requirePasswordSignIn();
  const session = await getSession(request.headers.get("Cookie"));
  const pending = session.get("passwordChange") as Pending | undefined;
  const form = await request.formData();
  const next = String(form.get("newPassword") ?? "");

  if (next.length < MIN_PASSWORD_LENGTH) return refuse(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
  if (next.length > MAX_PASSWORD_LENGTH) return refuse(`Use at most ${MAX_PASSWORD_LENGTH} characters.`);
  if (next !== String(form.get("confirmPassword") ?? "")) return refuse("The two new passwords don't match.");

  const account = await accountToChange(request, pending, String(form.get("currentPassword") ?? ""));
  if (!account) return refuse("That isn't your current password.");

  const version = await changePassword(account.userId, account.version, next);
  session.unset("passwordChange");
  if (version === null) {
    // Reset or removed since this page opened: start again.
    return redirect("/auth/sign-in", { headers: { "Set-Cookie": await commitSession(session) } });
  }

  session.set("userId", account.userId);
  session.set("accountVersion", version);
  logMetric("Password Changed", { userId: account.userId });
  await ensurePersonalTeam(account.userId);
  const returnTo = safeReturnPath(String(form.get("returnTo") ?? ""));
  return redirect(returnTo, { headers: { "Set-Cookie": await commitSession(session) } });
}

export default function ChangePassword() {
  const { siteLogo, returnTo, temporary, minLength } = useLoaderData<typeof loader>();
  const failed = useActionData() as { error: string } | undefined;

  return (
    <AuthCard title={temporary ? "Choose your password" : "Change your password"} siteLogo={siteLogo}>
      <Form method="post" className="flex flex-col gap-4">
        <input type="hidden" name="returnTo" value={returnTo} />
        {!temporary && (
          <AuthField label="Current password" type="password" name="currentPassword" autoComplete="current-password" />
        )}
        <AuthField label={`New password (at least ${minLength} characters)`} type="password" name="newPassword" autoComplete="new-password" />
        <AuthField label="New password again" type="password" name="confirmPassword" autoComplete="new-password" />
        {failed && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{failed.error}</p>}
        <Button type="submit" as="button" color="primary" text="Save password" className="w-full" />
        <p className="text-sm text-gray-500 dark:text-gray-400">This signs you out everywhere else.</p>
      </Form>
    </AuthCard>
  );
}
