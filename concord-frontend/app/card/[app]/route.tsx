import { getShelfApp } from '@/lib/shell/shelf';
import { shareCard } from '@/lib/shell/share-card';

export const runtime = 'nodejs';

/** /card/trades.jpg: the picture for a shared link to that app. /card/concord.jpg is Concord's own. */
export async function GET(_request: Request, { params }: { params: Promise<{ app: string }> }) {
  const id = (await params).app.replace(/\.jpg$/, '');
  const app = id === 'concord' ? undefined : getShelfApp(id);
  if (id !== 'concord' && !app) return new Response('No such app', { status: 404 });
  const card = await shareCard(app), png = Buffer.from(await card.arrayBuffer()), headers = { 'Cache-Control': card.headers.get('cache-control')! };
  // Some messaging apps drop a picture over about 600 KB, and artwork as a PNG is twice that.
  try {
    const { default: sharp } = await import('sharp');
    return new Response(new Uint8Array(await sharp(png).jpeg({ quality: 88, mozjpeg: true }).toBuffer()), { headers: { ...headers, 'Content-Type': 'image/jpeg' } });
  } catch { return new Response(new Uint8Array(png), { headers: { ...headers, 'Content-Type': 'image/png' } }); }
}
