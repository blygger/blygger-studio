/** Receiving checks for the framework's guarded CLI, through real Workerd. */
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
const exec = promisify(execFile);

it.each([121109, 20261001])('returns a host witness for a completed Worker replay, seed %i', async seed => {
  const { stdout } = await exec(process.execPath, [resolve('node_modules/@tanstack/oracles/oracle-replay/index.mjs'), '--env-prefix', 'WORKER_ORACLE', '--config', 'vitest.worker-oracles.config.ts', 'test/oauth-storage.oracle.test.ts', '--maxWorkers', '1'], {
    env: { ...process.env, WORKER_ORACLE_SEED: String(seed), WORKER_ORACLE_PATH: '0', WORKER_ORACLE_PROPERTY: 'oauth-storage-pages', WORKER_ORACLE_UNIT: 'random seed: generated' }, timeout: 60000, maxBuffer: 1024 * 1024,
  });
  expect(stdout).toContain('oracle-replay: passed: oauth-storage-pages');
}, 90000);

it('rejects a known property that never runs in the selected Worker file', async () => {
  await expect(exec(process.execPath, [resolve('node_modules/@tanstack/oracles/oracle-replay/index.mjs'), '--env-prefix', 'WORKER_ORACLE', '--config', 'vitest.worker-oracles.config.ts', 'test/oauth-storage.oracle.test.ts', '--maxWorkers', '1'], {
    env: { ...process.env, WORKER_ORACLE_SEED: '121109', WORKER_ORACLE_PATH: '0', WORKER_ORACLE_PROPERTY: 'pagination', WORKER_ORACLE_UNIT: 'random seed: generated' }, timeout: 60000, maxBuffer: 1024 * 1024,
  })).rejects.toMatchObject({ code: 1, stdout: expect.stringContaining('oracle-replay: never ran: pagination') });
}, 90000);
