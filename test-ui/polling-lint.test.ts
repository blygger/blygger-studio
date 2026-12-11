import { expect, it } from 'vitest';
import { ESLint } from 'eslint';
import parser from '@typescript-eslint/parser';
// @ts-expect-error The repository-local ESLint rule is JavaScript.
import rule from '../scripts/eslint/focus-aware-polling.mjs';
import { resolve } from 'node:path';

const lint = new ESLint({ overrideConfigFile: true, overrideConfig: [{
  files: ['**/*.ts'], languageOptions: { parser },
  plugins: { studio: { rules: { polling: rule } } }, rules: { 'studio/polling': 'error' },
}] });
const imports = `import { queryCollectionOptions as options } from '@tanstack/query-db-collection';
import { QueryClient } from '@tanstack/query-core';
import { collectionPollingOptions, collectionRefreshOptions } from '../src/ui/query-client.ts';\n`;
const valid = [
  'const client = new QueryClient(); options({ ...collectionPollingOptions, queryClient: client });',
  'declare function observe(client: QueryClient): void; const client = new QueryClient(); observe(client); options({ ...collectionPollingOptions, queryClient: client });',
  'function rows(defaults: any) { const client = new QueryClient({ defaultOptions: defaults }); return options({ ...collectionPollingOptions, queryClient: client, refetchIntervalInBackground: false }); }',
  'import { QueryClient as Client } from "@tanstack/query-core"; const client = new Client({ defaultOptions: { queries: { refetchOnWindowFocus: "always" } } }); options({ queryClient: client, refetchInterval: 10 });',
  'options({ refetchInterval: false });',
  'options({ refetchInterval: 0 });',
  'options({ queryKey: ["once"] });',
  'options({ ...collectionPollingOptions });',
  'options({ ...collectionRefreshOptions });',
  'options({ ...collectionPollingOptions, refetchIntervalInBackground: undefined });',
  'const make = (undefined: boolean) => ({ ...collectionPollingOptions, refetchIntervalInBackground: undefined }); options(make(false));',
  'options({ refetchInterval: 10, refetchOnWindowFocus: "always" });',
  'options({ refetchInterval: () => 10, refetchOnWindowFocus: true, refetchIntervalInBackground: false });',
  'options({ ...collectionPollingOptions, refetchIntervalInBackground: false });',
  'const client = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: "always" } } }); options({ queryClient: client, refetchInterval: 10 });',
  'function rows() { return options({ ...collectionPollingOptions }); }',
  'const defaults = { refetchOnWindowFocus: "always" } as const; const make = () => ({ ...defaults, refetchInterval: 10 }); options(make());',
  'const make = (interval: number) => ({ ...collectionPollingOptions, refetchInterval: interval }); options(make(10));',
  'options(Math.random() ? collectionPollingOptions : collectionRefreshOptions);',
  'const client = new QueryClient({ defaultOptions: { queries: { refetchIntervalInBackground: true } } }); options({ ...collectionPollingOptions, queryClient: client, refetchIntervalInBackground: false });',
  'function rows(overrides: object) { return options({ ...overrides, refetchInterval: 10, refetchOnWindowFocus: "always", refetchIntervalInBackground: false }); }',
  'const defaults = { refetchIntervalInBackground: false }; defaults.refetchIntervalInBackground = true; options({ ...defaults, refetchInterval: 10, refetchOnWindowFocus: "always", refetchIntervalInBackground: false });',
];
for (const view of ['defaults.queries', 'make().queries']) valid.push(`const defaults = { "queries": { refetchIntervalInBackground: false } }; const make = () => defaults; const client = new QueryClient({ defaultOptions: { queries: ${view} } }); options({ queryClient: client, refetchInterval: 10, refetchOnWindowFocus: "always" });`);
const invalid = [
  'function rows(defaults: any) { const client = new QueryClient({ defaultOptions: defaults }); return options({ ...collectionPollingOptions, queryClient: client }); }',
  'function rows(defaults: any) { const client = new QueryClient({ ...defaults }); return options({ ...collectionPollingOptions, queryClient: client }); }',
  'function rows(defaults: any) { const client = new QueryClient({ defaultOptions: { ...defaults } }); return options({ ...collectionPollingOptions, queryClient: client }); }',
  'import { QueryClient as Client } from "@tanstack/query-core"; const client = new Client({ defaultOptions: { queries: { refetchIntervalInBackground: true } } }); options({ ...collectionPollingOptions, queryClient: client });',
  'options({ refetchInterval: 10 });',
  'options({ ...collectionPollingOptions, refetchOnWindowFocus: false });',
  'options({ ...collectionPollingOptions, refetchIntervalInBackground: true });',
  'options({ refetchIntervalInBackground: true });',
  'const defaults = { refetchOnWindowFocus: false }; options({ ...collectionPollingOptions, ...defaults });',
  'const client = new QueryClient({ defaultOptions: { queries: { refetchIntervalInBackground: true } } }); options({ ...collectionPollingOptions, queryClient: client });',
  'function rows(overrides: object) { return options({ ...collectionPollingOptions, ...overrides }); }',
  'function rows() { return options({ refetchInterval: 10, refetchOnWindowFocus: false }); }',
  'options(Math.random() ? collectionPollingOptions : { refetchInterval: 10 });',
  'const factory = options; factory({ refetchInterval: 10 });',
  'import * as queries from "@tanstack/query-db-collection"; queries.queryCollectionOptions({ refetchInterval: 10 });',
  'const off = true; options({ ...collectionPollingOptions, refetchIntervalInBackground: off });',
  'const make = (): any => make(); options(make());',
];
// Initialization does not prove the configuration at the receiving call.
// Vary writes, aliases and nesting while keeping the same forbidden result.
for (const write of [
  'defaults.refetchIntervalInBackground = true;',
  'defaults["refetchIntervalInBackground"] = true;',
  'const alias = defaults; alias.refetchIntervalInBackground = true;',
  'let alias: any; alias = defaults; alias.refetchIntervalInBackground = true;',
  'let saved: any; function retain(config: any) { saved = config; } retain(defaults); saved.refetchIntervalInBackground = true;',
  'const wrapper = { queries: defaults }; wrapper.queries.refetchIntervalInBackground = true;',
  'Object.assign(defaults, { refetchIntervalInBackground: true });',
  'function change(config: any) { config.refetchIntervalInBackground = true; } change(defaults);',
  'declare function change(config: any): void; change(defaults);',
  'const make = () => defaults; declare function change(config: any): void; change(make());',
  'const wrapper = { queries: defaults }; const { queries } = wrapper; queries.refetchIntervalInBackground = true;',
]) invalid.push(`const defaults = { ...collectionPollingOptions, refetchIntervalInBackground: false }; ${write} options(defaults);`);
for (const operator of ['||=', '??=', '&&=']) invalid.push(`const defaults = { ...collectionPollingOptions, refetchIntervalInBackground: false }; let alias: any = ${operator === '&&=' ? '{}' : 'undefined'}; alias ${operator} defaults; alias.refetchIntervalInBackground = true; options(defaults);`);
invalid.push(
  'let defaults = { ...collectionPollingOptions, refetchIntervalInBackground: false }; defaults = { ...defaults, refetchIntervalInBackground: true }; options(defaults);',
  'const defaults = { queries: { refetchIntervalInBackground: false } }; defaults.queries.refetchIntervalInBackground = true; const client = new QueryClient({ defaultOptions: defaults }); options({ queryClient: client, refetchInterval: 10, refetchOnWindowFocus: "always" });',
);
for (const name of ['queries', '"queries"']) for (const view of ['defaults.queries', 'make().queries']) invalid.push(`const defaults = { ${name}: { refetchIntervalInBackground: false } }; const make = () => defaults; const view = ${view}; defaults.queries.refetchIntervalInBackground = true; const client = new QueryClient({ defaultOptions: { queries: view } }); options({ queryClient: client, refetchInterval: 10, refetchOnWindowFocus: "always" });`);
for (const name of ['undefined', 'value']) invalid.push(
  `const make = (${name}: boolean) => ({ ...collectionPollingOptions, refetchIntervalInBackground: ${name} }); options(make(true));`,
  `function rows(${name}: boolean) { return options({ ...collectionPollingOptions, refetchIntervalInBackground: ${name} }); }`,
);
for (const helper of [
  'function change({ queries }: any) { queries.refetchIntervalInBackground = true; } change(defaults);',
  'function change({ queries: config }: any) { config.refetchIntervalInBackground = true; } change(defaults);',
  'function change({ config: { queries } }: any) { queries.refetchIntervalInBackground = true; } change({ config: defaults });',
  'function change([queries]: any) { queries.refetchIntervalInBackground = true; } change([defaults.queries]);',
  'function change({ queries } = defaults) { queries.refetchIntervalInBackground = true; } change();',
]) invalid.push(`const defaults = { queries: { refetchIntervalInBackground: false } }; ${helper} const client = new QueryClient({ defaultOptions: defaults }); options({ queryClient: client, refetchInterval: 10, refetchOnWindowFocus: "always" });`);
valid.push(
  'const defaults = { queries: { refetchIntervalInBackground: false } }; function read({ queries }: any) { return queries.refetchIntervalInBackground; } read(defaults); const client = new QueryClient({ defaultOptions: defaults }); options({ queryClient: client, refetchInterval: 10, refetchOnWindowFocus: "always" });',
  'const defaults = { queries: { refetchIntervalInBackground: false } }; function change({ queries }: any) { queries.refetchIntervalInBackground = true; } change(defaults); const client = new QueryClient({ defaultOptions: defaults }); options({ queryClient: client, refetchInterval: 10, refetchOnWindowFocus: "always", refetchIntervalInBackground: false });',
  'const focus = true; function copy<T extends boolean>(flag: T) { let alias = flag; alias = false as T; return flag; } options({ refetchInterval: 10, refetchOnWindowFocus: copy(focus) });',
  'const focus = true; function change(flag: boolean) { flag = false; } change(focus); options({ refetchInterval: 10, refetchOnWindowFocus: focus });',
  'const defaults = { queries: { refetchIntervalInBackground: false } }; declare function read(value: boolean): void; read(defaults.queries.refetchIntervalInBackground); const client = new QueryClient({ defaultOptions: defaults }); options({ queryClient: client, refetchInterval: 10, refetchOnWindowFocus: "always" });',
);
for (const helper of [
  'function change<T extends typeof defaults>(config: T) { const alias = config; alias.queries.refetchIntervalInBackground = true; } change(defaults);',
  'type A = typeof defaults & { tag: "a" }; type B = typeof defaults & { tag: "b" }; function change(config: A | B) { const alias = config; alias.queries.refetchIntervalInBackground = true; } change({ ...defaults, tag: "a" });',
]) invalid.push(`const defaults = { queries: { refetchIntervalInBackground: false } }; ${helper} const client = new QueryClient({ defaultOptions: defaults }); options({ queryClient: client, refetchInterval: 10, refetchOnWindowFocus: "always" });`);
for (const code of valid) it('accepts ' + code, async () => {
  const [result] = await lint.lintText(imports + code, { filePath: resolve('test-ui/polling-lint-fixture.ts') });
  expect(result.messages).toEqual([]);
});
for (const code of invalid) it('rejects ' + code, async () => {
  const [result] = await lint.lintText(imports + code, { filePath: resolve('test-ui/polling-lint-fixture.ts') });
  expect(result.messages.map(message => message.ruleId)).toEqual(['studio/polling']);
});
