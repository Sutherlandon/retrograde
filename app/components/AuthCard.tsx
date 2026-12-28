// app/components/AuthCard.tsx
// The page around the built-in sign-in forms (ADR-0030): the Retrograde mark,
// the company's logo when there is one, and a card for the form.
import type { ReactNode } from "react";
import { Logo } from "~/images/icons";
import type { SiteLogo } from "~/server/db_config";

export default function AuthCard({ title, siteLogo, children }: { title: string; siteLogo: SiteLogo | null; children: ReactNode }) {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-6 p-4 bg-gradient-to-b from-sky-400 to-white dark:from-black dark:to-gray-900">
      <div className="flex items-center">
        <Logo size="2xl" className="mr-2" />
        <div className="text-2xl font-bold">Retrograde</div>
        {siteLogo && (
          <div className="ml-4 border-l-2 border-gray-900 dark:border-gray-100 px-4 py-1">
            <img src={siteLogo.light} alt={siteLogo.alt} className="h-8 dark:hidden" />
            <img src={siteLogo.dark} alt={siteLogo.alt} className="h-8 hidden dark:block" />
          </div>
        )}
      </div>
      <div className="w-full max-w-sm rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg p-6">
        <h1 className="text-xl font-semibold mb-4">{title}</h1>
        {children}
      </div>
    </main>
  );
}

export function AuthField({ label, ...input }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}
      <input
        {...input}
        required
        className="border rounded px-3 py-2 text-base font-normal border-blue-400 dark:border-blue-800 bg-blue-50 dark:bg-blue-950"
      />
    </label>
  );
}
