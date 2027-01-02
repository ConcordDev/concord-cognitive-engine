import { qrSvgDataUrl } from "./qr-svg.js";

export const PWA_DOWNLOAD_URL = "https://concord-os.org/download?from=qr";

export function pwaDownloadQrSvg() {
  const dataUrl = qrSvgDataUrl(PWA_DOWNLOAD_URL, { scale: 8, border: 4 });
  if (!dataUrl) throw new Error("download_url_qr_capacity_exceeded");
  const encoded = dataUrl.slice(dataUrl.indexOf(",") + 1);
  return Buffer.from(encoded, "base64").toString("utf8");
}
