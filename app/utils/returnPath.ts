// app/utils/returnPath.ts
// Where to send someone after signing in with a built-in account.

const HOME = "/app/dashboard";

/** The path, if it is one on this instance; the dashboard if it leads elsewhere. */
export function safeReturnPath(returnTo: string | null | undefined): string {
  if (!returnTo) return HOME;
  // A browser reads "\" as "/" and drops tabs and newlines, so "/\t/evil.com"
  // is another site. Resolve it as the browser would, then compare.
  const base = "http://instance.invalid";
  try {
    const url = new URL(returnTo, base);
    if (!returnTo.startsWith("/") || url.origin !== base || url.pathname.startsWith("//")) return HOME;
    return url.pathname + url.search + url.hash;
  } catch {
    return HOME;
  }
}
