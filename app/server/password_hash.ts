// app/server/password_hash.ts
// Password hashing for built-in accounts (ADR-0029): scrypt from Node's own
// crypto, so the image carries no native module. The cost parameters are
// stored with each hash, so they can be raised later without a migration.
import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";

// OWASP's scrypt setting for 32 MiB per hash (N=2^15, r=8, p=3).
const LOG_N = 15;
const R = 8;
const P = 3;
const KEY_BYTES = 32;

function derive(password: string, salt: Buffer, logN: number, r: number, p: number, bytes: number): Promise<Buffer> {
  const N = 2 ** logN;
  return new Promise((resolve, reject) => {
    // NFKC, so an accented password matches however the keyboard composed it.
    scrypt(password.normalize("NFKC"), salt, bytes, { N, r, p, maxmem: 256 * N * r }, (error, key) =>
      error ? reject(error) : resolve(key)
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, LOG_N, R, P, KEY_BYTES);
  return ["scrypt", LOG_N, R, P, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, logN, r, p, salt, key] = stored.split("$");
  if (scheme !== "scrypt" || !key) return false;
  const expected = Buffer.from(key, "base64");
  const actual = await derive(password, Buffer.from(salt, "base64"), Number(logN), Number(r), Number(p), expected.length);
  return timingSafeEqual(actual, expected);
}

// No 0/O or 1/l/I: these are read off one screen and typed into another.
const ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A one-time password an administrator hands to someone, e.g. "k3Fp-9sTq-XwLe-7bHn". */
export function generateTemporaryPassword(): string {
  const group = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return [group(), group(), group(), group()].join("-");
}
