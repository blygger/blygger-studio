/** A stand-in for one Worker script behind Cloudflare's Versions and
 * Deployments API, with the behaviours measured on 2026-12-13 against a
 * throwaway Worker (blygger-spec `docs/web-install-update-plan.md` §2):
 *
 * - a version is an immutable snapshot of code and bindings, secret values
 *   included, and reading it withholds secret values;
 * - `keep_bindings` copies the listed types from the newest uploaded version,
 *   whether or not it is serving, and an explicit binding of the same name
 *   replaces the kept one; anything neither kept nor sent is gone;
 * - a secret binding sent without its value is refused.
 *
 * Beside the API it plays the operator's Wrangler commands, which build on the
 * newest uploaded version too: `secret put` (a new version, deployed),
 * `versions upload` (a new version, not deployed), a rollback, and a gradual
 * deployment that splits traffic.
 */
import type { UploadMetadata, VersionInfo, WorkerBinding, WorkerModule, WorkersApi } from '../src/installer/workers-api.ts';

const SECRET_TYPES = ['secret_text', 'secret_key'];
type Runtime = { date: string; flags: string[] };
type Stored = { id: string; bindings: WorkerBinding[]; modules: WorkerModule[]; message: string | null; runtime: Runtime };

export class FakeWorkers {
  readonly versions: Stored[] = [];
  active: { version_id: string; percentage: number }[] = [];

  private add(bindings: WorkerBinding[], modules: WorkerModule[], message: string | null, runtime: Runtime) {
    const id = `version-${this.versions.length + 1}`;
    this.versions.push({ id, bindings: bindings.map((b) => ({ ...b })), modules, message, runtime: { date: runtime.date, flags: [...runtime.flags] } });
    return id;
  }
  private get latest() { return this.versions[this.versions.length - 1]; }
  private find(id: string) {
    const found = this.versions.find((v) => v.id === id);
    if (!found) throw new Error(`no version ${id}`);
    return found;
  }

  /** An installation as Wrangler first deployed it. */
  seed(bindings: WorkerBinding[], modules: WorkerModule[], runtime: Runtime) {
    this.active = [{ version_id: this.add(bindings, modules, null, runtime), percentage: 100 }];
  }

  api(): WorkersApi {
    return {
      activeDeployment: async () => this.active.map((a) => ({ ...a })),
      latestVersionId: async () => this.latest.id,
      version: async (id): Promise<VersionInfo> => {
        const v = this.find(id);
        return { id, message: v.message, bindings: v.bindings.map((b) => (SECRET_TYPES.includes(b.type) ? { type: b.type, name: b.name } : { ...b })) };
      },
      uploadVersion: async (metadata: UploadMetadata, modules) => {
        for (const b of metadata.bindings) if (SECRET_TYPES.includes(b.type) && typeof b.text !== 'string') throw new Error(`binding ${b.name}: a ${b.type} needs its value`);
        const sent = new Set(metadata.bindings.map((b) => b.name));
        const kept = this.latest.bindings.filter((b) => metadata.keep_bindings.includes(b.type) && !sent.has(b.name));
        return this.add([...kept, ...metadata.bindings], modules, metadata.annotations['workers/message'], { date: metadata.compatibility_date, flags: metadata.compatibility_flags ?? [] });
      },
      deploy: async (id) => { this.find(id); this.active = [{ version_id: id, percentage: 100 }]; },
    };
  }

  // ── The operator's Wrangler commands ──────────────────────────────────
  private from(change: (bindings: WorkerBinding[]) => WorkerBinding[]) {
    return this.add(change(this.latest.bindings.map((b) => ({ ...b }))), this.latest.modules, 'wrangler', this.latest.runtime);
  }
  private set(bindings: WorkerBinding[], binding: WorkerBinding) {
    return [...bindings.filter((b) => b.name !== binding.name), binding];
  }
  secretPut(name: string, value: string) {
    this.active = [{ version_id: this.from((b) => this.set(b, { type: 'secret_text', name, text: value })), percentage: 100 }];
  }
  versionsUpload(name: string, value: string) {
    this.from((b) => this.set(b, { type: 'plain_text', name, text: value }));
  }
  gradual(name: string, value: string) {
    const serving = this.active[0].version_id;
    const id = this.from((b) => this.set(b, { type: 'plain_text', name, text: value }));
    this.active = [{ version_id: serving, percentage: 50 }, { version_id: id, percentage: 50 }];
  }
  /** A gradual deployment between two versions that already exist, the newest serving first. */
  splitExisting() {
    if (this.versions.length > 1) this.active = [{ version_id: this.latest.id, percentage: 50 }, { version_id: this.versions[this.versions.length - 2].id, percentage: 50 }];
  }
  /** A gradual deployment to a new version with the given bindings, half the traffic each. */
  splitWith(bindings: WorkerBinding[]) {
    const serving = this.active[0].version_id;
    const id = this.add(bindings, this.latest.modules, 'wrangler', this.latest.runtime);
    this.active = [{ version_id: serving, percentage: 50 }, { version_id: id, percentage: 50 }];
  }
  rollbackTo(index: number) {
    this.active = [{ version_id: this.versions[index].id, percentage: 100 }];
  }

  // ── What the installation sees ─────────────────────────────────────────
  /** The serving version's bindings by name, values included: what the Worker's `env` holds. */
  env(): Record<string, string> {
    return Object.fromEntries(this.find(this.active[0].version_id).bindings.map((b) => [b.name, `${b.type}:${String(b.text ?? b.id ?? b.bucket_name)}`]));
  }
  /** The compatibility date and flags the serving version runs with. */
  runtime(): Runtime { return this.find(this.active[0].version_id).runtime; }
  /** The installation's health endpoint: the release its serving code says it is, unless that code is broken. */
  health() {
    const code = this.find(this.active[0].version_id).modules.map((m) => m.content).join('\n');
    const release = /release (\S+)/.exec(code)?.[1] ?? null;
    return { ok: this.active.length === 1 && !code.includes('BROKEN'), version: release };
  }
}
