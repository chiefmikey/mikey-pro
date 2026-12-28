// TypeScript that type-checks, written to tempt a fixer into a rewrite that does
// not. One module per entry, one line per array item.

// The samples are source text to be fixed, so their `${...}` and backslashes stay
// as written, and they are grouped by rule family rather than by name.
/* eslint-disable no-template-curly-in-string, unicorn/prefer-string-raw, perfectionist/sort-objects */
export const TYPED_CASES = {
  includes: [
    "const a: ('x' | 'y')[] = ['x'];",
    "export const f = (s: 'x' | 'y') => a.indexOf(s) !== -1;",
    "export const g = (s: string) => ['a','b'].some((v) => v === s);",
    'export const h = (l: readonly number[], n: number | undefined) => l.some((v) => v === n);',
  ],
  includesWide: [
    "const a = ['x', 'y'] as const;",
    'export const g = (s: string) => a.some((v) => v === s);',
  ],
  indexOfFind: [
    'export const f = (l: number[], n: number) => l.findIndex((v) => v === n);',
    'export const g = (l: number[]) => l.filter((v) => v > 1)[0];',
  ],
  flatMap: [
    'export const f = (l: number[][]) => l.map((v) => v).flat();',
    'export const g = (l: number[][]) => ([] as number[]).concat(...l);',
    'export const h = (l: number[]) => [].concat(l as never);',
  ],
  buffer: [
    'export const a = (x: number[]) => x.slice(1, x.length);',
    'export const b = (x: number[]) => { const y = [...x]; y.splice(1, y.length); return y; };',
  ],
  builtins: [
    "export const a = Number('1'); export const b = new String('x');",
    'export const d: unknown = Array(2);',
  ],
  instanceofArr: [
    'export const f = (x: Iterable<number>) => (x instanceof Array ? x.length : 0);',
    'export const g = (x: unknown) => (x instanceof Array ? x.length : 0);',
  ],
  instanceofPrim: [
    "export const f = (x: object) => (x instanceof String ? x.valueOf() : '');",
    'export const g = (x: Object) => (x instanceof Function ? x.length : 0);',
  ],
  coerce: [
    'export const a = (l: (string | null)[]): string[] => l.filter((v): v is string => Boolean(v));',
    'export const b = (l: unknown[]) => l.map((v) => String(v));',
    "export const n = (v: string) => +v; export const s = (v: symbol | number) => '' + String(v); export const t = (v: unknown) => !!v;",
  ],
  coercionFn: [
    'const toNum = (v: string): number => Number(v);',
    "export const a = ['1'].map(toNum);",
    'const toStr = (v: number) => String(v);',
    'export const b = toStr(1);',
    'export const isTruthy = <T>(v: T): boolean => Boolean(v);',
    "export const x = isTruthy<string>('a');",
  ],
  spreadUseless: [
    'export const f = (m: Map<string, number>) => [...m.keys()].map((k) => k);',
    "export const g = (s: string) => [...s.split('')];",
    'export const h = async (p: Promise<number>[]) => { const r = await Promise.all([...p]); return r; };',
    'export const i = (x?: { a: number }) => ({ ...(x || {}) });',
    'export const j = (x: ReadonlySet<number>) => new Set([...x]);',
  ],
  spreadMutable: [
    "export const f = (s: string): string[] => { const out = [...'ab'.split(s)]; return out; };",
    'export const g = (a: readonly number[]): number[] => [...a.map((v) => v)];',
    'export const h = (a: readonly number[]): number[] => [...a.slice()];',
    'export const i = (o: { readonly list: readonly number[] }): number[] => [...o.list.filter(Boolean)];',
  ],
  collectionArg: [
    'export const a = new Set<number>([]);',
    'export const b = new Set([] as number[]); b.add(1);',
    'export const m = new Map<string, number>([]);',
  ],
  promiseResolve: [
    'export const f = async (): Promise<number> => Promise.resolve(1);',
    'export const g = async (e: Error): Promise<never> => { return Promise.reject(e); };',
    'export const h = (p: Promise<number>) => p.then((v) => Promise.resolve(v + 1));',
  ],
  singlePromise: [
    'export const f = async (p: Promise<number>) => { const [a] = await Promise.all([p]); return a; };',
    'export const g = async (p: Promise<number>): Promise<number[]> => Promise.all([p]);',
    'export const h = async (p: Promise<number>) => { const r = await Promise.race([p]); return r; };',
  ],
  awaitUnnecessary: [
    'export const f = async () => { const x = await 1; return x; };',
  ],
  awaitMember: [
    'export const f = async (p: Promise<{ a: number; b?: string }>) => { const a = (await p).a; const b = (await p).b; return [a, b]; };',
    'export const g = async (p: Promise<number[]>) => { const x: number | undefined = (await p)[0]; return x; };',
  ],
  undefsReturn: [
    'export function f(a: number): number | undefined { if (a) return a; return undefined; }',
    'export const g = (): undefined => undefined;',
    'export function h(): undefined { return undefined; }',
    "export const r = new Map<string, number | undefined>().set('a', undefined);",
    'export const p = Promise.resolve(undefined);',
    'export const q: Promise<number | undefined> = Promise.resolve<number | undefined>(undefined);',
  ],
  undefsYield: [
    'export function* g(): Generator<undefined, void> { yield undefined; }',
    'export const f = ({ a = undefined }: { a?: number }) => a;',
  ],
  typeofUndef: [
    "export const f = (x?: number) => typeof x === 'undefined';",
    "export const g = () => typeof document === 'undefined' ? 1 : 2;",
  ],
  zero: [
    'export const a = 1.0; export const b = 1000000; export const d = 100000n; export const e = BigInt(5); export const f = 0XFF;',
  ],
  dates: [
    'export const a = new Date().getTime(); export const b = Number(new Date()); export const d = new Date().valueOf();',
    'export const f = (x: Date) => new Date(x.getTime());',
  ],
  dom1: [
    'export const f = (el: Element, c: Node) => el.appendChild(c);',
    'export const g = (el: Node) => el.parentNode!.removeChild(el);',
    "export const h = (el: HTMLElement) => el.getAttribute('data-foo');",
    "export const i = (el: Element) => el.setAttribute('data-foo', 'x');",
  ],
  domReturn: [
    'export const f = (p: Node, c: HTMLInputElement) => { p.appendChild(c).focus(); };',
    'export const g = (p: Node, c: HTMLDivElement): HTMLDivElement => p.appendChild(c);',
    'export const h = (p: Node, c: Node, r: Node) => { p.replaceChild(c, r); };',
    'export const i = (p: Node, c: Node, r: Node) => { p.insertBefore(c, r); };',
  ],
  domNode: [
    'export const f = (el: Node, c: Node) => { el.appendChild(c); };',
    'export const g = (el: Node) => { el.parentNode?.removeChild(el); };',
  ],
  dataset: [
    "export const f = (el: Element) => { el.setAttribute('data-foo', 'x'); return el.getAttribute('data-foo'); };",
  ],
  datasetRm: [
    "export const f = (el: Element) => { el.removeAttribute('data-foo'); return el.hasAttribute('data-bar'); };",
  ],
  key: [
    'export const f = (e: KeyboardEvent) => e.keyCode === 13;',
    "window.addEventListener('keydown', (event) => { if (event.keyCode === 27) console.log(1); });",
  ],
  listener: [
    'export const f = (el: HTMLElement) => { el.onclick = () => {}; };',
    'export const g = (w: Worker) => { w.onmessage = (e) => console.log(e.data); };',
    'export const h = (r: IDBRequest) => { r.onsuccess = function () { console.log(this.result); }; };',
  ],
  listenerCustom: [
    'export const f = (o: { onchange: ((v: number) => void) | null }) => { o.onchange = (v) => console.log(v); };',
  ],
  globalThisWin: [
    'declare global { interface Window { myThing?: number } }',
    'export const a = window.myThing;',
    'export const b = () => { window.myThing = 2; };',
  ],
  globalThisVar: [
    'export const a = window.innerWidth;',
    'export const b = self.location.href;',
    "export const d = () => window.addEventListener('resize', () => {});",
  ],
  mathTrunc: [
    'export const a = (x: number) => x | 0; export const b = (x: bigint) => x | 0n; export const d = (x: number) => ~~x;',
  ],
  numberProps: [
    "export const a = parseInt('1', 10); export const b = (x: number) => isNaN(x); export const d = NaN; export const e = Infinity; export const f = (x: number) => isFinite(x);",
  ],
  minmax: [
    'export const f = (a: number, b: number) => (a > b ? a : b);',
    'export const g = (a: Date, b: Date) => (a > b ? a : b);',
    'export const h = (a: bigint, b: bigint) => (a > b ? a : b);',
    'export const i = (a: string, b: string) => (a > b ? a : b);',
  ],
  modernMath: [
    'export const a = (x: number) => Math.log(x) * Math.LOG10E; export const b = (x: number) => Math.sqrt(x * x + x * x);',
  ],
  objFromEntries: [
    'export const f = (p: [string, number][]) => p.reduce((o, [k, v]) => ({ ...o, [k]: v }), {} as Record<string, number>);',
    "export const g = (p: ['a' | 'b', number][]) => p.reduce((o, [k, v]) => Object.assign(o, { [k]: v }), {} as Record<'a' | 'b', number>);",
    'interface R { [k: string]: number }',
    'export const h = (p: string[]) => p.reduce<R>((o, k) => ({ ...o, [k]: 1 }), {});',
  ],
  codeSlice: [
    'export const a = (s: string) => s.substr(1, 2); export const b = (s: string) => s.substring(1); export const d = (s: string) => s.charCodeAt(0); export const e = (s: string) => s.trimLeft(); export const f = (s: string) => String.fromCharCode(s.length);',
  ],
  startsWith: [
    "export const a = (s: string) => s.indexOf('a') === 0; export const b = (s: string | undefined) => /^a/.test(s!); export const d = (s: unknown) => /^a/.test(s as string); export const e = (s?: string) => /a$/.test(String(s));",
    'export const n = (s: number) => /^1/.test(s as unknown as string);',
    'export const r = (s: any) => /^1/.test(s);',
  ],
  regexpTest: [
    'export const f = (s: string) => { if (s.match(/a/)) return 1; return 0; };',
    'export const g = (s: string) => Boolean(/a/.exec(s));',
  ],
  regexpMatch: [
    'export const f = (s: { match(r: RegExp): boolean }) => { if (s.match(/a/)) return 1; return 0; };',
  ],
  replaceAll: ["export const f = (s: string) => s.replace(/a/g, 'b');"],
  proto: [
    'export const a = (x: ArrayLike<number>) => [].slice.call(x);',
    'export const b = (f: (a: number) => number, v: number) => f.apply(null, [v]);',
    "export const d = (x: object) => ({}).hasOwnProperty.call(x, 'a');",
  ],
  applyThis: [
    'function sum(...n: number[]) { return n.length; }',
    'export const a = (v: number[]) => sum.apply(null, v);',
  ],
  setHas: [
    "const list = ['a', 'b'];",
    'export const f = (s: string) => list.includes(s);',
  ],
  setSize: ['export const f = (s: Set<number>) => [...s].length;'],
  singleCall: [
    'export const f = (a: number[]) => { a.push(1); a.push(2); };',
    "export const g = (el: Element) => { el.classList.add('a'); el.classList.add('b'); };",
    'export const h = (a: { push(v: number): void }) => { a.push(1); a.push(2); };',
  ],
  immediate: [
    'export const f = () => { const a = [1]; a.push(2); return a; };',
    'export const g = () => { const o: { a: number; b?: number } = { a: 1 }; o.b = 2; return o; };',
    'export const h = () => { const s = new Set([1]); s.add(2); return s; };',
    "export const i = () => { const a: (string | number)[] = [1]; a.push('a'); return a; };",
    "export const j = () => { const o = { a: 1 } as { a: number; b: string }; o.b = 'x'; return o; };",
  ],
  immediateInfer: [
    "export const f = () => { const a = [1]; a.push('b' as never); return a; };",
    "export const g = () => { const m = new Map([[1, 'a']]); m.set(2, 'b'); return m; };",
  ],
  classFields: [
    'export class A { x: number; constructor() { this.x = 1; } }',
    "export class B { readonly y: string; constructor() { this.y = 'a'; } set() { return this.y; } }",
    "export class C { private z: 'a' | 'b'; constructor() { this.z = 'a'; } f() { return this.z === 'b'; } }",
  ],
  staticOnly: [
    'export class A { static x = 1; static f() { return A.x; } }',
    'export const a: A | null = null;',
  ],
  staticOnlyType: [
    'class A { static f() { return 1; } }',
    'export const g = (x: typeof A) => new x();',
  ],
  switchTern: [
    "export const f = (x: 'a' | 'b' | 'c'): number => {",
    "  if (x === 'a') { return 1; } else if (x === 'b') { return 2; } else { return 3; }",
    '};',
  ],
  switchNarrow: [
    "export function f(x: 'a' | 'b'): number { if (x === 'a') { return 1; } else if (x === 'b') { return 2; } else if (x === ('c' as string)) { return 3; } return x; }",
  ],
  ternary: [
    'export const f = (a: boolean, x: (n: number) => void, y: (s: string) => void) => { if (a) { x(1); } else { x(2); } };',
    "export function g(a: boolean): { t: 'a' } | { t: 'b' } { if (a) { return { t: 'a' }; } else { return { t: 'b' }; } }",
    "export function h(a: boolean) { let v: string | number; if (a) { v = 'a'; } else { v = 1; } return v; }",
  ],
  ternaryOverload: [
    'function p(x: string): void; function p(x: number): void; function p(x: unknown) { console.log(x); }',
    "export const f = (a: boolean) => { if (a) { p('a'); } else { p(1); } };",
    "export function g(a: boolean, o: { s?: string }) { if (a) { o.s = 'x'; } else { o.s = 'y'; } }",
  ],
  negated: [
    'export const f = (x: string | null) => (x !== null ? x.length : 0);',
    'export const g = (x?: string) => { if (!x) { return 0; } else { return x.length; } };',
  ],
  lonely: [
    'export const f = (a: boolean, b: boolean) => { if (a) { console.log(1); } else { if (b) { console.log(2); } } };',
  ],
  forLoop: [
    'export const f = (a: number[]) => { for (let i = 0; i < a.length; i++) { console.log(a[i]); } };',
    'export const g = (a: HTMLCollection) => { for (let i = 0; i < a.length; i++) { const el = a[i]; console.log(el); } };',
    'export const h = (a: ArrayLike<number>) => { for (let i = 0; i < a.length; i += 1) { const v = a[i]; console.log(v); } };',
  ],
  exportFrom: ["import { join } from 'node:path';", 'export { join };'],
  exportFromNs: ["import path from 'node:path';", 'export const p = path;'],
  errors: [
    "export class MyError extends Error { constructor(message: string) { super(message); this.name = 'MyError'; } }",
    "export const f = (x: unknown) => { if (typeof x !== 'string') { throw new Error('x'); } };",
    "export const g = () => { throw TypeError('a'); };",
  ],
  errorsCustom: [
    'class FooError extends Error { constructor(m: string) { super(); this.message = m; } }',
    "export const e = new FooError('a');",
  ],
  catchName: [
    "export const f = () => { try { JSON.parse(''); } catch (badThing) { return badThing; } return 1; };",
    'export const g = () => { try { return 1; } catch (e) { return 2; } };',
  ],
  jsonBuf: [
    "export const f = async (r: { readFile(p: string, e: string): Promise<string> }) => JSON.parse(await r.readFile('a', 'utf8'));",
  ],
  response: [
    'export const f = (d: unknown) => new Response(JSON.stringify(d));',
  ],
  abbrev: [
    'export const f = (props: { e: number }) => { const e = props.e; return { e }; };',
    'export const g = (req: number, res: number) => req + res;',
  ],
  abbrevShadow: [
    'type Args = number;',
    'export const f = (args: Args) => { const { length: len } = String(args); const arguments_ = len; return arguments_; };',
  ],
  arrayDestr: [
    'export const f = (p: number[]) => { const [, , c] = p; return c; };',
    'export const g = (t: [string, number, boolean]) => { const [, , c] = t; return c; };',
  ],
  modernDom: [
    "export const f = (a: Element, b: Node) => { a.insertAdjacentText('beforebegin', 'x'); b.parentNode!.replaceChild(a, b); };",
  ],
  classToggle: [
    "export const f = (el: Element, on?: string) => { if (on) { el.classList.add('a'); } else { el.classList.remove('a'); } };",
  ],
  negIndex: ['export const f = (a: number[]) => a.slice(a.length - 2);'],
  lengthCheck: [
    'export const f = (a?: number[]) => { if (a!.length) return 1; return 0; };',
    'export const g = (a: number[]) => a.length === 0 || a.every(Boolean);',
  ],
  relUrl: ["export const f = (base: string) => new URL('./a', base);"],
  stringRaw: [
    "export const a = 'a\\\\b'; export type T = 'a\\\\b'; export const t: T = 'a\\\\b';",
    "export enum E { A = 'a\\\\b' }",
  ],
  templ: [
    "export const a = (s: 'x') => `${s}`;",
    "export const b: 'a1' = `a${1}`;",
  ],
  tsArray: [
    'export const a: Array<number> = []; export const b = (x: ReadonlyArray<string | number>) => x;',
  ],
  tsIndexed: [
    'export type A = { [k: string]: number };',
    'export interface B { [k: string]: B | number }',
  ],
  tsIndexedIface: [
    'interface Bag { [k: string]: number }',
    "declare module 'node:path' { interface X { a: 1 } }",
    'export const f = (b: Bag) => b;',
  ],
  tsTypeDef: [
    'type Props = { a: number };',
    'const take = (r: Record<string, unknown>) => r;',
    'const p: Props = { a: 1 };',
    'export const x = take(p);',
  ],
  tsAssert: [
    "export const a = <const>['a'];",
    'export const b = { } as { a?: number };',
    'export const d = <number>(1 as unknown);',
  ],
  tsAssertLiteral: ["export const a = { k: 'x' } as { k: 'x' | 'y' };"],
  tsInferrable: [
    'export class A { readonly n: number = 1; }',
    "export let s: string = 'a';",
  ],
  tsGenericCtor: [
    'export const a: Map<string, number> = new Map();',
    'export const b = new Set<string>(); export const d: Set<string> = new Set<string>();',
  ],
  tsUnneeded: [
    'export const f = (x: string) => { const y = x as string; return y!!; };',
    "export const g = () => { let v = 'a' as const; return v; };",
    "export const h = () => { const a = 'a' as 'a'; let b = 3 as number; b = 4; return [a, b]; };",
    "export const i = () => { let k = 'x' as string; k = 'y'; return k; };",
  ],
  tsUnneededWiden: [
    "export const f = () => { const o = { t: 'a' as 'a' }; return o; };",
    'export const g = () => { const l = [1 as number, 2]; return l; };',
  ],
  tsBoolCompare: [
    'export const f = (a: boolean | undefined) => a === true;',
    'export const g = (a: boolean) => a === false;',
  ],
  tsTypeArgs: [
    'class B<T = number> { v?: T }',
    'export const b = new B<number>();',
    'function f<T = string>(x?: T) { return x; }',
    'export const y = f<string>();',
  ],
  tsDot: [
    "export const f = (o: Record<string, number>) => o['abc'];",
    'class P { private secret = 1; }',
    "export const g = (p: P) => p['secret'];",
  ],
  tsOptChain: [
    'export const f = (a?: { b?: { c: number } }): number | undefined => a && a.b && a.b.c;',
    'export const g = (a: { b: string } | null): string | null => a && a.b;',
    'export const h = (a: { b: boolean } | undefined): boolean => !a || !a.b;',
  ],
  tsReduce: [
    'export const f = (a: string[]) => a.reduce((o, k) => ({ ...o, [k]: 1 }), {} as Record<string, number>);',
  ],
  tsExec: ['export const f = (s: string) => s.match(/a/);'],
  tsReturnThis: ['export class A { f(): A { return this; } }'],
  tsFunctionType: [
    'export interface F { (a: number): string }',
    'interface G { (): void }',
    'declare const g: G; export const x = g;',
  ],
  tsMethodSig: [
    "interface H { on(e: 'a'): void; on(e: 'b'): void }",
    "export const f = (h: H) => { h.on('a'); h.on('b'); };",
    'interface I { add(x: number): this }',
    'export type J = I;',
  ],
  tsSortUnion: ["export type U = 'b' | 'a' | (() => void) | null;"],
  tsDestr: [
    'export const f = (o: { a: string | undefined }, l: number[]) => { const a: string | undefined = o.a; const b = l[0]; return [a, b]; };',
  ],
  tsConfusing: ['export const f = (g: () => void) => () => g();'],
  tsWrapper: ['export const a = (s: String) => s.length;'],
  tsRestricted: [
    'export const a = (s: Object) => s; export const b = (f: Function) => f;',
  ],
  tsAny: ['export const a = (s: any) => s.foo.bar;'],
  coreEq: [
    'export const f = (a: number, b: number) => a == b;',
    "export const g = (a: 'x', b: string) => a == b;",
    'export const h = (a: unknown) => a == null;',
  ],
  corePrefConst: [
    "export const f = () => { let a = 'x'; return a; };",
    'export const g = () => { let b: number; b = 1; return b; };',
  ],
  coreArrow: [
    'export const f = (a: number[]) => a.map(function (v) { return v; });',
    'export const g = [1].forEach(function () { return; });',
  ],
  coreHoist: [
    'export const f = () => g(); function g() { return 1; }',
    'export const o = { h: function () { return 1; }, i: function* () {} };',
  ],
  coreObj: [
    "const k = 1; export const o = { k: k, ['a']: 2, b: Math.pow(2, 3) };",
    "export const s = 'a' + k;",
    "export const h = (x: object) => Object.prototype.hasOwnProperty.call(x, 'a');",
  ],
  coreBind: [
    'export const f = (() => 1).bind({});',
    'export const g = (a: unknown) => { if (!!a) return 1; return 0; };',
  ],
  coreVar: [
    'var a = 1; export const f = () => a; var x = 1, y = 2; export const z = x + y;',
  ],
  coreElse: [
    'export function f(a?: string) { if (a) { return a.length; } else { const b = 1; return b; } }',
  ],
  sonarImm: [
    "export const f = (): 'a' | 'b' => { const x: 'a' | 'b' = 'a'; return x; };",
    "export const g = (): { t: 'a' } => { const r: { t: 'a' } = { t: 'a' }; return r; };",
    'export const h = (p: Promise<any>) => { const v: Promise<number> = p; return v; };',
  ],
  sortObj: [
    'export const f = () => { const o = { b: 1, a: 2 }; return o; };',
    'export const g = () => { let i = 0; return { z: i++, a: i }; };',
  ],
  sortDestr: [
    'export const f = ({ b, a = b }: { a?: number; b: number }) => a;',
    'export const g = (o: { a?: number; b: number }) => { const { b, a = b } = o; return a; };',
  ],
  sortImports: [
    "import { join } from 'node:path';",
    "import { dirname } from 'node:path';",
    "export const x = dirname(join('a'));",
  ],
  dupImports: [
    "import type { fileURLToPath } from 'node:url';",
    "import { dirname } from 'node:path';",
    'export const x: typeof fileURLToPath = (u) => dirname(String(u));',
  ],
  consistentDate: ['export const f = (d: Date) => new Date(d.getTime());'],
  emptyArrSpread: [
    'export const f = (a: boolean, b: string) => [...(a ? [1] : b)];',
  ],
  existence: [
    'export const f = (a: number[]) => { const i = a.indexOf(1); return i < 0; };',
  ],
  fallbackSpread: [
    'export const f = (a?: { x: 1 }) => { const r: { x?: 1 } = { ...(a || {}) }; return r; };',
  ],
  nodeProto: ["export const f = async () => import('path' as 'node:path');"],
  digits: [
    'export const f = (n: number) => n.toFixed();',
    'export const g = (a: string[]) => a.join();',
  ],
  mathArr: [
    'export const f = (a: number[]) => a.forEach((v) => console.log(v), {});',
    'export const g = (a: number[]) => a.map((v) => v, this);',
  ],
  strictReturn: [
    'export function f(a: number): number | undefined { if (a) return a; return undefined; }',
    'export const g = () => { if (Math.random()) { return 1; } return undefined; };',
  ],
  strictIndex: [
    'export const f = (a: string[]) => { const x = a[0] as string; return x.length; };',
    'export const g = (a: string[]) => { const x = a[0]!; return x.length; };',
    'export const h = (a: number[]) => { for (let i = 0; i < a.length; i++) { const v: number = a[i]!; console.log(v); } };',
  ],
  strictBracket: ["export const f = (o: Record<string, number>) => o['abc'];"],
  strictOptional: [
    'export const f = (o: { a?: number | undefined }) => o;',
    'export const g = () => f({ a: undefined });',
  ],
  tsChainReturn: [
    'export const f = (a: { b: number } | null): number | false | null => a && a.b;',
    'export const g = (a?: { b: () => void }) => { a && a.b(); };',
  ],
  tsIndexedUnion: [
    "export type T = { [K in 'a' | 'b']: number };",
    'interface N { [k: string]: N }',
    'export const n: N = {};',
  ],
  tsIndexedAssign: [
    'interface Bag { [k: string]: number }',
    'declare const b: Bag;',
    'export const r: Record<string, number> = b;',
  ],
  typeImports: [
    "import { fileURLToPath } from 'node:url';",
    'export type F = typeof fileURLToPath;',
  ],
  nonNullWiden: [
    "export const f = (s: string) => s.split(',')[0] as string;",
    "export const g = () => { const t = <const>['a', 'b']; return t; };",
  ],
  returnAwait: [
    'export const f = async (p: Promise<number>) => { try { return p; } catch { return 0; } };',
  ],
  templateLit: [
    'export const f = (n: number): string => `${n}`;',
    'export const g = (s: string | undefined): string => `${s}`;',
    "export const h = (a: 'x'): 'x' => `${a}`;",
  ],
  noElse: [
    'export function f(a?: string) { if (a) { return a.length; } else { const b = 1; return b; } }',
  ],
  elseIf: [
    "export function f(a: number) { if (a > 1) { return 'a'; } else if (a < 0) { return 'b'; } else { return 'c'; } }",
  ],
  optChainBool: [
    'export const f = (a?: { b: boolean }): boolean => Boolean(a && a.b);',
  ],
};
