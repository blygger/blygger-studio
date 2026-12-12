import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { cloudflareOracleCapture, workerOracleEnvironment } from '../scripts/oracles-cloudflare.ts';

it.each(['inputs.mjs', 'capture-setup.mjs'])('leaves unrelated %s modules alone', async name => {
  const transform = cloudflareOracleCapture().transform as (code: string, id: string) => unknown;
  for (const directory of ['/arbitrary/workspace/validation', resolve('src'), resolve('node_modules/unrelated/oracle-gaps')]) {
    expect(await transform('export default 1', `${directory}/${name}`)).toBeUndefined();
  }
});

it.each(['REPLAY_WITNESS', 'REPLAY_WITNESS_MODE'])('forwards the guarded Worker %s binding', suffix => {
  const name = `WORKER_ORACLE_${suffix}`;
  vi.stubEnv(name, suffix === 'REPLAY_WITNESS' ? '/tmp/oracle-replay/witness.jsonl' : 'async');
  try { expect(workerOracleEnvironment()[name]).toBe(process.env[name]); }
  finally { vi.unstubAllEnvs(); }
});

it.each(['inputs.mjs', 'capture-setup.mjs'])('keeps the %s framework hash guard inside real harness directories', async name => {
  const { readFileSync } = await import('node:fs');
  const code = readFileSync(resolve('node_modules/@tanstack/oracles/oracle-gaps', name), 'utf8');
  const transform = cloudflareOracleCapture().transform as (code: string, id: string) => unknown;
  for (const directory of [resolve('node_modules/@tanstack/oracles/oracle-gaps'), resolve('build/.oracle-gaps-123')]) {
    for (const id of [`${directory}/${name}`, `${directory}/${name}?v=1`, `${directory}/${name}`.replaceAll('/', '\\')]) expect(transform(code, id)).toEqual(expect.any(String));
    expect(() => transform(code + '\n// tampered', `${directory}/${name}`)).toThrow('Revalidate');
  }
});

it('writes only the host-selected replay channel', async () => {
  const { mkdtempSync, realpathSync, readFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { writeOracleCapture } = await import('../scripts/oracles-cloudflare.ts');
  const directory = realpathSync(mkdtempSync(resolve(tmpdir(), 'worker-witness-')));
  const file = resolve(directory, 'witness.jsonl');
  vi.stubEnv('WORKER_ORACLE_REPLAY_WITNESS', file);
  vi.stubEnv('ORACLE_GAPS_STATE', undefined);
  const request = (file: string) => new Request('https://capture.test/', { method: 'POST', body: JSON.stringify({ file, data: '{"property":"pages"}\n' }) });
  try {
    expect((await writeOracleCapture(request(file))).status).toBe(204);
    expect(readFileSync(file, 'utf8')).toBe('{"property":"pages"}\n');
    for (const other of ['another.jsonl', 'missing/other.jsonl']) expect((await writeOracleCapture(request(resolve(directory, other)))).status).toBe(403);
  } finally { vi.unstubAllEnvs(); rmSync(directory, { recursive: true, force: true }); }
});

it('awaits closing-row delivery before the LIFO teardown finishes', async () => {
  const { readFileSync } = await import('node:fs');
  const ts = await import('typescript');
  const transform = cloudflareOracleCapture().transform as (code: string, id: string) => string;
  const path = resolve('node_modules/@tanstack/oracles/oracle-gaps/capture-setup.mjs');
  const adapted = transform(readFileSync(path, 'utf8'), path);
  const module = ts.createSourceFile('capture.js', adapted, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const variables = module.statements.filter(ts.isVariableStatement).filter(statement => statement.declarationList.declarations.some(declaration => ['captureWrites', 'appendFileSync'].includes(declaration.name.getText(module)))).map(statement => statement.getText(module));
  const registrations = module.statements.filter(ts.isExpressionStatement).filter(statement => ts.isCallExpression(statement.expression) && statement.expression.expression.getText(module) === 'afterAll').map(statement => statement.getText(module).includes('appendClosingRow') ? "afterAll(() => { appendFileSync('capture', 'closed'); });" : statement.getText(module));
  expect(registrations).toHaveLength(2);
  const hooks: Array<() => unknown> = [];
  let start!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  const released = new Promise<void>(resolve => { release = resolve; });
  let delivered = false, finished = false;
  const bridge = async () => { start(); await released; delivered = true; return { ok: true }; };
  const script = [...variables, ...registrations].join('\n').replace("await import('cloudflare:test')", '{ env: { ORACLE_GAPS_CAPTURE: { fetch: bridge } } }');
  new Function('afterAll', 'bridge', script)((hook: () => unknown) => hooks.push(hook), bridge);
  const teardown = (async () => { for (const hook of hooks.reverse()) await hook(); finished = true; })();
  try {
    await started;
    for (let i = 0; i < 8; i++) await Promise.resolve();
    expect(delivered).toBe(false);
    expect(finished).toBe(false);
  } finally { release(); await teardown; }
  expect(delivered).toBe(true);
});
