import type { NextRequest } from 'next/server';
import { unityKernelGatewayUrl } from '@/lib/unity-iframe-config';
import { resolveUnityIndexFile } from '@/lib/unity-web-files';

// Serves the Unity WebGL export's index.html with two request-time injections:
//
// 1. The CURRENT request's CSP nonce on every <script> tag — same reason as
//    app/godot-client/index.html/route.ts. Unity's stock Web template ships
//    createUnityInstance bootstrap scripts with no nonce; under the app's
//    strict-dynamic CSP a static public/index.html is refused outright.
//
// 2. window.CONCORD_UNITY_CONFIG — gateway URL, world id, optional token —
//    so the WebGL ConcordClient (jslib WebSocket) does not hardcode
//    wss://live.concordos.ai. Query params win. Missing gateway: production
//    is same-origin /unity-ws; loopback pins ws://127.0.0.1:5050/unity-ws
//    because Next cannot upgrade WebSockets.
//
// Index sources: resolveUnityIndexFile walks cwd/public, gitignored
// staging, and standalone's ../../public so a partial standalone copy
// (HTML only, no Build/) still finds the committed player.

export function resolveUnityIndexPath(): string | null {
  return resolveUnityIndexFile();
}

/** Full-bleed iframe + gzip fallback. Idempotent. */
export function applyUnityWebEmbed(html: string): string {
  let out = html;
  if (!out.includes('id="concord-unity-fullbleed"')) {
    const style =
      '<style id="concord-unity-fullbleed">' +
      'html,body,#unity-container,#unity-canvas{width:100%!important;height:100%!important;margin:0;padding:0;overflow:hidden;background:#000}' +
      '#unity-container.unity-desktop{left:0;top:0;transform:none;width:100%;height:100%}' +
      '#unity-footer{display:none!important}' +
      '</style>';
    out = /<\/head>/i.test(out) ? out.replace(/<\/head>/i, `${style}</head>`) : style + out;
  }
  if (!/\bdecompressionFallback\s*:/.test(out)) {
    out = out.replace(
      /showBanner:\s*unityShowBanner,/,
      'showBanner: unityShowBanner,\n        decompressionFallback: true,',
    );
  }
  // Expose the instance so the world lens can Quit() it before unloading the frame
  // (components/world/WorldUnityShell.tsx), instead of leaving the wasm heap and
  // /unity-ws to the browser's frame GC.
  if (!out.includes('window.unityInstance = unityInstance')) {
    out = out.replace(
      /\.then\(\(unityInstance\) => \{/,
      '.then((unityInstance) => {\n                window.unityInstance = unityInstance;',
    );
  }
  // A failed start used to be a browser alert over a dead loading bar. Tell the
  // world lens instead (WorldUnityShell listens) so it can say so in plain words
  // and open the lighter tools.
  out = out.replace(
    /\.catch\(\(message\) => \{\s*alert\(message\);\s*\}\)/,
    '.catch((message) => {\n                var bar = document.querySelector("#unity-loading-bar"); if (bar) bar.style.display = "none";\n                try { window.parent.postMessage({ type: "concordia-unity-error", message: String(message) }, window.location.origin); } catch (e) { /* no parent */ }\n              })',
  );
  out = out.replace(/canvas\.style\.width = "960px";/, 'canvas.style.width = "100%";');
  out = out.replace(/canvas\.style\.height = "600px";/, 'canvas.style.height = "100%";');
  return out;
}

export const UNITY_CONFIG_KEYS = [
  'CONCORD_GATEWAY_URL',
  'CONCORD_AUTH_TOKEN',
  'CONCORD_WORLD_ID',
] as const;

export function injectNonce(html: string, nonce: string): string {
  return html.replace(/<script(?![^>]*\bnonce=)([^>]*)>/gi, (_match, attrs) => `<script nonce="${nonce}"${attrs}>`);
}

export function resolveRequestOrigin(request: NextRequest): string {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (!host) return request.nextUrl.origin;
  const proto = request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol.replace(':', '');
  return `${proto}://${host}`;
}

export function buildUnityConfig(
  searchParams: URLSearchParams,
  defaultOrigin?: string,
): { gatewayUrl: string; worldId: string; token: string } {
  const origin = defaultOrigin || '';
  return {
    gatewayUrl: searchParams.get('CONCORD_GATEWAY_URL') || unityKernelGatewayUrl(origin),
    worldId: searchParams.get('CONCORD_WORLD_ID') || 'concordia-hub',
    token: searchParams.get('CONCORD_AUTH_TOKEN') || '',
  };
}

export function injectUnityConfig(html: string, config: { gatewayUrl: string; worldId: string; token: string }, nonce?: string): string {
  const payload = JSON.stringify(config);
  const nonceAttr = nonce ? ` nonce="${nonce}"` : '';
  const tag = `<script${nonceAttr}>window.CONCORD_UNITY_CONFIG=${payload};</script>`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>${tag}`);
  }
  return tag + html;
}
