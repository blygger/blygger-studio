// Checking a release before the engine uses any of it (blygger-spec
// `docs/web-install-update-plan.md` §4). Owned by
// `test-oracles/installer-release.oracle.test.ts`.
//
// A release's `release.json` lists every artifact with its SHA-256, and
// `release.json.sig` is an Ed25519 signature over those exact bytes, naming the
// key that made it. The engine holds a list of trusted keys rather than one, so
// a change of maintainer or a rotation is a release signed by the old key that
// adds the new one (§4, key handover). WebCrypto verifies Ed25519 in Workers
// and Node alike, so the same check runs in the hosted service, the updater
// Worker and the CLI.

export interface TrustedKey {
  id: string;
  /** The raw 32-byte Ed25519 public key, base64. */
  publicKey: string;
}

export interface ReleaseManifest {
  tag: string;
  artifacts: { name: string; sha256: string }[];
  [field: string]: unknown;
}

export type ReleaseCheck =
  | { ok: true; manifest: ReleaseManifest; artifacts: Map<string, Uint8Array<ArrayBuffer>> }
  | { ok: false; reason: string };

const refuse = (reason: string): ReleaseCheck => ({ ok: false, reason });
const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
const hex = (data: ArrayBuffer) => [...new Uint8Array(data)].map((b) => b.toString(16).padStart(2, "0")).join("");

/**
 * Accepts a release only when `signature` verifies over the exact manifest
 * bytes under the trusted key it names, and every artifact the manifest lists
 * is present with the SHA-256 it lists. Hands back only the listed artifacts.
 */
export async function verifyRelease(manifest: Uint8Array<ArrayBuffer>, signature: string, artifacts: ReadonlyMap<string, Uint8Array<ArrayBuffer>>, trusted: readonly TrustedKey[]): Promise<ReleaseCheck> {
  let signed: { keyId?: unknown; signature?: unknown };
  try {
    signed = JSON.parse(signature);
  } catch {
    return refuse("release.json.sig is not a signature file");
  }
  const key = trusted.find((k) => k.id === signed.keyId);
  if (!key || typeof signed.signature !== "string") return refuse(`the release is signed by ${JSON.stringify(signed.keyId)}, which this engine does not trust`);
  const publicKey = await crypto.subtle.importKey("raw", bytes(key.publicKey), "Ed25519", false, ["verify"]);
  if (!(await crypto.subtle.verify("Ed25519", publicKey, bytes(signed.signature), manifest))) return refuse(`release.json does not match its signature by ${key.id}`);
  const parsed = JSON.parse(new TextDecoder().decode(manifest)) as ReleaseManifest;
  const listed = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const { name, sha256 } of parsed.artifacts) {
    const file = artifacts.get(name);
    if (!file) return refuse(`${name} is listed in release.json but missing`);
    if (hex(await crypto.subtle.digest("SHA-256", file)) !== sha256) return refuse(`${name} does not match the SHA-256 in release.json`);
    listed.set(name, file);
  }
  return { ok: true, manifest: parsed, artifacts: listed };
}
