import { describe, it, expect } from "vitest";
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { RDS_CA_FILE, trustAmazonRds } from "./rds_trust";

const caParam = (url: string) => new URL(trustAmazonRds(url)).searchParams.get("sslrootcert");

describe("trustAmazonRds", () => {
  it.each([
    ["an RDS instance", "retro.abc123.us-west-2.rds.amazonaws.com"],
    ["an Aurora cluster", "retro.cluster-abc123.us-east-1.rds.amazonaws.com"],
    ["GovCloud", "retro.abc123.us-gov-west-1.rds.amazonaws.com"],
    ["a name typed in capitals", "Retro.abc123.us-west-2.RDS.amazonaws.com"],
  ])("adds Amazon's certificate authorities for %s", (_, host) => {
    expect(caParam(`postgresql://u:p@${host}:5432/retro`)).toBe(RDS_CA_FILE);
  });

  it("keeps the rest of the address, including an encoded password and sslmode", () => {
    const url = new URL(trustAmazonRds("postgresql://u:p%40ss%2Fw@retro.abc.us-west-2.rds.amazonaws.com/retro?sslmode=verify-full"));
    expect(url.password).toBe("p%40ss%2Fw");
    expect(url.pathname).toBe("/retro");
    expect(url.searchParams.get("sslmode")).toBe("verify-full");
    expect(url.searchParams.get("sslrootcert")).toBe(RDS_CA_FILE);
  });

  it.each([
    ["another database", "postgresql://u:p@db.corp:5432/retro"],
    ["a look-alike host", "postgresql://u:p@db.rds.amazonaws.com.evil.example/retro"],
    // RDS Proxy has an ordinary public certificate, which this list would refuse.
    ["RDS Proxy", "postgresql://u:p@retro.proxy-abc123.us-west-2.rds.amazonaws.com/retro"],
    ["an RDS Proxy endpoint", "postgresql://u:p@ro.endpoint.proxy-abc123.us-west-2.rds.amazonaws.com/retro"],
    ["an authority the operator chose", "postgresql://u:p@r.abc.us-west-2.rds.amazonaws.com/retro?sslrootcert=/certs/mine.pem"],
  ])("leaves %s alone", (_, url) => {
    expect(trustAmazonRds(url)).toBe(url);
  });
});

describe("the certificate file", () => {
  const certificates = readFileSync(RDS_CA_FILE, "utf8")
    .match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g)!
    .map((pem) => new X509Certificate(pem));

  it.each(["us-east-1", "us-west-2", "us-gov-west-1", "us-gov-east-1"])("has a root for %s, self-signed by Amazon RDS", (region) => {
    const roots = certificates.filter((c) => c.subject === c.issuer && c.subject.includes(`Amazon RDS ${region} Root CA`));
    expect(roots.length).toBeGreaterThan(0);
    expect(roots.every((root) => root.verify(root.publicKey))).toBe(true);
  });

  it("holds nothing but Amazon RDS authorities", () => {
    expect(certificates.every((c) => c.ca && c.subject.includes("OU=Amazon RDS"))).toBe(true);
  });
});
