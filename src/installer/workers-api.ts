// The installer's view of one Worker script through Cloudflare's Versions and
// Deployments API (`/accounts/{account}/workers/scripts/{script}/…`).
//
// Measured on 2026-12-13 against a throwaway Worker (blygger-spec
// `docs/web-install-update-plan.md` §2): an uploaded version is an immutable
// snapshot of its code and bindings, secret values included; `keep_bindings`
// copies the listed binding types from the newest *uploaded* version, not from
// the version that is serving; a type not listed and not sent is dropped
// without an error; a binding sent explicitly replaces a kept one of the same
// name. Reading a version returns its bindings with secret values withheld.

/** A binding as the API describes it. Secrets are read without their value. */
export interface WorkerBinding {
  type: string;
  name: string;
  [field: string]: unknown;
}

export interface VersionInfo {
  id: string;
  bindings: WorkerBinding[];
  /** The version's `workers/message` annotation, where the engine records who made it. */
  message: string | null;
}

export interface UploadMetadata {
  main_module: string;
  compatibility_date: string;
  compatibility_flags?: string[];
  bindings: WorkerBinding[];
  keep_bindings: string[];
  annotations: { "workers/message": string };
}

export interface WorkerModule {
  name: string;
  content: string;
  type: string;
}

export interface WorkersApi {
  /** The versions serving traffic and their shares. */
  activeDeployment(): Promise<{ version_id: string; percentage: number }[]>;
  /** The newest uploaded version, deployed or not. */
  latestVersionId(): Promise<string>;
  version(id: string): Promise<VersionInfo>;
  uploadVersion(metadata: UploadMetadata, modules: WorkerModule[]): Promise<string>;
  /** Sends all traffic to one version. */
  deploy(versionId: string): Promise<void>;
}
