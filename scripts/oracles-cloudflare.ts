/** Test-only adapter for @tanstack/oracles 0.0.7.
 * Workerd has a virtual filesystem and immutable builtin module namespaces.
 * Keep the framework's instrumentation, assertions, verdicts and routes intact;
 * send its capture writes to the host through a local Miniflare service binding.
 * All Worker tests are conservatively I/O-bound: Node resource enumeration and
 * idle detection cannot describe D1/R2 RPC. Consequently work-ratio and Node
 * idleness classifications are unavailable for this runtime.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, realpathSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { cloudflareTest } from '@cloudflare/vitest-plugin';
import type { Plugin } from 'vite';
import type { PoolWorker } from 'vitest/node';

export function detachCloudflareListenerOnStop(worker: PoolWorker): PoolWorker {
  const on = worker.on.bind(worker);
  const off = worker.off.bind(worker);
  const stop = worker.stop.bind(worker);
  let messageListener: Parameters<PoolWorker['on']>[1] | undefined;

  worker.on = (event, listener) => {
    on(event, listener);
    if (event === 'message') messageListener = listener;
  };
  worker.off = (event, listener) => {
    off(event, listener);
    if (event === 'message' && messageListener === listener) messageListener = undefined;
  };
  worker.stop = () => {
    if (messageListener) worker.off('message', messageListener);
    return stop();
  };
  return worker;
}

export function cloudflareOracleTest(options: Parameters<typeof cloudflareTest>[0], lazyEntrypoint = false): Plugin {
  const plugin = cloudflareTest(options);
  if (lazyEntrypoint) {
    // In Cloudflare's pinned plugin, setMain only adds a side-effect import
    // to cloudflare:test. The pool still resolves SELF and named entrypoints
    // against the real Worker when a test calls them.
    if (typeof plugin.api?.setMain !== 'function') throw new Error('Revalidate the lazy Cloudflare test entrypoint with this plugin version.');
    plugin.api.setMain = () => {};
  }
  const configure = plugin.configureVitest;
  if (!process.env.ORACLE_GAPS_STATE || typeof configure !== 'function') return plugin;

  plugin.configureVitest = function (context) {
    configure.call(this, context);
    const pool = context.project.config.poolRunner;
    if (pool?.name !== 'cloudflare-pool') return;
    // Cloudflare's pool (1.4.11) clears its socket while an incoming module
    // RPC may still reach its listener. Detach it before closing the socket.
    const createWorker = pool.createPoolWorker.bind(pool);
    pool.createPoolWorker = options => detachCloudflareListenerOnStop(createWorker(options));
  };
  return plugin;
}

const captureDigest = '530ce3c31cca50450c4bca66eed3659d9a50e61c57baa128577afb815405b083';
const baselineCaptureDigest = '2df2f1bafc9bc9611f7c27ac7338638ae7a6204ac9a4574380f93a8ec4786ffb';
export function cloudflareOracleCapture(): Plugin {
  return {
    name: 'blygger-cloudflare-oracle-capture', enforce: 'pre',
    transform(code, id) {
      // A common basename in another package is not a framework module.
      const module = id.split('?')[0].replaceAll('\\', '/');
      const harness = /\/(?:node_modules\/@tanstack\/oracles\/oracle-gaps|\.oracle-gaps-\d+)\/(?:inputs|capture-setup)\.mjs$/.test(module);
      if (/\/node_modules\/@tanstack\/oracles\/dist\/esm\/oracle-replay-witness\.js$/.test(module)) {
        if (createHash('sha256').update(code.replace(/^\/\/# sourceMappingURL=.*$/gm, '').trimEnd()).digest('hex') !== 'e8ac794476ee109875f36d84b6cae2a3aea4b8464187e7c5f3b086631fed756d') throw new Error('The oracle replay witness changed. Revalidate the Cloudflare adapter.');
        return code.replace('import { appendFileSync } from "node:fs";', `import { afterAll as afterOracleReplay } from 'vitest';
let witnessWrites = Promise.resolve();
const appendFileSync = (file, data) => {
  witnessWrites = witnessWrites.then(async () => {
    const { env } = await import('cloudflare:test');
    await env.ORACLE_GAPS_CAPTURE.fetch(new Request('https://capture.test/', {
      method: 'POST', body: JSON.stringify({ file, data }),
    }));
  }).catch(() => {});
};
afterOracleReplay(async () => { await witnessWrites; });`);
      }
      if (!harness) return;
      if (module.endsWith('/inputs.mjs')) {
        if (createHash('sha256').update(code).digest('hex') !== '2fd580fa9ec64db92a5f086bd067bc524853f1e0d6350c21c7c9e243e25975bb') throw new Error('The oracle input harness changed. Revalidate the Cloudflare adapter.');
        // Workerd's module namespaces are immutable, and its filesystem is
        // virtual. Keep the watcher on a local facade, as for capture writes.
        return code.replace("import fs from 'node:fs'", "import inputFs from 'node:fs'\nconst fs = { ...inputFs, promises: { ...inputFs.promises } }")
          .replaceAll('syncBuiltinESMExports()', 'void 0');
      }
      if (!module.endsWith('/capture-setup.mjs')) return;
      const digest = createHash('sha256').update(code).digest('hex');
      if (digest !== captureDigest && digest !== baselineCaptureDigest) throw new Error('The oracle capture harness changed. Revalidate the Cloudflare adapter before using this framework version.');
      return code
        // Workerd builtin namespaces cannot be updated as Node CommonJS modules.
        .replaceAll('syncBuiltinESMExports()', 'void 0')
        // Node's async resource lists cannot see Workerd RPC. A copy can
        // still hit its backstop, but it cannot be judged idle from that list.
        .replace(/const testsIo = \(\) =>[\s\S]*?\n  \)/, 'const testsIo = () => true')
        .replace('\n  clocked = nativeUncacheable', '\n  clocked = true')
        .replace(/import fs, \{\n  appendFileSync,([\s\S]*?)\} from 'node:fs'/, `import captureFs, {$1} from 'node:fs'
const fs = { ...captureFs, promises: { ...captureFs.promises } }
let captureWrites = Promise.resolve()
// LIFO teardown must drain after the framework appends its closing rows.
afterAll(async () => { await captureWrites })
const appendFileSync = (file, data) => { captureWrites = captureWrites.then(async () => {
  const { env: captureEnv } = await import('cloudflare:test')
  const response = await captureEnv.ORACLE_GAPS_CAPTURE.fetch(new Request('https://capture.test/', { method: 'POST', body: JSON.stringify({ file, data }) }))
  if (!response.ok) throw new Error('Oracle capture bridge rejected a write: ' + response.status)
}) }
`);
    },
  };
}

// This binding exists only in local tests. Accept capture files in the current
// runner's temporary output directory, never arbitrary paths supplied by a test.
export async function writeOracleCapture(request: Request): Promise<Response> {
  const state = process.env.ORACLE_GAPS_STATE;
  const witness = process.env.WORKER_ORACLE_REPLAY_WITNESS;
  if (!state && !witness) return new Response('No oracle capture is active', { status: 403 });
  const { file, data } = await request.json() as { file: string; data: string };
  if (typeof file !== 'string' || typeof data !== 'string') return new Response('Invalid capture destination', { status: 403 });
  const target = resolve(file), directory = dirname(target);
  const capture = state && directory === dirname(resolve(state)) && /\/(run-\d+-\d+\.jsonl|test-output\.log)$/.test(target);
  // Replay selects exactly one host-provided channel. A Worker cannot choose
  // another file beside it, including while an ordinary gap run is active.
  const replay = witness && target === resolve(witness);
  if ((!capture && !replay) || !realpathSync(directory).startsWith(realpathSync(tmpdir()) + sep)) return new Response('Invalid capture destination', { status: 403 });
  appendFileSync(file, data);
  return new Response(null, { status: 204 });
}

// Only replay settings cross into the Worker. Never copy the host environment.
export function workerOracleEnvironment(): Record<string, string> {
  return Object.fromEntries(['SEED', 'PATH', 'PROPERTY', 'UNIT', 'RUNS_MULTIPLIER', 'CALIBRATION', 'REPLAY_WITNESS', 'REPLAY_WITNESS_MODE'].flatMap(suffix => {
    const key = 'WORKER_ORACLE_' + suffix, value = process.env[key];
    return value === undefined ? [] : [[key, value]];
  }));
}
