/** Complete membership-operation campaign: derive every site from current AST.
 * No hand-maintained mutant IDs, samples, or permitted-survivor lists.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { applyOracleClassifications } from './apply-oracle-classifications.ts';

applyOracleClassifications();
const { cliTypeScript } = await import(new URL('../node_modules/@tanstack/oracles/oracle-gaps/analysis.mjs', import.meta.url).href);
const ts: typeof import('typescript') = cliTypeScript();
const root=resolve(import.meta.dirname,'..'),source='src/read-api.ts',path=resolve(root,source),text=readFileSync(path,'utf8');
const {instrument}=await import(new URL('../node_modules/@tanstack/oracles/oracle-gaps/schemata.mjs',import.meta.url).href);
const {ownership}=await import(new URL('../node_modules/@tanstack/oracles/oracle-gaps/owners.mjs',import.meta.url).href);
const {loadAuthored,applyAuthored}=await import(new URL('../node_modules/@tanstack/oracles/oracle-gaps/authored.mjs',import.meta.url).href);
const marker='full-membership-campaign';
const program=ts.createProgram([path],{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,allowJs:true,noEmit:true,skipLibCheck:true,types:[]});
const owned=ownership(ts,program,root,new Map([[marker,[source+'#listHopperMembershipsOperation']]]));
if(!owned.has(source,'listHopperMembershipsOperation'))throw new Error('Membership operation declaration was not found');
const generated=(instrument(ts,path,text,source).mutants as {id:string;position:number}[]).filter(m=>owned.at(source,m.position).owners.has(marker));
const directory='test/fixtures/reader-activity-mutants';
const authored:string[]=[];
for(const control of loadAuthored(resolve(root,directory))){
  if(control.source!==source)continue;
  const patched=applyAuthored(text,control);
  if(!patched)throw new Error('Authored control no longer applies: '+control.id);
  if(owned.at(source,patched.position).owners.has(marker))authored.push('authored:'+control.id);
}
if(!generated.length||!authored.length)throw new Error('Complete operation campaign requires generated and authored controls');
const extra=process.argv.slice(2),allowed=new Set(['--out','--contexts','--test-timeout']);
for(let i=0;i<extra.length;i+=2){if(!allowed.has(extra[i])||!extra[i+1]||extra[i+1].startsWith('--'))throw new Error('Unsupported full-campaign option: '+extra[i]);}
console.log('Membership campaign: '+generated.length+' generated sites and '+authored.length+' authored controls; all owning histories retained.');
const child=spawn(process.execPath,['--import','tsx',resolve(root,'scripts/run-oracle-gaps.ts'),'--runtime','worker','--source',source,'--files','test/hopper-dependencies.oracle.test.ts,test/private-scope.oracle.test.ts','--mutants',directory,'--only',[...generated.map(m=>m.id),...authored].join(','),'--test-timeout','120000',...extra],{cwd:root,stdio:'inherit'});
for(const signal of ['SIGINT','SIGTERM'] as const)process.on(signal,()=>child.kill(signal));
child.on('error',error=>{console.error(error);process.exitCode=1;});
child.on('exit',(code,signal)=>{process.exitCode=code??(signal?1:0);});
