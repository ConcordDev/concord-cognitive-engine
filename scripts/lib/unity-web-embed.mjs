/**
 * Unity WebGL index.html post-process for the world-lens iframe.
 * Keep in sync with applyUnityWebEmbed in
 * concord-frontend/app/unity-client/index.html/route.ts (that copy also
 * runs at request time so an older committed index still full-bleeds).
 */
export function applyUnityWebEmbed(html) {
  let out = html;
  if (!out.includes('id="concord-unity-fullbleed"')) {
    const style =
      '<style id="concord-unity-fullbleed">' +
      "html,body,#unity-container,#unity-canvas{width:100%!important;height:100%!important;margin:0;padding:0;overflow:hidden;background:#000}" +
      "#unity-container.unity-desktop{left:0;top:0;transform:none;width:100%;height:100%}" +
      "#unity-footer{display:none!important}" +
      "</style>";
    out = /<\/head>/i.test(out) ? out.replace(/<\/head>/i, `${style}</head>`) : style + out;
  }
  if (!/\bdecompressionFallback\s*:/.test(out)) {
    out = out.replace(
      /showBanner:\s*unityShowBanner,/,
      "showBanner: unityShowBanner,\n        decompressionFallback: true,",
    );
  }
  // Expose the instance so the world lens can Quit() it before unloading the frame
  // (components/world/WorldUnityShell.tsx), instead of leaving the wasm heap and
  // /unity-ws to the browser's frame GC.
  if (!out.includes('window.unityInstance = unityInstance')) {
    out = out.replace(
      /\.then\(\(unityInstance\) => \{/,
      ".then((unityInstance) => {\n                window.unityInstance = unityInstance;",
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
