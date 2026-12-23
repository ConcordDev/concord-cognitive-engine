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
