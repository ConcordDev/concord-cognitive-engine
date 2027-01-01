import { NextRequest, NextResponse } from 'next/server';

/**
 * /ask/<shop>: a page with nothing but one shop's chat, for a shop with no website, a QR code
 * or a bio link. Served as plain HTML and not as an app page, so a stranger's phone loads one
 * small script instead of the whole app. Everything on screen comes from that script,
 * public/embed/chat.js.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const known = /^[a-z0-9][a-z0-9-]{0,79}$/.test(slug);
  const nonce = (request.headers.get('x-nonce') ?? '').replace(/[^A-Za-z0-9+/=_-]/g, '');
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<title>${known ? 'Ask a question' : 'Page not found'}</title>
<link rel="icon" href="/favicon.svg">
</head>
<body>
${known
    ? `<noscript><p>This chat needs JavaScript. Turn it on, or contact the business directly.</p></noscript>
<script async nonce="${nonce}" src="/embed/chat.js" data-shop="${slug}" data-page></script>`
    : '<p>This link does not match any business. Check that you copied all of it.</p>'}
</body>
</html>
`;
  return new NextResponse(html, {
    status: known ? 200 : 404,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
