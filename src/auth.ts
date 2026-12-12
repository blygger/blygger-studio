// Owner-only cookie auth — v0.1-plan §3.2.
// Cookie value: expiry plus HMAC of the expiry and configured owner password.
// Resetting either root credential invalidates existing owner sessions.

import type { Env } from "./types.ts";
import { hex, normalizeMount } from "./util.ts";

export const COOKIE_NAME = "blyg_session";
const SESSION_SECONDS = 30 * 24 * 3600;

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return hex(new Uint8Array(sig));
}

/** Constant-time equality of two strings (compares SHA-256 digests, so length never leaks). */
async function timingSafeEqualStr(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  return (crypto.subtle as unknown as { timingSafeEqual(x: ArrayBuffer, y: ArrayBuffer): boolean })
    .timingSafeEqual(da, db);
}

export async function checkPassword(env: Env, password: string): Promise<boolean> {
  if (typeof env.OWNER_PASSWORD !== "string" || env.OWNER_PASSWORD.length === 0) return false;
  return timingSafeEqualStr(env.OWNER_PASSWORD, password);
}

/**
 * The owner cookie's path is the mount (ROADMAP row 165, studio#187 part 1), so
 * a studio mounted beside another app on one origin neither sends its owner
 * cookie to that app nor receives the app's. `Path=/blyg` matches `/blyg` and
 * everything under `/blyg/`, never `/blygfoo` (RFC 6265 §5.1.4). Every route
 * that reads it lives under the mount; only the deprecated host-root `/api`
 * alias does not, and it keeps bearer tokens. A root mount keeps `Path=/`.
 */
export function sessionCookiePath(env: Pick<Env, "MOUNT">): string {
  return normalizeMount(env.MOUNT) || "/";
}

const clearAt = (path: string) => `${COOKIE_NAME}=; Path=${path}; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

export async function issueSessionCookie(env: Env, authenticatedAt = Date.now()): Promise<string> {
  const expiry = Math.floor(authenticatedAt / 1000) + SESSION_SECONDS;
  const sig = await hmacHex(env.COOKIE_SECRET, JSON.stringify(["owner-session-v2", String(expiry), env.OWNER_PASSWORD]));
  const value = `${expiry}.${sig}`;
  return `${COOKIE_NAME}=${value}; Path=${sessionCookiePath(env)}; Max-Age=${SESSION_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
}

/**
 * Clears the owner cookie at its path. A mounted node also clears the
 * `Path=/` cookie builds before 0.78.0 set, which would otherwise keep
 * signing the owner in after a sign-out. Sign-in leaves that old cookie be:
 * browsers send the mount's cookie first (longer path, RFC 6265 §5.4), which
 * is the one verified, and a second same-named Set-Cookie at sign-in would
 * defeat any client that keeps cookies by name alone.
 */
export function clearSessionCookie(env: Pick<Env, "MOUNT">): string[] {
  const path = sessionCookiePath(env);
  return path === "/" ? [clearAt("/")] : [clearAt(path), clearAt("/")];
}

export async function verifySession(env: Env, cookieHeader: string | undefined): Promise<boolean> {
  if (!cookieHeader || typeof env.OWNER_PASSWORD !== "string" || env.OWNER_PASSWORD.length === 0) return false;
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([^;]+)`));
  if (!match) return false;
  const [expiryStr, sig] = match[1].split(".");
  if (!expiryStr || !sig) return false;
  const expiry = Number(expiryStr);
  if (!Number.isInteger(expiry) || expiry * 1000 < Date.now()) return false;
  const expected = await hmacHex(env.COOKIE_SECRET, JSON.stringify(["owner-session-v2", expiryStr, env.OWNER_PASSWORD]));
  return timingSafeEqualStr(sig, expected);
}

/** Authentication time comes from the signed owner cookie, not bridge creation. */
export async function sessionAuthenticatedAt(env: Env, cookieHeader: string | undefined): Promise<Date | null> {
  if (!await verifySession(env, cookieHeader)) return null;
  const value = cookieHeader!.match(new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([^;]+)`))![1];
  return new Date((Number(value.split('.')[0]) - SESSION_SECONDS) * 1000);
}
