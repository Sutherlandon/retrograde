// app/components/ManageAccounts.tsx
// The administrator's list of people on an instance that keeps its own
// accounts (ADR-0029). A temporary password is shown once, after adding someone
// or resetting theirs: there is no mail server to send it through.
import { useEffect, useRef } from "react";
import { useFetcher } from "react-router";
import type { AccountActionResult } from "~/routes/app/admin.accounts";
import type { LocalAccount } from "~/server/local_accounts";

const ACTION = "/app/admin/accounts";
const CELL = "px-4 py-3 border-b dark:border-gray-700";
const INPUT = "border rounded px-3 py-1.5 text-sm border-blue-400 dark:border-blue-800 bg-blue-50 dark:bg-blue-950";

function Outcome({ result }: { result: AccountActionResult | undefined }) {
  if (result?.error) return <p role="alert" className="text-sm text-red-500 mb-4">{result.error}</p>;
  if (result?.removed) return <p role="status" className="text-sm text-green-600 mb-4">{result.removed} can no longer sign in.</p>;
  if (!result?.issued) return null;
  return (
    <div role="status" className="border border-green-600 rounded-lg p-4 mb-4 text-sm">
      <p className="mb-2">
        Temporary password for <strong>{result.issued.email}</strong>. It is shown only now, and they choose their own when they sign in.
      </p>
      <code className="font-mono text-lg select-all">{result.issued.temporaryPassword}</code>
    </div>
  );
}

export default function ManageAccounts({ accounts, currentUserId }: { accounts: LocalAccount[]; currentUserId: string }) {
  const fetcher = useFetcher<AccountActionResult>();
  const formRef = useRef<HTMLFormElement>(null);
  const issued = fetcher.data?.issued;

  useEffect(() => {
    if (issued) formRef.current?.reset();
  }, [issued]);

  const confirmRemoval = (email: string) => (event: React.MouseEvent) => {
    if (!window.confirm(`Remove ${email}? They are signed out at once. Their boards and notes stay.`)) event.preventDefault();
  };

  return (
    <div>
      <h2 className="text-xl font-semibold mb-1">People</h2>
      <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">Everyone who can sign in to this instance.</p>

      <Outcome result={fetcher.data} />

      <div className="overflow-x-auto border rounded-lg mb-6">
        <table className="table-auto w-full">
          <thead>
            <tr>
              <th className="text-left px-4 py-2 border-b-2">Name</th>
              <th className="text-left px-4 py-2 border-b-2">Email</th>
              <th className="px-4 py-2 border-b-2"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((account) => (
              <tr key={account.userId} className="hover:bg-gray-50 dark:hover:bg-gray-800">
                <td className={CELL}>{account.username}</td>
                <td className={CELL}>
                  {account.email}
                  {account.invited && <span className="ml-2 text-xs text-gray-500">has a temporary password</span>}
                </td>
                <td className={`${CELL} text-right`}>
                  {account.userId === currentUserId ? (
                    <a href="/auth/change-password?returnTo=/app/admin/dashboard" className="text-sm text-blue-600 dark:text-blue-400 hover:underline">
                      Change password
                    </a>
                  ) : (
                    <fetcher.Form method="post" action={ACTION} className="inline-flex gap-4">
                      <input type="hidden" name="userId" value={account.userId} />
                      <button name="intent" value="reset" className="text-sm text-blue-600 dark:text-blue-400 hover:underline cursor-pointer">
                        Reset password
                      </button>
                      <button name="intent" value="remove" onClick={confirmRemoval(account.email)} className="text-sm text-red-500 hover:text-red-700 cursor-pointer">
                        Remove
                      </button>
                    </fetcher.Form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="text-sm font-semibold mb-2">Add someone</h3>
      <fetcher.Form ref={formRef} method="post" action={ACTION} className="flex gap-2 items-start flex-wrap">
        <input type="hidden" name="intent" value="add" />
        <input type="text" name="username" placeholder="Name" aria-label="Name" required maxLength={60} className={INPUT} />
        <input type="email" name="email" placeholder="Email" aria-label="Email" required className={INPUT} />
        <button type="submit" className="px-3 py-1.5 border border-transparent bg-blue-600 hover:bg-blue-700 text-white rounded text-sm cursor-pointer">
          Add
        </button>
      </fetcher.Form>
    </div>
  );
}
