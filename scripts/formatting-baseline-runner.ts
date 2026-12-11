/** Derive the explicit CI mode without modifying the pinned npm installation. */
import { createHash } from 'node:crypto';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, relative, resolve } from 'node:path';
const exec = promisify(execFile);
const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

/** Every regular package file, sorted and bound by content. Symlinks refuse. */
async function content(root: string, at = ''): Promise<Array<{ path: string; sha256: string }>> {
  const files: Array<{ path: string; sha256: string }> = [];
  for (const name of (await readdir(join(root, at))).sort()) {
    const relative = at ? at + '/' + name : name, file = join(root, relative), stat = await lstat(file);
    if (stat.isSymbolicLink()) throw new Error('Derived formatting runner refuses package symlinks: ' + relative);
    if (stat.isDirectory()) files.push(...await content(root, relative));
    else if (stat.isFile()) files.push({ path: relative, sha256: hash(await readFile(file)) });
    else throw new Error('Derived formatting runner requires ordinary package files: ' + relative);
  }
  return files;
}

/** Undo only recognized extensions in a disposable copy. Every remaining byte
 * must still match the complete pristine manifest before baseline derivation.
 */
async function restorePristine(root: string, copiedPackage: string, pristine: Array<{path:string;sha256:string}>) {
  if (JSON.stringify(await content(copiedPackage)) === JSON.stringify(pristine)) return;
  const directory = relative(root, copiedPackage);
  const classification = resolve(root, 'scripts/oracle-classifications.patch');
  const apply = (file: string, extra: string[]) => exec('git', ['apply', '--directory=' + directory, ...extra, file], { cwd: root });
  const canApply = async (file: string, extra: string[]) => {
    try { await apply(file, [...extra, '--check']); return true; } catch { return false; }
  };
  const helpers = [
    ['scripts/oracle-gaps/mutant-type-worker.mjs', 'mutant-type-worker.mjs'],
    ['scripts/oracle-gaps/allowed-evidence.mjs', 'allowed-evidence.mjs'],
    ['scripts/oracle-gaps/allowed-observations.mjs', 'allowed-observations.mjs'],
    ['scripts/oracle-mutant-types.mjs', 'mutant-types.mjs'],
  ];
  const copied = await content(copiedPackage);
  if (await canApply(classification, ['--reverse'])) {
    for (const [source, target] of helpers) {
      const named = 'oracle-gaps/' + target;
      if (copied.find(file => file.path === named)?.sha256 !== hash(await readFile(resolve(root, source)))) throw new Error('Unrecognized oracle classification helper: ' + named);
    }
    await apply(classification, ['--reverse']);
    for (const [, target] of helpers) await rm(join(copiedPackage, 'oracle-gaps', target));
  } else if (!await canApply(classification, []) || helpers.some(([, target]) => copied.some(file => file.path === 'oracle-gaps/' + target))) {
    throw new Error('Installed oracle classification state is not a recognized reversible extension');
  }
  if (JSON.stringify(await content(copiedPackage)) !== JSON.stringify(pristine)) {
    const dispatcher = resolve(root, 'scripts/worker-oracle-dispatch.patch');
    if (await canApply(dispatcher, ['--reverse'])) await apply(dispatcher, ['--reverse']);
  }
  if (JSON.stringify(await content(copiedPackage)) !== JSON.stringify(pristine)) throw new Error('Recovered oracle package differs from the complete pristine pinned content manifest');
}

export const prepareFormattingBaselineRunner = (root = process.cwd()) => prepareFormattingRunner('baseline', root);
export const prepareFormattingMutationRunner = (root = process.cwd()) => prepareFormattingRunner('mutation', root);

async function prepareFormattingRunner(mode: 'baseline' | 'mutation', root: string): Promise<string> {
  const installed = resolve(root, 'node_modules/@tanstack/oracles');
  const installedStat = await lstat(installed);
  if (installedStat.isSymbolicLink() || !installedStat.isDirectory()) throw new Error('Derived formatting runner requires a real installed package directory');
  const pristine = JSON.parse(await readFile(resolve(root, 'scripts/formatting-baseline-runner-manifest.json'), 'utf8'));
  const spec = mode === 'baseline' ? pristine : JSON.parse(await readFile(resolve(root, 'scripts/formatting-mutation-runner-manifest.json'), 'utf8'));
  const patchPath = resolve(root, `scripts/formatting-${mode}-runner.patch`);
  const patch = await readFile(patchPath);
  const manifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(await readFile(resolve(root, 'package-lock.json'), 'utf8')).packages?.['node_modules/@tanstack/oracles'];
  if (pristine.schema !== 'blygger-formatting-baseline-runner-v1' || spec.schema !== `blygger-formatting-${mode}-runner-v1` || manifest.devDependencies?.['@tanstack/oracles'] !== pristine.pin || lock?.version !== pristine.pin || lock?.resolved !== pristine.resolved || lock?.integrity !== pristine.integrity || hash(patch) !== spec.patchSha256) throw new Error('Derived formatting runner pin, integrity, or patch fingerprint differs');
  const installedBefore = await content(installed);
  const before = pristine.packageFiles as Array<{path:string;sha256:string}>;
  for (const file of spec.files) if (before.find(item => item.path === file.path)?.sha256 !== file.beforeSha256) throw new Error('Pristine oracle runner manifest differs from its patch source: ' + file.path);
  const expectedAfter = before.map(item => ({ ...item, sha256: spec.files.find((file: any) => file.path === item.path)?.afterSha256 ?? item.sha256 }));
  const parent = resolve(root, 'build/formatting-oracle-runner');
  const target = join(parent, spec.patchSha256), receiptPath = join(target, 'derivation.json');
  const receipt = { schema: spec.schema, source: 'pristine npm installation bound by package-lock integrity and every copied file', pin: pristine.pin, integrity: pristine.integrity, patchSha256: spec.patchSha256, installed, package: join(target, 'package'), before, after: expectedAfter };
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, `.${mode}-staging-`));
  try {
    await cp(installed, join(staging, 'package'), { recursive: true, dereference: false });
    const copied = await content(join(staging, 'package'));
    if (JSON.stringify(copied) !== JSON.stringify(installedBefore)) throw new Error('Pinned package changed during derived-runner copy');
    await restorePristine(root, join(staging, 'package'), before);
    if (JSON.stringify(await content(installed)) !== JSON.stringify(installedBefore)) throw new Error('Installed runner changed during pristine recovery');
    try {
      const prior = JSON.parse(await readFile(receiptPath, 'utf8'));
      if (JSON.stringify(prior) !== JSON.stringify(receipt) || JSON.stringify(await content(join(target, 'package'))) !== JSON.stringify(expectedAfter)) throw new Error('Existing derived formatting runner differs from its exact content manifest');
      return join(target, 'package');
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    await exec('git', ['apply', '--directory=' + relative(root, join(staging, 'package')), '--check', patchPath], { cwd: root });
    await exec('git', ['apply', '--directory=' + relative(root, join(staging, 'package')), patchPath], { cwd: root });
    if (JSON.stringify(await content(join(staging, 'package'))) !== JSON.stringify(expectedAfter) || JSON.stringify(await content(installed)) !== JSON.stringify(installedBefore)) throw new Error('Derived or installed runner differs after patch application');
    await writeFile(join(staging, 'derivation.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
    await rename(staging, target);
  } finally { await rm(staging, { recursive: true, force: true }); }
  return join(target, 'package');
}
