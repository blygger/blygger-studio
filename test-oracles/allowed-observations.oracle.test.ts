/**
 * An accepted variation must differ only in explicitly declared, validated
 * choices. This owns the normalizer and classification proof at their returned
 * result, leaving raw observations intact and unknown differences unresolved.
 *
 * normaliseAllowedObservation(nonemptyMessage, declaration) // → checked choice
 * recogniseAllowedVariation(messageOnlyChange) // → accepted-variation evidence
 * recogniseAllowedVariation(changedStatusOrMissingEvidence) // → no classification
 *
 * A passing check alone cannot establish an allowed variation: it might omit an
 * assertion. For every bounded observation pair, only strings within the declared full or nonempty domain
 * under a declared own-field choice can vary, and the remaining trace, captured call counts, assertion
 * lossless matcher name/actual/arguments/semantic-flags digest and reproducible
 * route must agree. Every candidate test row needs a nonnegative safe integer call
 * count equal to both baseline passes, including rows with unchanged output. Decision by
 * Kyle Mathews (GitHub KyleAMathews), 2026-12-11: allowed certificates require
 * unchanged captured work. Missing or malformed work cannot certify a choice.
 * The numeric model compares generated baseline/candidate counts independently.
 * Increases, decreases and work changes in a sibling row must be rejected.
 * Unsupported matcher data receives no certificate. Authority: Kyle Mathews
 * (GitHub KyleAMathews),2026-11-30 classification-resolution request;
 * oracles-design §8 accepted alternatives, and docs/api-cleanup-plan.md stable
 * code plus human message without prescribed wording. No API promise is added.
 *
 * A simple input predicate predicts whether these small fixture messages are
 * members of that set; the model reads no normalization or classifier result.
 * Counts1–3 exercise nested own paths. Generated pairs include empty and nonstring
 * boundaries. Constructors force every failed proof premise and an accepted
 * neighbor. The driver observes admission, raw input preservation and classifier
 * evidence after the real helpers run. This is the pure proof boundary; native
 * HTTP receiving evidence belongs to hopper-dependencies. No arbitrary predicate,
 * cyclic/accessor object or unmeasured production behavior is certified.
 */
import fc from 'fast-check';
import { createHash } from 'node:crypto';
import { inspect } from 'node:util';
import { encodeLossless } from '../scripts/oracle-gaps/allowed-evidence.mjs';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import { normaliseAllowedObservation, recogniseAllowedVariation, type AllowedCapture } from '../scripts/oracle-gaps/allowed-observations.mjs';

const faults = ['none','missing-repeat-background-row','missing-baseline-row','missing-repeat-row','background-before','background-repeat','background-after','status','code','extra','assertion','unstable','unknown-route','failed','missing-row','bad-certificate','long-extra','deep-extra','long-assertion','deep-assertion','matcher-name','matcher-argument','matcher-flag','missing-assertion-proof','unsupported-assertion','bad-baseline-raw-digest','bad-candidate-raw-digest','zero-extra','prototype-extra','missing-baseline-raw-digest','missing-candidate-raw-digest'] as const;
const workExamples = [
  {name:'equal',beforeCalls:10,repeatCalls:10,afterCalls:10,siblingCalls:0,siblingRepeat:0,siblingAfter:0},
  {name:'zero',beforeCalls:0,repeatCalls:0,afterCalls:0,siblingCalls:0,siblingRepeat:0,siblingAfter:0},
  {name:'max',beforeCalls:Number.MAX_SAFE_INTEGER,repeatCalls:Number.MAX_SAFE_INTEGER,afterCalls:Number.MAX_SAFE_INTEGER,siblingCalls:0,siblingRepeat:0,siblingAfter:0},
  ...[-1,0.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1].map((count,index)=>({name:'invalid-equal-'+index,beforeCalls:count,repeatCalls:count,afterCalls:count,siblingCalls:0,siblingRepeat:0,siblingAfter:0})),
  ...['increase','decrease','missing-before','missing-after','negative','fraction','nan','infinite','unsafe','sibling-increase','sibling-missing-before','unstable-baseline','unstable-sibling'].map(name=>({
    name,beforeCalls:name==='missing-before'?null:name==='negative'?-1:name==='fraction'?0.5:name==='nan'?NaN:name==='infinite'?Infinity:name==='unsafe'?Number.MAX_SAFE_INTEGER+1:10,
    repeatCalls:10,
    afterCalls:name==='missing-after'?null:name==='increase'?20:name==='decrease'?9:10,
    siblingCalls:name==='sibling-missing-before'?null:0,siblingRepeat:name==='unstable-sibling'?1:0,siblingAfter:name==='sibling-increase'?1:0,
    ...(name==='unstable-baseline'?{repeatCalls:11}:{})
  })),
];
const validWork = {beforeCalls:10,repeatCalls:10,afterCalls:10,siblingCalls:0,siblingRepeat:0,siblingAfter:0};
const countArbitrary = fc.oneof(fc.integer({min:0,max:100}),fc.constantFrom(null,-1,0.5,NaN,Infinity,Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER+1));
const selectors = ['correct','missing','overlap','unknown-domain'] as const;
type Plan = { beforeCalls:number|null;repeatCalls:number|null;afterCalls:number|null;siblingCalls:number|null;siblingRepeat:number|null;siblingAfter:number|null; before: string | number | null; after: string | number | null; depth: number; declared: boolean; allowEmpty: boolean; selector: typeof selectors[number]; fault: typeof faults[number] };
const member = (value: unknown, allowEmpty: boolean) => typeof value === 'string' && (allowEmpty || value.length > 0);
const law = 'accepted choices preserve every fixed observation';
// Admissibility follows the declared string set and exact proof premises.
const workAgrees = (counts:(number|null)[]) => counts.every(count=>typeof count==='number'&&Number.isSafeInteger(count)&&count>=0&&count===counts[0]);
const model = (p: Plan) => ({ before: p.declared && p.selector === 'correct' && member(p.before,p.allowEmpty), after: p.declared && p.selector === 'correct' && member(p.after,p.allowEmpty), accepted: p.declared && p.selector === 'correct' && member(p.before,p.allowEmpty) && member(p.after,p.allowEmpty) && p.before !== p.after && p.fault === 'none' && workAgrees([p.beforeCalls,p.repeatCalls,p.afterCalls]) && workAgrees([p.siblingCalls,p.siblingRepeat,p.siblingAfter]), threw:false, unchanged: true });
const histories = {
  arbitrary: fc.record({ beforeCalls:countArbitrary,repeatCalls:countArbitrary,afterCalls:countArbitrary,siblingCalls:countArbitrary,siblingRepeat:countArbitrary,siblingAfter:countArbitrary, before: fc.oneof(fc.string({maxLength:8}),fc.integer(),fc.constant(null)), after: fc.oneof(fc.string({maxLength:8}),fc.integer(),fc.constant(null)), depth: fc.integer({min:1,max:3}), declared: fc.boolean(), allowEmpty: fc.boolean(), selector: fc.constantFrom(...selectors), fault: fc.constantFrom(...faults) }),
  runs:100, fixedSeeds:[228232], states:[...workExamples.map(work=>'work-'+work.name),'accepted','accepted-empty','no-choice','empty','nonstring','unchanged',...faults.filter(x=>x!=='none'),...selectors.filter(x=>x!=='correct')],
  constructed:[
    ...workExamples.map(({name,...counts})=>({name:'work-'+name,build:(p:Plan):Plan=>({...p,...counts,before:'before',after:'after',declared:true,selector:'correct',fault:'none'}),enters:['work-'+name]})),
    {name:'accepted-empty',build:(p:Plan):Plan=>({...p,...validWork,before:'',after:'after',declared:true,allowEmpty:true,selector:'correct',fault:'none'}),enters:['accepted-empty']},
    {name:'accepted',build:(p:Plan):Plan=>({...p,...validWork,before:'before',after:'after',declared:true,selector:'correct',fault:'none'}),enters:['accepted']},
    {name:'no-choice',build:(p:Plan):Plan=>({...p,declared:false}),enters:['no-choice']},
    {name:'empty',build:(p:Plan):Plan=>({...p,before:'',after:'after'}),enters:['empty']},
    {name:'nonstring',build:(p:Plan):Plan=>({...p,before:1,after:null}),enters:['nonstring']},
    {name:'unchanged',build:(p:Plan):Plan=>({...p,before:'same',after:'same'}),enters:['unchanged']},
    ...faults.filter(x=>x!=='none').map(fault=>({name:fault,build:(p:Plan):Plan=>({...p,...validWork,before:'before',after:'after',declared:true,selector:'correct',fault}),enters:[fault]})),
    ...selectors.filter(x=>x!=='correct').map(selector=>({name:selector,build:(p:Plan):Plan=>({...p,before:'before',after:'after',declared:true,selector,fault:'none',...validWork}),enters:[selector]})),
  ],
};
oracleProperty({
  id:'allowed-observation-classification', owns:['scripts/oracle-gaps/allowed-observations.mjs'],
  law:{statement:'For every bounded captured observation pair, accept a changed declared string choice only with an explicit valid declaration, unchanged remaining observations and assertions, valid unchanged captured call counts in every candidate test row and both baseline passes, passing stable evidence and a reproducible witness; otherwise keep it unresolved and preserve raw inputs.',authority:'Kyle Mathews (GitHub KyleAMathews),2026-11-30; Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-11: allowed certificates require unchanged captured work; oracles-design §8 accepted-set recognition, docs/api-cleanup-plan.md stable errors.',limits:'Pure normalization/classification with bounded JSON paths, full/nonempty string domains and representative missing/failing/nondeterministic premises. Native HTTP and capture wiring have receiving campaigns; no arbitrary predicates or whole-program behavior proof.'},
  histories,model,
  reached:(p:Plan)=>[...workExamples.filter(({name: _name,...counts})=>Object.entries(counts).every(([key,value])=>Object.is(p[key as keyof Plan],value))).map(work=>'work-'+work.name),...(model(p).accepted?['accepted']:[]),...(model(p).accepted&&p.allowEmpty&&[p.before,p.after].includes('')?['accepted-empty']:[]),...(!p.declared?['no-choice']:[]),...([p.before,p.after].includes('')?['empty']:[]),...([p.before,p.after].some(v=>typeof v!=='string')?['nonstring']:[]),...(p.before===p.after?['unchanged']:[]),...(p.fault!=='none'?[p.fault]:[]),...(p.selector!=='correct'?[p.selector]:[])],
  driver:(p:Plan,observe)=>{
    const path=[...Array.from({length:p.depth},(_,i)=>'level'+i),'message'];
    const make=(message:unknown):Record<string,unknown>=>{let value:Record<string,unknown>={message};for(let i=p.depth-1;i>=0;i--)value={['level'+i]:value};return {status:404,code:'not-found',...value};};
    const before=make(p.before),after=make(p.after);
    if(p.fault==='status')after.status=403;
    if(p.fault==='code')after.code='forbidden';
    if(p.fault==='extra')after.extra='new';
    if(p.fault==='long-extra'){before.extra='x'.repeat(5000)+'a';after.extra='x'.repeat(5000)+'b';}
    if(p.fault==='deep-extra'){let a:unknown='a',b:unknown='b';for(let i=0;i<12;i++){a={inner:a};b={inner:b};}before.extra=a;after.extra=b;}
    if(p.fault==='zero-extra'){before.extra=-0;after.extra=0;}
    if(p.fault==='prototype-extra'){before.extra=Object.create(null);after.extra={};}
    const raw=inspect([before,after],{depth:null,maxArrayLength:null,maxStringLength:null,customInspect:false,getters:false,showHidden:true,sorted:true});
    const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
    const fields=[{path:p.selector==='missing'?['missing']:path,accepts:p.selector==='unknown-domain'?'any':p.allowEmpty?'string':'nonempty-string'}];
    if(p.selector==='overlap')fields.push({path:[...path],accepts:p.allowEmpty?'string':'nonempty-string'});
    const declaration=p.declared?{law,authority:'documented message or source-title freedom',fields}:undefined;
    const a=normaliseAllowedObservation(before,declaration),b=normaliseAllowedObservation(after,declaration);
    const capture=(value:unknown,n:ReturnType<typeof normaliseAllowedObservation>):AllowedCapture=>({calls:10,state:'pass',hash:'fixed-assertions',assertedExact:digest('empty matcher trace'),observed:JSON.stringify(value),observedExact:encodeLossless(value)===undefined?undefined:digest(encodeLossless(value)!),route:'fixed seed',allowedInvariant:encodeLossless(n?{value:n.value,declaration:n.declaration}:value)===undefined?undefined:digest(encodeLossless(n?{value:n.value,declaration:n.declaration}:value)!),allowedCount:n?1:0,allowedChoices:n?[{checkpoint:'envelope',...n.declaration,choices:n.choices}]:[]});
    const old=capture(before,a),current=capture(after,b);
    if(p.fault==='missing-baseline-raw-digest')delete old.observedExact;
    if(p.fault==='missing-candidate-raw-digest')delete current.observedExact;
    if(p.fault==='bad-baseline-raw-digest')old.observedExact='not-a-digest';
    if(p.fault==='bad-candidate-raw-digest')current.observedExact='not-a-digest';
    if(p.fault==='bad-certificate')current.allowedChoices=[{}];
    if(p.fault==='assertion')current.hash='different-assertions';
    if(p.fault==='long-assertion') { old.assertedExact=digest('x'.repeat(5000)+'a');current.assertedExact=digest('x'.repeat(5000)+'b'); }
    if(p.fault==='deep-assertion') { let left:unknown='a',right:unknown='b';for(let i=0;i<12;i++){left={inner:left};right={inner:right};}old.assertedExact=digest(JSON.stringify(left));current.assertedExact=digest(JSON.stringify(right)); }
    if(p.fault==='matcher-name')current.assertedExact=digest('different matcher');
    if(p.fault==='matcher-argument')current.assertedExact=digest('different expected argument');
    if(p.fault==='matcher-flag')current.assertedExact=digest('different negation flag');
    if(p.fault==='missing-assertion-proof')delete current.assertedExact;
    if(p.fault==='unsupported-assertion'){delete old.assertedExact;delete current.assertedExact;}
    if(p.fault==='unknown-route')current.route='unknown';
    if(p.fault==='failed')current.state='fail';
    const rows=new Map(p.fault==='missing-row'?[]:[['test',current]]);
    const firstRows=new Map([['test',old]]);
    const repeated={...old};
    const setCalls=(row:AllowedCapture,count:number|null)=>{if(count===null)delete row.calls;else row.calls=count;};
    setCalls(old,p.beforeCalls);setCalls(repeated,p.repeatCalls);setCalls(current,p.afterCalls);
    const sibling=capture(before,a),siblingRepeated=capture(before,a),siblingAfter=capture(before,a);
    setCalls(sibling,p.siblingCalls);setCalls(siblingRepeated,p.siblingRepeat);setCalls(siblingAfter,p.siblingAfter);
    firstRows.set('sibling',sibling);rows.set('sibling',siblingAfter);
    const secondRows=new Map([['test',repeated],['sibling',siblingRepeated]]);
    if(p.fault==='missing-baseline-row')firstRows.delete('sibling');
    if(p.fault==='missing-repeat-row')secondRows.delete('sibling');
    // Native capture also carries file-level metadata, not a test work count.
    const background={background:true,hits:[],infected:[],outcomes:[]} as unknown as AllowedCapture;
    firstRows.set('background',{...background,background:p.fault!=='background-before'});secondRows.set('background',{...background,background:p.fault!=='background-repeat'});rows.set('background',{...background,background:p.fault!=='background-after'});
    if(p.fault==='missing-repeat-background-row')secondRows.delete('background');
    let evidence,threw=false;try{evidence=recogniseAllowedVariation(['test'],rows,{firstRows,secondRows,nondeterministic:new Set(p.fault==='unstable'?['test']:[])});}catch{threw=true;}
    observe('classification',{before:!!a,after:!!b,accepted:!!evidence,threw,unchanged:raw===inspect([before,after],{depth:null,maxArrayLength:null,maxStringLength:null,customInspect:false,getters:false,showHidden:true,sorted:true})});
  },
  check:(_p,trace,expected)=>differs('classification',law,trace.filter(x=>x.checkpoint==='classification').map(x=>x.value),[expected])??pass,
  calibrations:[{name:'certify extra captured work',law,history:{constructed:'work-increase'},corrupt:trace=>trace.map(e=>({...e,value:{...(e.value as object),accepted:true}}))},{name:'accept an unclassified changed status',law,history:{constructed:'status'},corrupt:trace=>trace.map(e=>({...e,value:{...(e.value as object),accepted:true}}))},{name:'reject a permitted message',law,history:{constructed:'accepted'},corrupt:trace=>trace.map(e=>({...e,value:{...(e.value as object),accepted:false}}))}],
});

// Fault inputs exercise declaration validation and undeclared JSON preservation
// at the same normalizer boundary as the paired classification property.
const dataKinds=['plain','null-prototype','array','signed-zero','null','scalar','empty','null-parent','scalar-parent','missing','undefined','symbol','nonenumerable','accessor','sparse','extended','custom-prototype','cycle'] as const;
const headers=['valid','absent','null','numeric-law','boxed-law','blank-law','boxed-authority','numeric-authority','blank-authority','object-fields','iterable-fields','inherited-final','inherited-parent','empty-fields','empty-path','numeric-path','empty-key','duplicate','ancestor-first','descendant-first','disjoint'] as const;
type DataPlan={kind:typeof dataKinds[number];header:typeof headers[number];text:string;allowEmpty:boolean};
const validData=new Set(['plain','null-prototype','array','signed-zero']);
oracleProperty({
 id:'allowed-observation-input-shapes',owns:['scripts/oracle-gaps/allowed-observations.mjs'],
 law:{statement:'For every supported JSON observation and declared string choice, retain all undeclared data and original input, and reject malformed declarations, missing paths, unsupported data and overlapping choices.',authority:'Existing allowed-choice proof boundary, oracles-design §8; docs/api-cleanup-plan.md message freedom and src/contract/routes.ts source-title strings.',limits:'Representative bounded JSON shapes, strings and declaration faults; no proxies or arbitrary accepted predicates.'},
 histories:{arbitrary:fc.record({kind:fc.constantFrom(...dataKinds),header:fc.constantFrom(...headers),text:fc.string({maxLength:20}),allowEmpty:fc.boolean()}),runs:100,fixedSeeds:[228232],states:[...dataKinds.map(k=>'data-'+k),...headers.map(k=>'header-'+k)],constructed:[...dataKinds.map(kind=>({name:'data-'+kind,build:(p:DataPlan):DataPlan=>({...p,kind,header:'valid',text:'name'}),enters:['data-'+kind]})),...headers.map(header=>({name:'header-'+header,build:(p:DataPlan):DataPlan=>({...p,kind:'plain',header,text:'name'}),enters:['header-'+header]}))]},
 model:(p:DataPlan)=>({admitted:validData.has(p.kind)&&['valid','disjoint'].includes(p.header)&&(p.allowEmpty||p.text.length>0),preserved:true,getters:0,fixed:true,prototype:true,zero:true}),
 reached:(p:DataPlan)=>['data-'+p.kind,'header-'+p.header],
 driver:(p,observe)=>{
  let getters=0;const shared={text:'unchanged'},fixed={number:-0,flag:false,empty:[],nil:null,shared:[shared,shared]};
  let input:unknown={group:{message:p.text,other:'neighbor','1':'numeric neighbor','':'empty neighbor'},fixed};let paths:(string|number)[][]=[['group','message']];
  if(p.kind==='null-prototype')input=Object.assign(Object.create(null),input);
  if(p.kind==='array'){input=[{message:p.text,other:'neighbor'},fixed];paths=[['0','message']];}
  if(p.kind==='signed-zero')(input as Record<string,unknown>).zero=-0;
  if(p.kind==='null')input=null;
  if(p.kind==='scalar')input=p.text;
  if(p.kind==='empty')input={};
  if(p.kind==='null-parent')input={group:null,fixed};
  if(p.kind==='scalar-parent')input={group:'text',fixed};
  if(p.kind==='missing')input={group:{other:'neighbor'},fixed};
  if(p.kind==='undefined')(input as Record<string,unknown>).bad=undefined;
  if(p.kind==='symbol')(input as Record<string,unknown>).bad={[Symbol('bad')]:1};
  if(p.kind==='nonenumerable')Object.defineProperty(input,'bad',{value:1});
  if(p.kind==='accessor')Object.defineProperty(input,'bad',{enumerable:true,get:()=>{getters++;return 1;}});
  if(p.kind==='sparse')(input as Record<string,unknown>).bad=new Array(2);
  if(p.kind==='extended'){const array=[1] as number[]&{extra?:number};array.extra=2;(input as Record<string,unknown>).bad=array;}
  if(p.kind==='custom-prototype')Object.setPrototypeOf(input,{custom:true});
  if(p.kind==='cycle')(input as Record<string,unknown>).bad=input;
  if(p.header==='disjoint')paths.push([paths[0][0],'other']);
  if(p.header==='duplicate')paths.push([...paths[0]]);
  if(p.header==='ancestor-first')paths=[[paths[0][0]],...paths];
  if(p.header==='descendant-first')paths.push([paths[0][0]]);
  if(p.header==='empty-path')paths=[[]];
  if(p.header==='numeric-path')paths=[['group',1]];
  if(p.header==='empty-key')paths=[['group','']];
  let declaration:unknown={law:'source field freedom',authority:'documented string domain',fields:paths.map(path=>({path,accepts:p.allowEmpty?'string':'nonempty-string'}))};
  if(p.header==='absent')declaration=undefined;
  if(p.header==='null')declaration=null;
  if(p.header==='boxed-law')(declaration as Record<string,unknown>).law=new String('law');
  if(p.header==='boxed-authority')(declaration as Record<string,unknown>).authority=new String('authority');
  if(p.header==='numeric-law')(declaration as Record<string,unknown>).law=1;
  if(p.header==='blank-law')(declaration as Record<string,unknown>).law=' ';
  if(p.header==='numeric-authority')(declaration as Record<string,unknown>).authority=1;
  if(p.header==='blank-authority')(declaration as Record<string,unknown>).authority=' ';
  if(p.header==='inherited-final')paths=[['oracleProofInherited']];
  if(p.header==='inherited-parent')paths=[['__proto__','oracleProofInherited']];
  if(['inherited-final','inherited-parent'].includes(p.header))(declaration as Record<string,unknown>).fields=paths.map(path=>({path,accepts:'string'}));
  if(p.header==='iterable-fields')(declaration as Record<string,unknown>).fields={length:1,*[Symbol.iterator](){yield{path:['group','message'],accepts:'string'};}};
  if(p.header==='object-fields')(declaration as Record<string,unknown>).fields={};
  if(p.header==='empty-fields')(declaration as Record<string,unknown>).fields=[];
  const inspectOptions={depth:null,maxArrayLength:null,maxStringLength:null,customInspect:false,getters:false,showHidden:true,sorted:true} as const;
  const raw=inspect(input,inspectOptions);
  const inherited=Object.getOwnPropertyDescriptor(Object.prototype,'oracleProofInherited');
  if(['inherited-final','inherited-parent'].includes(p.header))Object.defineProperty(Object.prototype,'oracleProofInherited',{value:'inherited',writable:true,configurable:true});
  let result;try{result=normaliseAllowedObservation(input,declaration);}finally{if(inherited)Object.defineProperty(Object.prototype,'oracleProofInherited',inherited);else delete (Object.prototype as Record<string,unknown>).oracleProofInherited;}
  const value=result?.value as Record<string,unknown>|undefined;
  const actual=p.kind==='array'?(value as unknown as unknown[])?.[1]:value?.fixed;
  const preserved=raw===inspect(input,inspectOptions);
  observe('normalizer-data',{admitted:!!result,preserved,getters,fixed:!result||JSON.stringify(actual)===JSON.stringify(fixed),prototype:!result||p.kind!=='null-prototype'||Object.getPrototypeOf(value)===null,zero:!result||Object.is((actual as typeof fixed)?.number,-0)&&(p.kind!=='signed-zero'||Object.is(value?.zero,-0))});
 },
 check:(_p,trace,expected)=>differs('normalizer-data','accepted choices preserve every fixed observation',trace.map(e=>e.value),[expected])??pass,
 calibrations:[{name:'lose an undeclared field',law:'accepted choices preserve every fixed observation',history:{constructed:'data-plain'},corrupt:trace=>trace.map(e=>({...e,value:{...(e.value as object),fixed:false}}))}],
});
