/** The picture for a shared event link when the host hasn't added one: the name on a lit sign. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { clock, day, type Page } from '@/components/events/box/say';
import { dtuBackendBase } from '@/lib/dtu/public-fetch';

export const runtime = 'nodejs';
const file = (p: string) => readFile(join(process.cwd(), 'public', p)), W = 1200, H = 630, STEP = 60;
/** Bulbs all the way round, evenly spaced. */
const BULBS = [...Array.from({ length: 20 }, (_, i) => [30 + i * STEP, 30]), ...Array.from({ length: 20 }, (_, i) => [30 + i * STEP, H - 30]), ...Array.from({ length: 8 }, (_, i) => [30, 93 + i * 63.4]), ...Array.from({ length: 8 }, (_, i) => [W - 30, 93 + i * 63.4])];

export async function GET(_r: Request, { params }: { params: Promise<{ slug: string }> }) {
  const r = await fetch(`${dtuBackendBase()}/api/public-share/event/${encodeURIComponent((await params).slug)}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) }).catch(() => null), p = r?.ok ? ((await r.json()).result as Page) : null;
  if (!p) return new Response('No such page', { status: 404 });
  const [head, ui] = await Promise.all([file('fonts/Limelight-Regular.ttf'), file('fonts/DMSans-Bold.ttf')]), { event: e, design: d } = p, name = d.headline || e.name, when = e.cancelled ? 'Called off' : [e.day && day(e.day, { weekday: 'long', month: 'long' }), e.start && clock(e.start)].filter(Boolean).join(', ');
  return new ImageResponse(
    <div style={{ display: 'flex', width: W, height: H, background: '#14181a', position: 'relative' }}>
      <div style={{ position: 'absolute', display: 'flex', left: 60, top: 60, width: W - 120, height: H - 120, border: '5px solid #b98f45', backgroundImage: 'radial-gradient(circle at 50% 45%, #fffdf2 0%, #fdf0c9 62%, #eed08c 100%)', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '20px 60px', textAlign: 'center', color: '#1c1712' }}>
        <div style={{ display: 'flex', fontFamily: 'Limelight', fontSize: name.length > 40 ? 62 : name.length > 22 ? 82 : 104, lineHeight: 1.08 }}>{name}</div>
        <div style={{ display: 'flex', marginTop: 26, fontSize: 38 }}>{when}</div>
        {e.venue && <div style={{ display: 'flex', marginTop: 6, fontSize: 32, color: '#5b4b2c' }}>{e.venue}</div>}
      </div>
      {BULBS.map(([x, y], i) => <div key={i} style={{ position: 'absolute', left: x - 13, top: y - 13, width: 26, height: 26, borderRadius: 13, backgroundImage: 'radial-gradient(circle, #fffbe6 0%, #ffdf95 55%, #e2a13d 100%)', boxShadow: '0 0 16px 5px rgba(255,190,90,0.55)' }} />)}
    </div>, { width: W, height: H, fonts: [{ name: 'Limelight', data: head, weight: 400 }, { name: 'DM Sans', data: ui, weight: 700 }], headers: { 'Cache-Control': 'public, max-age=300' } });
}
