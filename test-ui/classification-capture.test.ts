/** Exercise the installed capture, not a fabricated captured-row map. The tiny
 * registered fixture is a protocol probe; its always-passing Chai calls expose
 * matcher inputs to the capture while its oracle observes only the envelope.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { applyOracleClassifications } from '../scripts/apply-oracle-classifications.ts';

const exec = promisify(execFile);
it('binds real matcher inputs, arguments and flags losslessly, and refuses unsupported flags', async () => {
  const root = resolve('.'), fixture = await mkdtemp(join(tmpdir(), 'classification-capture-'));
  try {
    applyOracleClassifications(root);
    await symlink(join(root, 'node_modules'), join(fixture, 'node_modules'), 'dir');
    await mkdir(join(fixture, 'mutants'));
    await writeFile(join(fixture, 'package.json'), JSON.stringify({ name: 'classification-capture-fixture', type: 'module' }));
    await writeFile(join(fixture, 'tsconfig.json'), JSON.stringify({ compilerOptions: { allowJs: true, noEmit: true, types: [], target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', skipLibCheck: true }, files: ['source.mjs'] }));
    await writeFile(join(fixture, 'vitest.config.mjs'), `export default {test:{include:['fixture.oracle.test.ts'],environment:'node',maxWorkers:1}};\n`);
    const source = `export function sample() {
  const variant = 'base';
  for (let work=0;work<(variant==='work'?2:1);work++) Math.abs(work);
  let deep = variant === 'deep' ? 'b' : 'a';
  for (let i=0;i<12;i++) deep = {nested:deep};
  return {variant,message:variant==='base'?'original':'alternative',long:'x'.repeat(5000)+(variant==='long'?'b':'a'),deep,argument:variant==='argument'?'b':'a',flag:variant==='flag'?'changed':'original',getter:variant==='getter'?'different truthy text':'original truthy text',included:variant==='chainable'?'beta':'alpha',unsupported:variant==='unsupported'};
}\n`;
    await writeFile(join(fixture, 'source.mjs'), source);
    await writeFile(join(fixture, 'fixture.oracle.test.ts'), `
import {chai,afterAll,inject} from 'vitest';
import {appendFileSync,readFileSync} from 'node:fs';
import {oracleProperty,differs,pass} from '@tanstack/oracles';
import {sample} from './source.mjs';
import {observeWithChoices} from ${JSON.stringify(join(root, 'test-oracles/allowed-observation.ts'))};
const law='capture protocol envelope';
afterAll(()=>{const state=inject('oracleGaps');appendFileSync('captured-proof.jsonl',JSON.stringify({variant:sample().variant,rows:readFileSync(state.capture,'utf8').trim().split('\\n').map(line=>JSON.parse(line))})+'\\n');});
oracleProperty({id:'capture-fixture',owns:['source.mjs#sample'],law:{statement:'For every fixture response, preserve the code and return a nonempty message.',authority:'Classifier protocol fixture; approved message freedom.',limits:'Two protocol shapes only; no product behavior claim.'},histories:[false,true],model:()=>true,
 driver:(withMatchers,observe)=>{
  const value=sample();
  if(withMatchers){
   const assertion=(actual,label)=>{const a=chai.expect(actual,label);a.__flags.negate=true;if(!value.unsupported)delete a.__flags.eql;return a;};
   // Strict equality does not use Chai's deep comparator. Removing that unused
   // function reaches the supported JSON flag domain; keeping it is the
   // deliberately unsupported control, and must block certification.
   assertion(value.long,'long input').equal(null);
   assertion(value.deep,'deep input').equal(null);
   assertion('fixed actual','matcher argument').equal(value.argument);
   const truthy=assertion(value.getter,'terminal getter');truthy.__flags.negate=false;void truthy.ok;
   const included=assertion(['alpha','beta'],'chainable matcher');included.__flags.negate=false;included.include(value.included);
   const flagged=assertion(42,'custom JSON flag');flagged.__flags.proofChoice=value.flag;flagged.equal(null);
  }
  observeWithChoices(observe,'envelope',{status:404,code:'not-found',message:value.message},{law,authority:'Nonempty human wording is free.',fields:[{path:['message'],accepts:'nonempty-string'}]});
 },check:(_plan,trace)=>{const v=trace[0]?.value;return differs('envelope',law,{status:v?.status,code:v?.code,message:typeof v?.message==='string'&&v.message.length>0},{status:404,code:'not-found',message:true})??pass;},
 calibrations:[{name:'wrong stable code',law,history:{enumerated:0},corrupt:trace=>trace.map(e=>({...e,value:{...e.value,code:'wrong'}}))}]});\n`);
    const variants = ['message', 'long', 'deep', 'argument', 'flag', 'unsupported', 'getter', 'chainable', 'work'];
    await writeFile(join(fixture, 'mutants/probes.json'), JSON.stringify(variants.map(variant => ({ id: variant, source: 'source.mjs', find: "const variant = 'base';", replace: `const variant = '${variant}';`, intent: 'Probe complete assertion evidence: ' + variant, author: 'Lossless capture protocol fixture' }))));
    const out = join(fixture, 'out');
    await exec(process.execPath, [join(root, 'node_modules/@tanstack/oracles/oracle-gaps/index.mjs'), '--package', fixture, '--source', 'source.mjs', '--config', 'vitest.config.mjs', '--mutants', join(fixture, 'mutants'), '--only', variants.map(v => 'authored:' + v).join(','), '--contexts', '1', '--pool', 'forks', '--out', out], { cwd: fixture, timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
    const report = JSON.parse(await readFile(join(out, 'results.json'), 'utf8'));
    expect(report.provisional).toBe(false);
    expect(report.nondeterministic).toEqual([]);
    const results = new Map<string, { outcome: string }>(report.results.map((row: { id: string; outcome: string }) => [row.id, row]));
    type Captured = { calls?:number; key?: string; hash?: string; assertedExact?: string; observedExact?: string; allowedInvariant?: string };
    const captures: { variant: string; rows: Captured[] }[] = (await readFile(join(fixture, 'captured-proof.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    const matcherRows = new Map(captures.map(capture => [capture.variant, capture.rows.filter(row => row.key?.endsWith(' > true')).at(-1)!]));
    const baseline = matcherRows.get('base')!;
    expect(baseline.assertedExact).toMatch(/^[a-f0-9]{64}$/);
    for (const variant of ['long', 'deep', 'argument', 'flag', 'chainable']) {
      const changed = matcherRows.get(variant)!;
      expect(changed.hash, variant + ' retains the legacy digest').toBe(baseline.hash);
      expect(changed.assertedExact, variant + ' changes the exact assertion trace').not.toBe(baseline.assertedExact);
      expect(changed.assertedExact).toMatch(/^[a-f0-9]{64}$/);
      expect(changed.allowedInvariant, variant + ' binds exact assertions in the certificate').not.toBe(baseline.allowedInvariant);
    }
    expect(matcherRows.get('getter')?.assertedExact).toMatch(/^[a-f0-9]{64}$/);
    expect(matcherRows.get('getter')?.assertedExact).not.toBe(baseline.assertedExact);
    expect(matcherRows.get('getter')?.allowedInvariant).not.toBe(baseline.allowedInvariant);
    const message = matcherRows.get('message')!;
    expect(message.hash).toBe(baseline.hash);
    expect(message.assertedExact).toBe(baseline.assertedExact);
    expect(message.allowedInvariant).toBe(baseline.allowedInvariant);
    expect(message.observedExact).not.toBe(baseline.observedExact);
    expect(matcherRows.get('unsupported')?.assertedExact).toBeUndefined();
    expect(matcherRows.get('unsupported')?.allowedInvariant).toBeUndefined();
    const empty = captures.find(capture => capture.variant === 'base')!.rows.find(row => row.key?.endsWith(' > false'))!;
    expect(empty.assertedExact).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(empty.allowedInvariant).toMatch(/^[a-f0-9]{64}$/);
    expect(results.get('authored:message')?.outcome).toBe('allowed');
    const extraWork=matcherRows.get('work')!;
    expect(extraWork.calls).toBeGreaterThan(baseline.calls!);
    expect(extraWork.allowedInvariant).toBe(baseline.allowedInvariant);
    expect(extraWork.assertedExact).toBe(baseline.assertedExact);
    expect(results.has('authored:work')).toBe(true);
    expect(results.get('authored:work')?.outcome).not.toBe('allowed');
    for (const variant of variants.slice(1).filter(variant=>variant!=='work')) expect(results.get('authored:' + variant)?.outcome).toBe('survived');
  } finally { await rm(fixture, { recursive: true, force: true }); }
}, 70000);

it('retains warmup tests when omitting them changes exact assertion evidence', async () => {
  const root = resolve('.');
  const fixture = await mkdtemp(join(tmpdir(), 'classification-schedule-'));
  try {
    applyOracleClassifications(root);
    await symlink(join(root, 'node_modules'), join(fixture, 'node_modules'), 'dir');
    await writeFile(join(fixture, 'package.json'), JSON.stringify({ name: 'classification-schedule-fixture', type: 'module' }));
    await writeFile(join(fixture, 'vitest.config.mjs'), "export default {test:{include:['fixture.oracle.test.ts'],environment:'node',maxWorkers:1}};\n");
    await writeFile(join(fixture, 'source.mjs'), 'export function read() { return true; }\n');
    await writeFile(join(fixture, 'fixture.oracle.test.ts'), `
import { chai } from 'vitest';
import { oracleProperty, differs, pass } from '@tanstack/oracles';
import { read } from './source.mjs';
import { observeWithChoices } from ${JSON.stringify(join(root, 'test-oracles/allowed-observation.ts'))};

let warmed = false;
const ready = 'warmup finished';
const envelope = 'status is fixed and wording is nonempty';
oracleProperty({
  id: 'warmup', owns: ['source.mjs#read'],
  law: { statement: 'Mark the fixture ready.', authority: 'Protocol fixture.', limits: 'One setup history.' },
  histories: [false], model: () => true,
  driver: (_, observe) => { warmed = true; observe('ready', warmed); },
  check: (_, trace, expected) => differs('ready', ready, trace[0]?.value, expected) ?? pass,
  calibrations: [{ name: 'not ready', law: ready, history: { enumerated: 0 }, corrupt: trace => trace.map(entry => ({ ...entry, value: false })) }],
});
oracleProperty({
  id: 'receiving', owns: ['source.mjs#read'],
  law: { statement: 'Preserve status 404 and nonempty wording.', authority: 'Protocol fixture.', limits: 'One receiving history.' },
  histories: [true], model: () => ({ status: 404, hasMessage: true }),
  driver: (_, observe) => {
    const flag = read();
    // Both Chai calls pass and have the same legacy digest. With warmup, the
    // bool flip changes the exact argument from alpha to beta. Without it,
    // the flip appears to reproduce alpha from the baseline's full schedule.
    const assertion = chai.expect('fixed actual', 'argument is not the fixed value');
    assertion.__flags.negate = true;
    delete assertion.__flags.eql;
    assertion.equal(flag === warmed ? 'alpha' : 'beta');
    observeWithChoices(observe, 'envelope', { status: 404, message: flag ? 'baseline wording' : 'changed wording' },
      { law: envelope, authority: 'Wording is free.', fields: [{ path: ['message'], accepts: 'nonempty-string' }] });
  },
  check: (_, trace, expected) => {
    const value = trace[0]?.value;
    return differs('envelope', envelope, { status: value?.status, hasMessage: Boolean(value?.message) }, expected) ?? pass;
  },
  calibrations: [{ name: 'wrong status', law: envelope, history: { enumerated: 0 }, corrupt: trace => trace.map(entry => ({ ...entry, value: { ...entry.value, status: 500 } })) }],
});\n`);
    const out = join(fixture, 'out');
    await exec(process.execPath, [
      join(root, 'node_modules/@tanstack/oracles/oracle-gaps/index.mjs'),
      '--package', fixture, '--source', 'source.mjs', '--config', 'vitest.config.mjs',
      '--contexts', '1', '--pool', 'forks', '--out', out,
    ], { cwd: fixture, timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
    const report = JSON.parse(await readFile(join(out, 'results.json'), 'utf8'));
    expect(report.provisional).toBe(false);
    expect(report.nondeterministic).toEqual([]);
    const flip = report.results.find((row: { operator: string }) => row.operator === 'bool-flip');
    expect(flip).toMatchObject({
      outcome: 'survived',
      class: 'not-judged',
    });
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
}, 70000);
