'use client';

/** Paper: the admission ticket, its stub, and the code a door can scan. */
import { useMemo, type ReactNode } from 'react';
import QRCode from 'qrcode';
import css from './box.module.css';

export function Qr({ code }: { code: string }) {
  const { n, d } = useMemo(() => { const m = QRCode.create(code, { errorCorrectionLevel: 'M' }).modules; let d = ''; for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (m.get(y, x)) d += `M${x} ${y}h1v1h-1z`; return { n: m.size, d }; }, [code]);
  return <svg className={css.qr} viewBox={`-2 -2 ${n + 4} ${n + 4}`} role="img" aria-label={`Ticket code ${code}`} shapeRendering="crispEdges"><rect x="-2" y="-2" width={n + 4} height={n + 4} fill="#fff" /><path d={d} fill="#14171a" /></svg>;
}
/** `torn` parts the stub from the ticket. It is only ever set from what the server has saved. */
export function Admit({ children, stub, torn, tearing, small }: { children: ReactNode; stub: ReactNode; torn?: boolean; tearing?: boolean; small?: boolean }) {
  return <div className={css.admit} data-torn={torn || undefined} data-tearing={tearing || undefined} data-small={small || undefined}><div className={css.main}>{children}</div><div className={css.stub}>{stub}</div></div>;
}
