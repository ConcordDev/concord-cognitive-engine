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
// Same invocation as the npm script the CI gate runs (tsx is fetched by npx).
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';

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
  const r = spawnSync(NPX, ['--yes', 'tsx', SCRIPT, `--lenses-dir=${dir}`, ...args], { cwd: FRONTEND, encoding: 'utf-8' });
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

  it('the real retired routes are REDIRECT to the lens that took them over', () => {
    const r = spawnSync(NPX, ['--yes', 'tsx', SCRIPT, '--json'], { cwd: FRONTEND, encoding: 'utf-8', maxBuffer: 1e8 });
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
