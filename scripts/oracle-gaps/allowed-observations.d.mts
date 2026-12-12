export interface AllowedDeclaration { law: string; authority: string; fields: {path: string[]; accepts: string}[] }
export interface NormalisedObservation { value: unknown; declaration: AllowedDeclaration; choices: {path:string[]; accepts:string; value:string}[] }
export interface AllowedCapture {background?:boolean;calls?:number;state:string;hash:string;observed?:string;observedExact?:string;assertedExact?:string;route?:string;allowedInvariant?:string;allowedCount?:number;allowedChoices?:unknown[]}
export function normaliseAllowedObservation(value: unknown, declaration: unknown): NormalisedObservation | undefined;
export function recogniseAllowedVariation(changedTests: string[], rows: Map<string,AllowedCapture>, baseline: {secondRows:Map<string,AllowedCapture>;firstRows:Map<string,AllowedCapture>;nondeterministic:Set<string>}): unknown[] | undefined;
