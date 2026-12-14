/** This oracle owns the installer's release check: `verifyRelease` decides
 * whether a downloaded release may be used, from its `release.json`, the
 * signature over it, the artifacts and the engine's trusted keys. It owns
 * `src/installer/release.ts`.
 *
 * ```ts
 * verifyRelease(manifest, signature, artifacts, trusted) // → ok, with exactly the listed artifacts, when the named trusted key signed these bytes and every hash matches
 * verifyRelease(manifest, signature, artifacts, trusted) // → refused when any byte of the manifest, the signature or a listed artifact differs, an artifact is missing, or the key is not trusted
 * ```
 *
 * Why is a valid signature not enough? The signature covers `release.json`,
 * not the artifacts. A check that verifies the signature and then trusts
 * whatever `worker.js` arrived beside it deploys a substituted file under a
 * genuine signature; the manifest's SHA-256 for each artifact is what binds
 * the bytes to the signature. And the key must be the one the signature names
 * and one the engine trusts: a signature by one trusted key presented as
 * another's must fail, or a key's identity means nothing at rotation.
 *
 * Decision by Venkatesh Rao (GitHub vgururao), 2026-12-13: blygger-spec
 * docs/web-install-update-plan.md §7.1 U8 (integrity) with §4's signing and
 * key-handover rules. Accepted: the release is used only when the signature
 * verifies under the trusted key it names and every artifact the manifest
 * lists is present with the SHA-256 it lists. Listed only: an accepted check
 * hands back exactly the listed artifacts, byte for byte, and nothing that
 * arrived unlisted.
 *
 * How the oracle knows: the model predicts acceptance from which change the
 * history made after signing and whether the signer is trusted, never from
 * hashes or signatures. The driver signs a real manifest with real Ed25519
 * keys through WebCrypto, applies the change to bytes, and reads the result.
 *
 * Limits: three fixed keys; the law is about which bytes are accepted, not
 * about key generation. A manifest that fails to parse after a valid signature
 * cannot be produced by a signer that signs only JSON, so it is not generated.
 */
import fc from 'fast-check';
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { verifyRelease, type TrustedKey } from '../src/installer/release.ts';

type Tamper = 'none' | 'extra artifact' | 'artifact changed' | 'artifact missing' | 'manifest changed' | 'signature changed' | 'signature malformed' | 'untrusted signer' | 'another key named';
type History = { artifacts: number[][]; signer: number; trusted: boolean[]; tamper: Tamper; at: number };
const TAMPERS: Tamper[] = ['none', 'extra artifact', 'artifact changed', 'artifact missing', 'manifest changed', 'signature changed', 'signature malformed', 'untrusted signer', 'another key named'];

const history: fc.Arbitrary<History> = fc.record({
  artifacts: fc.array(fc.array(fc.integer({ min: 0, max: 255 }), { maxLength: 12 }), { minLength: 1, maxLength: 3 }),
  signer: fc.integer({ min: 0, max: 2 }),
  trusted: fc.tuple(fc.boolean(), fc.boolean(), fc.boolean()).map((t) => [...t], (v) => { if (!Array.isArray(v) || v.length !== 3) throw new Error('not three flags'); return v as [boolean, boolean, boolean]; }),
  tamper: fc.constantFrom(...TAMPERS),
  at: fc.nat({ max: 40 }),
});

// The signer is always trusted unless the history says otherwise; "another
// key named" needs a second trusted key to name.
function resolve(h: History): History {
  const trusted = [...h.trusted];
  trusted[h.signer] = h.tamper !== 'untrusted signer';
  if (h.tamper === 'another key named') trusted[(h.signer + 1) % 3] = true;
  return { ...h, trusted };
}

type Expected = { ok: boolean; listed: string[]; names: string[] };
const NAMES = ['worker.js', 'migrations.json', 'upload-metadata.json'];
// A refusal names the culprit where there is one: the artifact, or the key.
const model = (h: History): Expected => ({
  ok: h.tamper === 'none' || h.tamper === 'extra artifact',
  listed: h.artifacts.map((_, i) => NAMES[i]),
  names: h.tamper === 'artifact changed' || h.tamper === 'artifact missing' ? [NAMES[h.at % h.artifacts.length]] : h.tamper === 'untrusted signer' ? [`key-${h.signer}`] : [],
});

// ── The driver: real keys, real signatures, then the change ────────────────
const PKCS8_ED25519 = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]);
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
async function keyPair(i: number) {
  const seed = new Uint8Array(32).fill(17 * (i + 1));
  const privateKey = await crypto.subtle.importKey('pkcs8', new Uint8Array([...PKCS8_ED25519, ...seed]), 'Ed25519', true, ['sign']);
  const jwk = await crypto.subtle.exportKey('jwk', privateKey);
  const publicKey = Buffer.from(jwk.x!, 'base64url');
  return { privateKey, trusted: { id: `key-${i}`, publicKey: base64(publicKey) } satisfies TrustedKey };
}
const flip = (bytes: Uint8Array<ArrayBuffer>, at: number) => {
  const out = bytes.length ? Uint8Array.from(bytes) : Uint8Array.of(0);
  if (bytes.length) out[at % out.length] ^= 0x01; else out[0] = 1;
  return out;
};

async function driver(h: History, observe: (checkpoint: string, value: unknown) => void) {
  const keys = await Promise.all([0, 1, 2].map(keyPair));
  const files = new Map(h.artifacts.map((bytes, i) => [NAMES[i], Uint8Array.from(bytes)]));
  const sha = async (bytes: Uint8Array<ArrayBuffer>) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  const manifest = { tag: 'v1.0.0', artifacts: await Promise.all([...files].map(async ([name, bytes]) => ({ name, sha256: await sha(bytes) }))) };
  let manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const signed = new Uint8Array(await crypto.subtle.sign('Ed25519', keys[h.signer].privateKey, manifestBytes));
  let signature = JSON.stringify({ keyId: keys[h.signer].trusted.id, signature: base64(signed) });
  const given = new Map(files);
  const target = NAMES[h.at % files.size];
  if (h.tamper === 'extra artifact') given.set('unlisted.js', Uint8Array.of(1, 2, 3));
  if (h.tamper === 'artifact changed') given.set(target, flip(files.get(target)!, h.at));
  if (h.tamper === 'artifact missing') given.delete(target);
  if (h.tamper === 'manifest changed') manifestBytes = new TextEncoder().encode(JSON.stringify({ ...manifest, tag: 'v1.0.1' }));
  if (h.tamper === 'signature changed') signature = JSON.stringify({ keyId: keys[h.signer].trusted.id, signature: base64(flip(signed, h.at)) });
  if (h.tamper === 'signature malformed') signature = signature.slice(0, h.at % signature.length);
  if (h.tamper === 'another key named') signature = JSON.stringify({ keyId: keys[(h.signer + 1) % 3].trusted.id, signature: base64(signed) });
  const trusted = keys.filter((_, i) => h.trusted[i]).map((k) => k.trusted);
  const result = await verifyRelease(manifestBytes, signature, given, trusted).then(
    (r) => (r.ok ? { ok: true, artifacts: [...r.artifacts].map(([name, bytes]) => [name, hex(bytes)]).sort() } : { ok: false, reason: r.reason }),
    (e: unknown) => ({ thrown: String((e as Error)?.message ?? e) }),
  );
  observe('check', { result, provided: [...files].map(([name, bytes]) => [name, hex(bytes)]).sort() });
}

// ── The checks ─────────────────────────────────────────────────────────────
const ACCEPTED = 'accepted only when signed and intact';
const LISTED = 'only listed artifacts';
type Seen = { result: { ok?: boolean; artifacts?: string[][]; reason?: string; thrown?: string }; provided: string[][] };
const seen = (trace: readonly Observation[]) => trace.find((o) => o.checkpoint === 'check')!.value as Seen;
const checkAccepted = (_h: History, trace: readonly Observation[], expected: Expected) => {
  const { result } = seen(trace);
  const reason = result.ok ? '' : String(result.reason ?? '');
  return differs('check', ACCEPTED,
    { ok: result.ok ?? `threw: ${result.thrown}`, explained: result.ok || reason.length > 0, names: expected.names.filter((n) => reason.includes(n)) },
    { ok: expected.ok, explained: true, names: expected.ok ? [] : expected.names }) ?? pass;
};
const checkListed = (_h: History, trace: readonly Observation[], expected: Expected) => {
  const { result, provided } = seen(trace);
  if (!result.ok) return pass;
  return differs('check', LISTED, result.artifacts, provided.filter(([name]) => expected.listed.includes(name))) ?? pass;
};

const base: History = { artifacts: [[1, 2, 3], [4, 5], [6]], signer: 0, trusted: [true, false, false], tamper: 'none', at: 1 };
const constructed = TAMPERS.map((tamper) => ({ name: tamper, enters: [tamper], build: () => ({ ...base, tamper }) }));
const histories = { arbitrary: history, runs: 60, fixedSeeds: [20261214], constructed, states: TAMPERS };
const reached = (h: History) => [h.tamper];
const authority = 'Decision by Venkatesh Rao (GitHub vgururao), 2026-12-13: blygger-spec docs/web-install-update-plan.md §7.1 U8 with §4 (signed release.json listing each artifact’s SHA-256; a list of trusted keys named by id).';
const limits = 'Three fixed Ed25519 keys; artifacts of up to 12 bytes. A manifest that is not JSON yet carries a valid signature is not generated.';
const corrupt = (change: (s: Seen) => Seen) => (trace: readonly Observation[]) => trace.map((o) => (o.checkpoint === 'check' ? { ...o, value: change(o.value as Seen) } : o));

oracleProperty({
  id: 'installer-release-accepted', owns: ['src/installer/release.ts'], histories, resolve, model, reached, driver, check: checkAccepted,
  law: { statement: 'For every release, verifyRelease accepts exactly when the signature verifies, over the manifest bytes, under the trusted key it names, and every artifact the manifest lists is present with the SHA-256 it lists; a refusal says why, naming the artifact or the untrusted key where one is at fault.', authority, limits },
  calibrations: [
    { name: 'substituted worker.js accepted', law: ACCEPTED, history: { constructed: 'artifact changed' }, corrupt: corrupt((s) => ({ ...s, result: { ok: true, artifacts: s.provided } })) },
    { name: 'genuine release refused', law: ACCEPTED, history: { constructed: 'none' }, corrupt: corrupt((s) => ({ ...s, result: { ok: false, reason: 'refused' } })) },
    { name: 'refusal that names nothing', law: ACCEPTED, history: { constructed: 'artifact missing' }, corrupt: corrupt((s) => ({ ...s, result: { ok: false, reason: 'refused' } })) },
  ],
});

oracleProperty({
  id: 'installer-release-listed', owns: ['src/installer/release.ts'], histories, resolve, model, reached, driver, check: checkListed,
  law: { statement: 'For every release verifyRelease accepts, it hands back exactly the artifacts the manifest lists, byte for byte, and nothing that arrived unlisted.', authority, limits },
  calibrations: [{ name: 'unlisted file handed back', law: LISTED, history: { constructed: 'extra artifact' }, corrupt: corrupt((s) => ({ ...s, result: { ok: true, artifacts: [...s.provided, ['unlisted.js', '010203']].sort() } })) }],
});
