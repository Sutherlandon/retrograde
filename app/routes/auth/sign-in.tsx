// app/routes/auth/sign-in.tsx
// Signing in with a built-in account (AUTH-005, ADR-0030). 404 wherever people
// sign in through an identity provider, the hosted service included.
import { Form, redirect, useActionData, useLoaderData } from "react-router";
import AuthCard, { AuthField } from "~/components/AuthCard";
import Button from "~/components/Button";
import { commitSession, getSession } from "~/session.server";
import { passwordSignIn, siteLogo } from "~/server/db_config";
import { LOCK_MINUTES, MAX_FAILED_ATTEMPTS, signIn } from "~/server/local_accounts";
import { logMetric } from "~/server/logger";
import { ensurePersonalTeam } from "~/server/team_model";
import { safeReturnPath } from "~/utils/returnPath";

export const meta = () => [{ title: "Sign in – Retrograde" }];

function requirePasswordSignIn() {
  if (!passwordSignIn) throw new Response("Not Found", { status: 404 });
}

export async function loader({ request }: { request: Request }) {
  requirePasswordSignIn();
  return { siteLogo, returnTo: safeReturnPath(new URL(request.url).searchParams.get("returnTo")) };
}

export async function action({ request }: { request: Request }) {
  requirePasswordSignIn();
  const form = await request.formData();
  const email = String(form.get("email") ?? "");
  const returnTo = safeReturnPath(String(form.get("returnTo") ?? ""));

  const account = await signIn(email, String(form.get("password") ?? ""));
  if (!account) {
    logMetric("Sign-in Refused");
    return Response.json(
      {
        email,
        error: `Wrong email or password. After ${MAX_FAILED_ATTEMPTS} wrong tries an account is locked for ${LOCK_MINUTES} minutes.`,
      },
      { status: 401 }
    );
  }

  const session = await getSession(request.headers.get("Cookie"));
  if (account.mustChange) {
    // Not signed in yet: a temporary password only opens the page that replaces it.
    session.unset("userId");
    session.set("passwordChange", { userId: account.userId, version: account.version });
    const headers = { "Set-Cookie": await commitSession(session) };
    return redirect(`/auth/change-password?returnTo=${encodeURIComponent(returnTo)}`, { headers });
  }

  session.unset("passwordChange");
  session.set("userId", account.userId);
  session.set("accountVersion", account.version);
  logMetric("Login", { userId: account.userId });
  await ensurePersonalTeam(account.userId);
  return redirect(returnTo, { headers: { "Set-Cookie": await commitSession(session) } });
}

export default function SignIn() {
  const { siteLogo, returnTo } = useLoaderData<typeof loader>();
  const failed = useActionData() as { email: string; error: string } | undefined;

  return (
    <AuthCard title="Sign in" siteLogo={siteLogo}>
      <Form method="post" className="flex flex-col gap-4">
        <input type="hidden" name="returnTo" value={returnTo} />
        <AuthField label="Email" type="email" name="email" autoComplete="username" defaultValue={failed?.email} autoFocus />
        <AuthField label="Password" type="password" name="password" autoComplete="current-password" />
        {failed && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{failed.error}</p>}
        <Button type="submit" as="button" color="primary" text="Sign in" className="w-full" />
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Forgot your password? Ask your Retrograde administrator for a new one.
        </p>
      </Form>
    </AuthCard>
  );
}
