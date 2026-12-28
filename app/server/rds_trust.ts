// app/server/rds_trust.ts
// Amazon RDS signs its database certificates with authorities of its own, which
// Node does not trust, so a verified connection to RDS fails until they are
// named. They come with a self-hosted instance (ADR-0030).
import { resolve } from "node:path";

// Relative to where the server is started: the repository, or /app in the image.
export const RDS_CA_FILE = resolve("deploy/rds-ca.pem");

/**
 * The same connection string, naming Amazon's authorities when its host is an
 * RDS or Aurora database. It goes in the string, not the pool's ssl option,
 * because pg drops that option when the string has any SSL parameter.
 */
export function trustAmazonRds(connectionString: string): string {
  const url = new URL(connectionString);
  const host = url.hostname.toLowerCase();
  if (!host.endsWith(".rds.amazonaws.com") || url.searchParams.has("sslrootcert")) return connectionString;
  // RDS Proxy has an ordinary public certificate, which these would not match.
  if (host.includes(".proxy-")) return connectionString;
  url.searchParams.set("sslrootcert", RDS_CA_FILE);
  return url.toString();
}
