'use client';

/**
 * BookingLinkPanel — the owner's side of the public booking page. Make a link, copy it, turn it off.
 * What customers see lives at /book/[token]; Concord sends nothing on their behalf.
 */

import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';

interface Link {
  id: string; token: string; businessName: string; open: string; close: string;
  services: { name: string; duration: number; price: number }[];
  revokedAt: string | null; bookedCount: number;
  alerts?: 'on' | 'no_owner' | 'not_linked';
}
const ALERTS = {
  on: 'Telegram alerts on',
  no_owner: 'No alerts yet: the owner has not connected Telegram to the chat agent',
  not_linked: "No alerts yet: set this link as the chat agent's booking page",
};
interface Row { name: string; duration: string; price: string }

export function BookingLinkPanel() {
  const [links, setLinks] = useState<Link[]>([]);
  const [businessName, setBusinessName] = useState('');
  const [rows, setRows] = useState<Row[]>([{ name: '', duration: '30', price: '' }]);
  const [open, setOpen] = useState('09:00');
  const [close, setClose] = useState('17:00');
  const [shop, setShop] = useState('');
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  const refresh = useCallback(async () => {
    const r = await lensRun<{ links: Link[] }>('services', 'booking-link-list', {});
    setLinks(r.data?.ok ? r.data.result?.links || [] : []);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const create = async () => {
    const services = rows.filter((x) => x.name.trim()).map((x) => ({ name: x.name.trim(), duration: Number(x.duration) || 30, price: Number(x.price) || 0 }));
    const r = await lensRun('services', 'booking-link-create', { businessName, services, open, close, ...(shop.trim() ? { shop: shop.trim() } : {}) });
    if (r.data?.ok === false) { setMsg({ tone: 'bad', text: r.data?.error || 'Could not make the link.' }); return; }
    setMsg({ tone: 'ok', text: 'Booking link made. Copy it and share it.' });
    setBusinessName('');
    setShop('');
    setRows([{ name: '', duration: '30', price: '' }]);
    await refresh();
  };

  const urlFor = (l: Link) => `${window.location.origin}/book/${l.token}`;
  const copy = async (l: Link) => {
    try {
      await navigator.clipboard.writeText(urlFor(l));
      setMsg({ tone: 'ok', text: 'Link copied.' });
    } catch {
      setMsg({ tone: 'bad', text: `Copy failed. The link is ${urlFor(l)}` });
    }
  };
  const revoke = async (l: Link) => {
    const r = await lensRun('services', 'booking-link-revoke', { id: l.id });
    if (r.data?.ok === false) { setMsg({ tone: 'bad', text: r.data?.error || 'Could not turn that link off.' }); return; }
    setMsg({ tone: 'ok', text: 'Link turned off. The page now says so.' });
    await refresh();
  };

  const input = 'rounded border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-white';
  return (
    <section aria-label="Public booking link" className="space-y-3 rounded-xl border border-white/10 p-4">
      <h3 className="text-sm font-semibold text-white">Public booking link</h3>
      <p className="text-xs text-zinc-400">Anyone with the link can book one of your open times. Concord does not email or text them, and it does not take payments.</p>
      <div className="grid gap-2 sm:grid-cols-3">
        <input aria-label="Business name" placeholder="Business name" value={businessName} onChange={(e) => setBusinessName(e.target.value)} className={input} />
        <label className="flex items-center gap-2 text-xs text-zinc-400">Opens <input type="time" value={open} onChange={(e) => setOpen(e.target.value)} className={input} /></label>
        <label className="flex items-center gap-2 text-xs text-zinc-400">Closes <input type="time" value={close} onChange={(e) => setClose(e.target.value)} className={input} /></label>
      </div>
      <label className="block text-xs text-zinc-400">Chat agent page, if this business has one. The owner then gets each booking on Telegram.
        <input aria-label="Chat agent page" placeholder="https://concord-os.org/ask/shop-name" value={shop} onChange={(e) => setShop(e.target.value)} className={`${input} mt-1 block w-full`} />
      </label>
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <input aria-label={`Service ${i + 1} name`} placeholder="Service" value={r.name} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className={input} />
          <input aria-label={`Service ${i + 1} minutes`} placeholder="Minutes" inputMode="numeric" value={r.duration} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, duration: e.target.value } : x)))} className={input} />
          <input aria-label={`Service ${i + 1} price`} placeholder="Price (shown, not charged)" inputMode="decimal" value={r.price} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} className={input} />
        </div>
      ))}
      <div className="flex gap-2">
        <button type="button" onClick={() => setRows([...rows, { name: '', duration: '30', price: '' }])} className="text-xs text-zinc-300 underline">Add a service</button>
        <button type="button" onClick={() => void create()} className="rounded bg-teal-400 px-3 py-1.5 text-sm font-medium text-black">Make booking link</button>
      </div>
      {msg && <p role="status" className={`text-xs ${msg.tone === 'ok' ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
      <ul className="space-y-2">
        {links.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-200">
            <span className="flex-1">{l.businessName} · {l.services.map((s) => s.name).join(', ')} · {l.bookedCount} booked{l.alerts && !l.revokedAt ? <span className="block text-xs text-zinc-400">{ALERTS[l.alerts]}</span> : null}</span>
            {l.revokedAt ? <span className="text-xs text-zinc-500">Turned off</span> : (
              <>
                <button type="button" onClick={() => void copy(l)} className="rounded border border-white/20 px-2 py-1 text-xs">Copy link</button>
                <button type="button" onClick={() => void revoke(l)} className="rounded border border-white/20 px-2 py-1 text-xs">Turn off</button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
