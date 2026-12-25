/** The picture for a shared workout: its name and lifts on the platform. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import sharp from 'sharp';
import { aimed, type SharedWorkoutPage } from '@/components/fitness/platform/say';
import { dtuBackendBase } from '@/lib/dtu/public-fetch';

export const runtime = 'nodejs';
const file = (p: string) => readFile(join(process.cwd(), 'public', p)), W = 1200, H = 630;
export async function GET(_r: Request, { params }: { params: Promise<{ slug: string }> }) {
  const r = await fetch(`${dtuBackendBase()}/api/public-share/workout/${encodeURIComponent((await params).slug)}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) }).catch(() => null), w = r?.ok ? ((await r.json()).result.workout as SharedWorkoutPage) : null;
  if (!w) return new Response('No such page', { status: 404 });
  const [head, ui, oak] = await Promise.all([file('fonts/Anton-Regular.ttf'), file('fonts/DMSans-Bold.ttf'), sharp(join(process.cwd(), 'public', 'fitness/oak.webp')).resize(W, H).modulate({ brightness: 0.62 }).jpeg({ quality: 82 }).toBuffer()]), lifts = w.lifts.slice(0, w.lifts.length > 5 ? 4 : 5), rest = w.lifts.length - lifts.length;
  return new ImageResponse(
    <div style={{ display: 'flex', width: W, height: H, background: '#6b4727', backgroundImage: `url(data:image/jpeg;base64,${oak.toString('base64')})`, backgroundSize: '1200px 630px', padding: 54, color: '#fdfaf2' }}>
      <div style={{ display: 'flex', flexDirection: 'column', width: 520, paddingRight: 40, justifyContent: 'center' }}>
        <div style={{ display: 'flex', fontFamily: 'Anton', fontSize: w.name.length > 26 ? 62 : w.name.length > 14 ? 82 : 108, lineHeight: 1.12 }}>{w.name}</div>
        {w.by && <div style={{ display: 'flex', marginTop: 20, fontSize: 32 }}>{`from ${w.by}`}</div>}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, justifyContent: 'center', padding: '18px 34px', background: '#1b1d1ef4', borderRadius: 14, borderLeft: '8px solid #5fd0cc' }}>
        {lifts.map((l, i) => <div key={i} style={{ display: 'flex', flexDirection: 'column', padding: '10px 0', borderTop: i ? '1px solid #ffffff26' : '0' }}><div style={{ display: 'flex', fontSize: 30 }}>{l.name}</div><div style={{ display: 'flex', fontSize: 25, color: '#b9bfbf' }}>{aimed(l, l.mode)}</div></div>)}
        {rest > 0 && <div style={{ display: 'flex', paddingTop: 10, fontSize: 25, color: '#b9bfbf' }}>{`and ${rest} more`}</div>}
      </div>
    </div>, { width: W, height: H, fonts: [{ name: 'Anton', data: head, weight: 400 }, { name: 'DM Sans', data: ui, weight: 700 }], headers: { 'Cache-Control': 'public, max-age=300' } });
}
