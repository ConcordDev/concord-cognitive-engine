// @vitest-environment node
/**
 * Pins the production-grade-per-lens gate's REDIRECT exemption in both
 * directions. A retired lens route that only forwards to another lens
 * (Law -> Chambers at /lenses/legal) has no lens body and must not fail the
 * gate as a STUB. Every lookalike must still be graded and still fail:
 *
 *   - a thin page with no redirect;
 *   - a redirect page that also imports local UI;
 *   - a redirect to a lens that does not exist;
 *   - a redirect to itself.
 *
 * Runs the real script against fixture lens directories via --lenses-dir.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FRONTEND = join(__dirname, '..');
const SCRIPT = join(FRONTEND, 'scripts', 'validate-production-grade-lens.ts');
// Node >= 22.18 strips erasable types natively, so the gate
// script runs directly: npx --yes tsx paid a package fetch
// check on every spawn (~8s x 13 spawns) and timed the
// frontend suite out. Older Node keeps the tsx invocation
// the npm script uses.
const [nodeMajor, nodeMinor] = process.versions.node
  .split('.').map(Number);
const USE_NODE = nodeMajor > 22
  || (nodeMajor === 22 && nodeMinor >= 18);
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const RUNNER: [string, string[]] = USE_NODE
  ? [process.execPath, [SCRIPT]]
  : [NPX, ['--yes', 'tsx', SCRIPT]];

const redirectPage = (target: string) => `'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
export default function Retired() {
  const router = useRouter();
  useEffect(() => { router.replace('${target}'); }, [router]);
  return <p>Moved.</p>;
}
`;

// A real, full lens: passes all ten checks.
const fullLens = `'use client';
import { LensShell } from '@/components/lens/LensShell';
import { Loader2 } from 'lucide-react';
import { useLensCommand } from '@/hooks/useLensCommand';
export default function Full() {
  useLensCommand('x', () => {});
  const isLoading = false; const isError = false;
  if (isLoading) return <Loader2 />;
  if (isError) return <p>{'Error'}</p>;
  return (
    <LensShell lensId="full">
      <EmptyState />
      <button onClick={() => {}} className="sm:p-2 focus:ring">Go</button>
    </LensShell>
  );
}
${'// filler\n'.repeat(100)}`;

let dir: string;

function lens(id: string, files: Record<string, string>) {
  mkdirSync(join(dir, id), { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, id, name), body);
}

function run(args: string[]) {
  const r = spawnSync(RUNNER[0], [...RUNNER[1], `--lenses-dir=${dir}`, ...args], { cwd: FRONTEND, encoding: 'utf-8' });
  return r;
}

function tiers(): Record<string, { tier: string; redirectsTo?: string }> {
  const r = run(['--json']);
  expect(r.status).toBe(0);
  const out = JSON.parse(r.stdout) as Array<{ lensId: string; tier: string; redirectsTo?: string }>;
  return Object.fromEntries(out.map((x) => [x.lensId, { tier: x.tier, redirectsTo: x.redirectsTo }]));
}

describe('production-grade gate: REDIRECT exemption', { timeout: 120_000 }, () => {
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'pg-gate-'));
    lens('target', { 'page.tsx': fullLens });
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('a page that only forwards to an existing lens is REDIRECT and the gate passes', () => {
    lens('retired', { 'page.tsx': redirectPage('/lenses/target?room=contracts') });
    const t = tiers();
    expect(t.retired).toEqual({ tier: 'REDIRECT', redirectsTo: 'target' });
    expect(t.target.tier).toBe('PRODUCTION-GRADE');
    expect(run([]).status).toBe(0);
    rmSync(join(dir, 'retired'), { recursive: true });
  });

  it('a thin page with no redirect is still a STUB and fails the gate', () => {
    lens('thin', { 'page.tsx': `export default function Thin() { return <p>hi</p>; }\n` });
    expect(tiers().thin.tier).toBe('STUB');
    expect(run([]).status).toBe(1);
    rmSync(join(dir, 'thin'), { recursive: true });
  });

  it('a redirect page that also imports local UI is graded, not exempt', () => {
    lens('mixed', {
      'page.tsx': redirectPage('/lenses/target').replace(
        "import { useEffect } from 'react';",
        "import { useEffect } from 'react';\nimport Panel from './Panel';",
      ),
      'Panel.tsx': `export default function Panel() { return <div>panel</div>; }\n`,
    });
    expect(tiers().mixed.tier).toBe('STUB');
    expect(run([]).status).toBe(1);
    rmSync(join(dir, 'mixed'), { recursive: true });
  });

  it('a redirect to a lens that does not exist is still a STUB', () => {
    lens('dangling', { 'page.tsx': redirectPage('/lenses/no-such-lens') });
    expect(tiers().dangling.tier).toBe('STUB');
    expect(run([]).status).toBe(1);
    rmSync(join(dir, 'dangling'), { recursive: true });
  });

  it('a redirect to itself is still a STUB', () => {
    lens('loop', { 'page.tsx': redirectPage('/lenses/loop') });
    expect(tiers().loop.tier).toBe('STUB');
    expect(run([]).status).toBe(1);
    rmSync(join(dir, 'loop'), { recursive: true });
  });

  it('timer/eval provenance escapes are graded, not DEV-ONLY', () => {
    const page = `import { notFound } from 'next/navigation';
import Panel from './Panel';
export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <Panel />;
}
`;
    const wrap = (body: string) =>
      `export default function Panel(){ const f=()=>{ ${body} };`
      + ` return <button onClick={f}>hi</button>; }\n`;
    const escapes: Record<string, string> = {
      'esc-clean': `export default function Panel(){ return <div>hi</div>; }\n`,
      'esc-legit': wrap(`setTimeout(()=>{},10); const t=setTimeout; t(()=>{},10);`),
      'esc-getter': wrap(`const o={get qq(){return setTimeout;}}; o.qq('x');`),
      'esc-method': wrap(`const o={qq(){return setTimeout;}}; o.qq()('x');`),
      'esc-static': wrap(`class C{ static get qq(){return setTimeout;} } C.qq('x');`),
      'esc-instance': wrap(`class C{ get qq(){return setTimeout;} } const c=new C(); c.qq('x');`),
      'esc-prop-assign': wrap(`const o:any={}; o.qq=setTimeout; o.qq('x');`),
      'esc-async': `export default function Panel(){ const f=async()=>{ const g=async()=>setTimeout; const t=await g(); t('x'); }; return <button onClick={f}>hi</button>; }\n`,
      'esc-generator': wrap(`function* g(){ yield setTimeout; } const t=g().next().value; t('x');`),
      'esc-destructured-param': wrap(`const run=({cb}:any)=>cb('x'); run({cb:setTimeout});`),
      'esc-promise-then': wrap(`Promise.resolve(setTimeout).then((t:any)=>t('x'));`),
      'esc-array-at': wrap(`const t=[setTimeout].at(0); t?.('x');`),
      'esc-map': wrap(`const m=new Map(); m.set('k',setTimeout); const t=m.get('k'); t('x');`),
      'esc-weakmap': wrap(`const m=new WeakMap(); const k={}; m.set(k,setTimeout); const t=m.get(k); t('x');`),
      'esc-from-entries': wrap(`const o:any=Object.fromEntries([['qq',setTimeout]]); o.qq('x');`),
      'esc-define-property': wrap(`const o:any={}; Object.defineProperty(o,'qq',{get:()=>setTimeout}); o.qq('x');`),
      'esc-destructure-default': wrap(`const {cb=setTimeout}:any={}; cb('x');`),
      'esc-destructure-rename': wrap(`const {qq:zz}:any={qq:setTimeout}; zz('x');`),
      'esc-setter': wrap(`class C{ _qq:any; set qq(v:any){ this._qq=v; } } const c=new C(); c.qq=setTimeout; c._qq('x');`),
      'esc-bind': wrap(`const t=setTimeout.bind(null); t('x');`),
      'esc-tagged': wrap('const t=setTimeout as any; t`x`;'),
      'esc-proxy': wrap(`const t=new Proxy(setTimeout,{}); t('x');`),
      'esc-constructor': wrap(`const k='constructor'; const F=(function(){})[k as any]; F('x')();`),
      'esc-descriptor': wrap(`const o:any={}; Object.defineProperty(o,'qq',{value:setTimeout}); const d=Object.getOwnPropertyDescriptor(o,'qq'); d?.value('x');`),
      'esc-promise-all': wrap(`Promise.all([setTimeout]).then(([t]:any)=>t('x'));`),
      'esc-direct-arg': wrap(`const run=(cb:any)=>cb('x'); run(setTimeout);`),
      'esc-spread-arg': wrap(`const run=(cb:any)=>cb('x'); run(...[setTimeout]);`),
      'esc-jsx-prop': `export default function Panel(){ const Child=({cb}:any)=>{ cb('x'); return <div/>; }; return <Child cb={setTimeout} />; }\n`,
    };
    for (const [id, body] of Object.entries(escapes)) {
      lens(id, { 'page.tsx': page, 'Panel.tsx': body });
    }
    const t = tiers();
    expect(t['esc-clean'].tier).toBe('DEV-ONLY');
    expect(t['esc-legit'].tier).toBe('DEV-ONLY');
    for (const id of Object.keys(escapes)) {
      if (id === 'esc-clean' || id === 'esc-legit') continue;
      expect(t[id].tier, id).not.toBe('DEV-ONLY');
    }
    for (const id of Object.keys(escapes)) {
      rmSync(join(dir, id), { recursive: true });
    }
  });

  it('cure21: cross-file, hook, JSX-children and private provenance', () => {
    const page = `import { notFound } from 'next/navigation';
import Panel from './Panel';
export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <Panel />;
}
`;
    const wrap = (body: string) =>
      `export default function Panel(){ const f=()=>{ ${body} };`
      + ` return <button onClick={f}>hi</button>; }\n`;
    const timer = `export const t = setTimeout;\n`;
    const cases: Record<string, Record<string, string>> = {
      'x21-named': {
        'Panel.tsx': `import { t } from './timer';\n`
          + wrap(`t('x');`),
        'timer.ts': timer,
      },
      'x21-default': {
        'Panel.tsx': `import t from './timer';\n` + wrap(`t('x');`),
        'timer.ts': `export default setTimeout;\n`,
      },
      'x21-namespace': {
        'Panel.tsx': `import * as ns from './timer';\n`
          + wrap(`ns.t('x');`),
        'timer.ts': timer,
      },
      'x21-reexport': {
        'Panel.tsx': `import { t } from './barrel';\n`
          + wrap(`t('x');`),
        'barrel.ts': `export { t } from './timer';\n`,
        'timer.ts': timer,
      },
      'x21-star-reexport': {
        'Panel.tsx': `import { t } from './barrel';\n`
          + wrap(`t('x');`),
        'barrel.ts': `export * from './timer';\n`,
        'timer.ts': timer,
      },
      'x21-dynamic': {
        'Panel.tsx': `export default function Panel(){`
          + ` const f=async()=>{ const m=await import('./timer');`
          + ` m.t('x'); };`
          + ` return <button onClick={f}>hi</button>; }\n`,
        'timer.ts': timer,
      },
      'x21-dynamic-destructure': {
        'Panel.tsx': `export default function Panel(){`
          + ` const f=async()=>{ const { t }=await import('./timer');`
          + ` t('x'); };`
          + ` return <button onClick={f}>hi</button>; }\n`,
        'timer.ts': timer,
      },
      // Legit imported timer called with a function stays exempt.
      'x21-legit-imported': {
        'Panel.tsx': `import { t } from './timer';\n`
          + wrap(`t(()=>{}, 10);`),
        'timer.ts': timer,
      },
      'x21-usestate': {
        'Panel.tsx': `import { useState } from 'react';\n`
          + `export default function Panel(){`
          + ` const [t]=useState(()=>setTimeout);`
          + ` const f=()=>t('x');`
          + ` return <button onClick={f}>hi</button>; }\n`,
      },
      'x21-usememo': {
        'Panel.tsx': `import { useMemo } from 'react';\n`
          + `export default function Panel(){`
          + ` const t=useMemo(()=>setTimeout, []);`
          + ` const f=()=>t('x');`
          + ` return <button onClick={f}>hi</button>; }\n`,
      },
      'x21-jsx-children': {
        'Panel.tsx': `export default function Panel(){`
          + ` const Child=({children}:any)=>{ children('x');`
          + ` return <div/>; };`
          + ` return <Child>{setTimeout}</Child>; }\n`,
      },
      'x21-private-field': {
        'Panel.tsx': wrap(
          `class C{ #t=setTimeout; run(){ this.#t('x'); } }`
          + ` new C().run();`),
      },
      'x21-private-method': {
        'Panel.tsx': wrap(
          `class C{ #get(){ return setTimeout; }`
          + ` run(){ this.#get()('x'); } } new C().run();`),
      },
      // False positives: debounce and legit context stay exempt.
      'x21-debounce': {
        'Panel.tsx': `export default function Panel(){`
          + ` const debounce=(fn:any,ms:number)=>{ let id:any;`
          + ` return (...a:any[])=>{ clearTimeout(id);`
          + ` id=setTimeout(()=>fn(...a),ms); }; };`
          + ` const save=debounce(()=>{},200);`
          + ` const f=()=>save();`
          + ` return <button onClick={f}>hi</button>; }\n`,
      },
      'x21-debounce-direct': {
        'Panel.tsx': wrap(
          `const debounce=(fn:any)=>setTimeout(fn,10);`
          + ` debounce(()=>{});`),
      },
      'x21-context': {
        'Panel.tsx': `import { createContext, useContext }`
          + ` from 'react';\n`
          + `const Ctx=createContext<any>(()=>{});\n`
          + `export default function Panel(){`
          + ` const save=useContext(Ctx);`
          + ` const f=()=>save('hello');`
          + ` return <button onClick={f}>hi</button>; }\n`,
      },
      // Eval-adjacent code-from-string sinks are graded.
      'x21-script-element': {
        'Panel.tsx': wrap(
          `const s=document.createElement('script');`
          + ` s.textContent='x'; document.body.appendChild(s);`),
      },
      'x21-innerhtml': {
        'Panel.tsx': wrap(
          `const d=document.createElement('div');`
          + ` d.innerHTML='<img src=x onerror=alert(1)>';`),
      },
      'x21-worker-blob': {
        'Panel.tsx': wrap(
          `const w=new Worker(URL.createObjectURL(`
          + `new Blob(['x'])));`),
      },
      'x21-worker-string': {
        'Panel.tsx': wrap(`const w=new Worker('x');`),
      },
      // Plain literal markup and a bundled worker file keep.
      'x21-innerhtml-literal': {
        'Panel.tsx': wrap(
          `const d=document.createElement('div');`
          + ` d.innerHTML='<div>hi</div>';`),
      },
      'x21-worker-file': {
        'Panel.tsx': wrap(`const w=new Worker('/worker.js');`),
      },
    };
    for (const [id, files] of Object.entries(cases)) {
      lens(id, { 'page.tsx': page, ...files });
    }
    const t = tiers();
    const exempt = ['x21-legit-imported', 'x21-debounce',
      'x21-debounce-direct', 'x21-context',
      'x21-innerhtml-literal', 'x21-worker-file'];
    for (const id of Object.keys(cases)) {
      if (exempt.includes(id)) {
        expect(t[id].tier, id).toBe('DEV-ONLY');
      } else {
        expect(t[id].tier, id).not.toBe('DEV-ONLY');
      }
    }
    for (const id of Object.keys(cases)) {
      rmSync(join(dir, id), { recursive: true });
    }
  });

  it('cure22: hook alias, export namespace, sinks, context FPs', () => {
    const page = `import { notFound } from 'next/navigation';
import Panel from './Panel';
export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <Panel />;
}
`;
    const wrap = (body: string) =>
      `export default function Panel(){ const f=()=>{ ${body} };`
      + ` return <button onClick={f}>hi</button>; }\n`;
    const timer = `export const t = setTimeout;\n`;
    const cases: Record<string, Record<string, string>> = {
      // Hook identity survives aliasing in every spelling.
      'x22-hook-alias': {
        'Panel.tsx': `import { useState as us } from 'react';\n`
          + `export default function Panel(){`
          + ` const [t]=us(()=>setTimeout);`
          + ` const f=()=>t('x');`
          + ` return <button onClick={f}>hi</button>; }\n`,
      },
      'x22-hook-alias-memo': {
        'Panel.tsx': `import { useMemo as um } from 'react';\n`
          + `export default function Panel(){`
          + ` const t=um(()=>setTimeout, []);`
          + ` const f=()=>t('x');`
          + ` return <button onClick={f}>hi</button>; }\n`,
      },
      'x22-hook-local-alias': {
        'Panel.tsx': `import { useState } from 'react';\n`
          + `const us=useState;\n`
          + `export default function Panel(){`
          + ` const [t]=us(()=>setTimeout);`
          + ` const f=()=>t('x');`
          + ` return <button onClick={f}>hi</button>; }\n`,
      },
      // export * as ns carries the namespace label.
      'x22-export-ns': {
        'Panel.tsx': `import { ns } from './barrel';\n`
          + wrap(`ns.t('x');`),
        'barrel.ts': `export * as ns from './timer';\n`,
        'timer.ts': timer,
      },
      // Script element: case and tag variable spellings.
      'x22-script-upper': {
        'Panel.tsx': wrap(
          `const s=document.createElement('SCRIPT');`
          + ` s.textContent='x'; document.body.appendChild(s);`),
      },
      'x22-script-tag-var': {
        'Panel.tsx': wrap(
          `const tag='script';`
          + ` const s=document.createElement(tag);`
          + ` s.textContent='x';`),
      },
      'x22-script-tag-concat': {
        'Panel.tsx': wrap(
          `const tag='scr'+'ipt';`
          + ` const s=document.createElement(tag);`),
      },
      // Worker blob URL through a variable.
      'x22-worker-blob-var': {
        'Panel.tsx': wrap(
          `const u=URL.createObjectURL(new Blob(['x']));`
          + ` const w=new Worker(u);`),
      },
      // JSX javascript: href in every spelling.
      'x22-jsx-js': {
        'Panel.tsx': `export default function Panel(){`
          + ` return <a href="javascript:alert(1)">hi</a>; }\n`,
      },
      'x22-jsx-js-expr': {
        'Panel.tsx': `export default function Panel(){`
          + ` return <a href={'javascript:alert(1)'}>hi</a>; }\n`,
      },
      'x22-jsx-js-var': {
        'Panel.tsx': `export default function Panel(){`
          + ` const u='javascript:alert(1)';`
          + ` return <a href={u}>hi</a>; }\n`,
      },
      // False positives: React context in every spelling,
      // const literal markup, bundled worker file variable,
      // plain https href stay exempt.
      'x22-react-context': {
        'Panel.tsx': `import React from 'react';\n`
          + `const Ctx=React.createContext(()=>{});\n`
          + `export default function Panel(){`
          + ` const save=React.useContext(Ctx);`
          + ` const f=()=>save('hello');`
          + ` return <button onClick={f}>hi</button>; }\n`,
      },
      'x22-react-ns-context': {
        'Panel.tsx': `import * as React from 'react';\n`
          + `const Ctx=React.createContext(()=>{});\n`
          + `export default function Panel(){`
          + ` const save=React.useContext(Ctx);`
          + ` const f=()=>save('hello');`
          + ` return <button onClick={f}>hi</button>; }\n`,
      },
      'x22-context-destructure': {
        'Panel.tsx': `import React from 'react';\n`
          + `const {createContext,useContext}=React;\n`
          + `const Ctx=createContext(()=>{});\n`
          + `export default function Panel(){`
          + ` const save=useContext(Ctx);`
          + ` const f=()=>save('hello');`
          + ` return <button onClick={f}>hi</button>; }\n`,
      },
      'x22-context-alias': {
        'Panel.tsx': `import { createContext as cc,`
          + ` useContext as uc } from 'react';\n`
          + `const Ctx=cc(()=>{});\n`
          + `export default function Panel(){`
          + ` const save=uc(Ctx);`
          + ` const f=()=>save('hello');`
          + ` return <button onClick={f}>hi</button>; }\n`,
      },
      'x22-innerhtml-const': {
        'Panel.tsx': wrap(
          `const html='<div>hi</div>';`
          + ` const d=document.createElement('div');`
          + ` d.innerHTML=html;`),
      },
      'x22-innerhtml-const-danger': {
        'Panel.tsx': wrap(
          `const html='<img src=x onerror=alert(1)>';`
          + ` const d=document.createElement('div');`
          + ` d.innerHTML=html;`),
      },
      'x22-worker-file-var': {
        'Panel.tsx': wrap(
          `const u='/worker.js'; const w=new Worker(u);`),
      },
      'x22-jsx-https': {
        'Panel.tsx': `export default function Panel(){`
          + ` return <a href="https://example.com/docs">hi</a>; }\n`,
      },
    };
    for (const [id, files] of Object.entries(cases)) {
      lens(id, { 'page.tsx': page, ...files });
    }
    const t = tiers();
    const exempt = ['x22-react-context', 'x22-react-ns-context',
      'x22-context-destructure', 'x22-context-alias',
      'x22-innerhtml-const', 'x22-worker-file-var',
      'x22-jsx-https'];
    for (const id of Object.keys(cases)) {
      if (exempt.includes(id)) {
        expect(t[id].tier, id).toBe('DEV-ONLY');
      } else {
        expect(t[id].tier, id).not.toBe('DEV-ONLY');
      }
    }
    for (const id of Object.keys(cases)) {
      rmSync(join(dir, id), { recursive: true });
    }
  });

  it('cure23: context provider, JSX spread, template sinks', () => {
    const page = `import { notFound } from 'next/navigation';
import Panel from './Panel';
export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <Panel />;
}
`;
    const wrap = (body: string) =>
      `export default function Panel(){ const f=()=>{ ${body} };`
      + ` return <button onClick={f}>hi</button>; }\n`;
    const ctxHead = `import { createContext, useContext }`
      + ` from 'react';\n`
      + `const Ctx=createContext<any>(()=>{});\n`
      + `const Child=()=>{ const save=useContext(Ctx);`
      + ` const f=()=>save('x');`
      + ` return <button onClick={f}>hi</button>; };\n`;
    const cases: Record<string, Record<string, string>> = {
      // Provider value provenance reaches the consumer.
      'x23-provider-timer': {
        'Panel.tsx': ctxHead
          + `export default function Panel(){`
          + ` return <Ctx.Provider value={setTimeout}>`
          + `<Child/></Ctx.Provider>; }\n`,
      },
      'x23-provider-object': {
        'Panel.tsx': `import { createContext, useContext }`
          + ` from 'react';\n`
          + `const Ctx=createContext<any>({save:()=>{}});\n`
          + `const Child=()=>{ const {save}=useContext(Ctx);`
          + ` const f=()=>save('x');`
          + ` return <button onClick={f}>hi</button>; };\n`
          + `export default function Panel(){`
          + ` return <Ctx.Provider value={{save:setTimeout}}>`
          + `<Child/></Ctx.Provider>; }\n`,
      },
      'x23-provider-spread': {
        'Panel.tsx': ctxHead
          + `export default function Panel(){`
          + ` const p={value:setTimeout};`
          + ` return <Ctx.Provider {...p}>`
          + `<Child/></Ctx.Provider>; }\n`,
      },
      'x23-provider-alias': {
        'Panel.tsx': ctxHead
          + `const P=Ctx.Provider;\n`
          + `export default function Panel(){`
          + ` return <P value={setTimeout}>`
          + `<Child/></P>; }\n`,
      },
      'x23-consumer-render': {
        'Panel.tsx': `import { createContext } from 'react';\n`
          + `const Ctx=createContext<any>(()=>{});\n`
          + `export default function Panel(){`
          + ` return <Ctx.Provider value={setTimeout}>`
          + `<Ctx.Consumer>{(save:any)=>{ save('x');`
          + ` return <div/>; }}</Ctx.Consumer>`
          + `</Ctx.Provider>; }\n`,
      },
      // Provider and consumer in different files than the
      // context definition: provenance crosses files.
      'x23-provider-cross-file': {
        'Panel.tsx': `import { Ctx } from './ctx';\n`
          + `import Child from './Child';\n`
          + `export default function Panel(){`
          + ` return <Ctx.Provider value={setTimeout}>`
          + `<Child/></Ctx.Provider>; }\n`,
        'ctx.ts': `import { createContext } from 'react';\n`
          + `export const Ctx=createContext<any>(()=>{});\n`,
        'Child.tsx': `import { useContext } from 'react';\n`
          + `import { Ctx } from './ctx';\n`
          + `export default function Child(){`
          + ` const save=useContext(Ctx);`
          + ` const f=()=>save('x');`
          + ` return <button onClick={f}>hi</button>; }\n`,
      },
      // Legit Provider values stay DEV-ONLY.
      'x23-provider-legit': {
        'Panel.tsx': ctxHead
          + `export default function Panel(){`
          + ` const save=(msg:string)=>{ void msg; };`
          + ` return <Ctx.Provider value={save}>`
          + `<Child/></Ctx.Provider>; }\n`,
      },
      'x23-provider-legit-object': {
        'Panel.tsx': `import { createContext, useContext }`
          + ` from 'react';\n`
          + `const Ctx=createContext<any>({save:()=>{}});\n`
          + `const Child=()=>{ const {save}=useContext(Ctx);`
          + ` const f=()=>save('hello');`
          + ` return <button onClick={f}>hi</button>; };\n`
          + `export default function Panel(){`
          + ` const save=(msg:string)=>{ void msg; };`
          + ` return <Ctx.Provider value={{save}}>`
          + `<Child/></Ctx.Provider>; }\n`,
      },
      'x23-provider-legit-cross-file': {
        'Panel.tsx': `import { Ctx } from './ctx';\n`
          + `import Child from './Child';\n`
          + `export default function Panel(){`
          + ` const save=(msg:string)=>{ void msg; };`
          + ` return <Ctx.Provider value={save}>`
          + `<Child/></Ctx.Provider>; }\n`,
        'ctx.ts': `import { createContext } from 'react';\n`
          + `export const Ctx=createContext<any>(()=>{});\n`,
        'Child.tsx': `import { useContext } from 'react';\n`
          + `import { Ctx } from './ctx';\n`
          + `export default function Child(){`
          + ` const save=useContext(Ctx);`
          + ` const f=()=>save('hello');`
          + ` return <button onClick={f}>hi</button>; }\n`,
      },
      // JSX spread href, inline and through a props var.
      'x23-spread-href': {
        'Panel.tsx': `export default function Panel(){`
          + ` return <a {...{href:'javascript:alert(1)'}}>`
          + `hi</a>; }\n`,
      },
      'x23-spread-href-var': {
        'Panel.tsx': `export default function Panel(){`
          + ` const props={href:'javascript:alert(1)'};`
          + ` return <a {...props}>hi</a>; }\n`,
      },
      'x23-spread-href-nested': {
        'Panel.tsx': `export default function Panel(){`
          + ` const props={href:'javascript:alert(1)'};`
          + ` return <a {...{...props}}>hi</a>; }\n`,
      },
      'x23-spread-href-legit': {
        'Panel.tsx': `export default function Panel(){`
          + ` const props={href:'https://example.com/docs'};`
          + ` return <a {...props}>hi</a>; }\n`,
      },
      // Template-expression href and script tag fold.
      'x23-template-href': {
        'Panel.tsx': 'export default function Panel(){'
          + " return <a href={`${'javascript'}:alert(1)`}>"
          + 'hi</a>; }\n',
      },
      'x23-template-href-var': {
        'Panel.tsx': 'export default function Panel(){'
          + " const scheme='javascript';"
          + ' return <a href={`${scheme}:alert(1)`}>'
          + 'hi</a>; }\n',
      },
      'x23-template-href-legit': {
        'Panel.tsx': 'export default function Panel(){'
          + " const scheme='https';"
          + ' return <a href={`${scheme}://example.com`}>'
          + 'hi</a>; }\n',
      },
      'x23-template-script': {
        'Panel.tsx': wrap(
          "const s=document.createElement(`scr${'ipt'}`);"
          + " s.textContent='x';"),
      },
      'x23-template-script-var': {
        'Panel.tsx': wrap(
          "const tag=`scr${'ipt'}`;"
          + ' const s=document.createElement(tag);'),
      },
      'x23-template-div': {
        'Panel.tsx': wrap(
          "const s=document.createElement(`di${'v'}`);"
          + " s.textContent='hi';"),
      },
    };
    for (const [id, files] of Object.entries(cases)) {
      lens(id, { 'page.tsx': page, ...files });
    }
    const t = tiers();
    const exempt = ['x23-provider-legit',
      'x23-provider-legit-object',
      'x23-provider-legit-cross-file',
      'x23-spread-href-legit', 'x23-template-href-legit',
      'x23-template-div'];
    for (const id of Object.keys(cases)) {
      if (exempt.includes(id)) {
        expect(t[id].tier, id).toBe('DEV-ONLY');
      } else {
        expect(t[id].tier, id).not.toBe('DEV-ONLY');
      }
    }
    for (const id of Object.keys(cases)) {
      rmSync(join(dir, id), { recursive: true });
    }
  });

  it('the real retired routes are REDIRECT to the lens that took them over', () => {
    const r = spawnSync(RUNNER[0], [...RUNNER[1], '--json'], { cwd: FRONTEND, encoding: 'utf-8', maxBuffer: 1e8 });
    const out = JSON.parse(r.stdout) as Array<{ lensId: string; tier: string; redirectsTo?: string }>;
    const law = out.find((x) => x.lensId === 'law');
    expect(law).toMatchObject({ tier: 'REDIRECT', redirectsTo: 'legal' });
    // Each retired route was folded into a rebuilt lens on purpose (Legal, Messages, Social,
    // Home, Food, Projects, Mind, Research). A new redirect has to be added here by hand, so one can't slip in unnoticed.
    const redirects = Object.fromEntries(out.filter((x) => x.tier === 'REDIRECT').map((x) => [x.lensId, x.redirectsTo]));
    expect(redirects).toEqual({
      consulting: 'projects',
      cooking: 'food',
      debate: 'research',
      disputes: 'legal',
      diy: 'household',
      ethics: 'legal',
      feed: 'social',
      forum: 'social',
      grounding: 'research',
      'home-improvement': 'household',
      law: 'legal',
      mail: 'message',
      meditation: 'mind',
      'mental-health': 'mind',
      parenting: 'household',
      paper: 'research',
      philosophy: 'research',
      reasoning: 'research',
      services: 'projects',
      thread: 'social',
      wellness: 'mind',
    });
  });
});
