'use client';
import Link from 'next/link';
import { useState } from 'react';
import { send } from '@/lib/founder/api';
import { makeDevice, onThisDevice, readerName } from '@/lib/founder/touch';
import type { Done, Me, System } from '@/lib/founder/types';
import { ago, bytes, forHowLong, many, num, shortDay, when } from '@/lib/founder/words';
import { useScreen, Waiting, type ScreenProps } from './screen';

const ENDED = { done: '', failed: 'Didn’t happen. ', unclear: 'Not sure. ', running: 'Still going. ' } as const;

export function SystemScreen({ ask, now, round, busy }: ScreenProps) {
  const loaded = useScreen<{ system: System; history: Done[] }>('/system', round);
  const me = useScreen<Me>('/me', round, 0);
  const s = loaded.data?.system, history = loaded.data?.history;
  const t = now || s?.up_since || 0;
  return (
    <div className="fd-page">
      <h1>System</h1>
      <section>
        <h2>Who can approve</h2>
        <Waiting loaded={me} what="your devices" />
        {me.data && <Devices me={me.data} ask={ask} busy={busy} reload={me.reload} />}
      </section>
      <Waiting loaded={loaded} what="the machines" />
      {s && (
        <div className="fd-split">
          <section>
            <h2>The server</h2>
            <dl className="fd-pairs fd-num">
              <dt>Running for</dt><dd>{forHowLong(s.up_since, t)}</dd>
              <dt>Last backup</dt><dd className={s.backup?.healthy ? '' : 'fd-hot'}>{s.backup?.last ? `${ago(s.backup.last, t)}${s.backup.bytes ? `, ${bytes(s.backup.bytes)}` : ''}` : 'None found'}</dd>
              <dt>Free space</dt><dd>{s.disk ? `${bytes(s.disk.free)} of ${bytes(s.disk.size)}` : 'Can’t tell'}</dd>
              <dt>Database</dt><dd>{s.database === null ? 'Can’t tell' : bytes(s.database)}</dd>
              <dt>Memory in use</dt><dd>{bytes(s.memory)}</dd>
              <dt>Messages stuck</dt><dd className={s.messages.stuck ? 'fd-hot' : ''}>{num(s.messages.stuck)}</dd>
              <dt>Messages that failed today</dt><dd>{num(s.messages.failed)}</dd>
              {s.ai.agents_month_usd !== null && <><dt>Client AI this month</dt><dd>${s.ai.agents_month_usd.toFixed(2)}</dd></>}
              {s.ai.pool_usd !== null && <><dt>Client AI credit left</dt><dd>${s.ai.pool_usd.toFixed(2)}</dd></>}
              {s.ai.site_day_calls !== null && <><dt>Site AI, last day</dt><dd>{many(s.ai.site_day_calls, 'call')}{s.ai.site_day_usd !== null ? `, $${s.ai.site_day_usd.toFixed(2)}` : ''}</dd></>}
            </dl>
          </section>
          <section>
            <h2>What’s switched on</h2>
            <ul style={{ display: 'grid', gap: 12 }}>{s.switches.map((w) => <li key={w.name}><span className={w.on ? 'fd-on' : 'fd-off'}>{w.name}</span><span className="sr-only">{w.on ? ' is on' : ' is off'}</span>{!w.on && <p className="fd-mute" style={{ paddingLeft: 18 }}>{w.off}</p>}</li>)}</ul>
          </section>
        </div>
      )}
      {s && (
        <section>
          <h2>{s.errors.day ? `${many(s.errors.day, 'error')}${s.errors.since ? ` since ${when(s.errors.since, t)}` : ''}` : 'No errors'}</h2>
          <ul className="fd-list">{s.errors.top.map((e) => <li key={`${e.source}${e.text}`} className="fd-line"><div style={{ minWidth: 0, overflowWrap: 'anywhere' }}><b>{e.source}</b> {e.text}</div><span className="fd-mute">{many(e.count, 'time')}, last {ago(e.last, t)}</span></li>)}</ul>
        </section>
      )}
      {history && (
        <section>
          <h2>What you’ve done</h2>
          {!history.length && <p className="fd-mute">Everything you approve is written down here.</p>}
          <ul className="fd-list">{history.map((h) => (
            <li key={h.id} className="fd-line"><div style={{ minWidth: 0 }}><b>{h.title}</b><p className={h.status === 'done' ? 'fd-mute' : 'fd-hot'}>{ENDED[h.status]}{h.said}</p></div>
              <div><span className="fd-mute">{when(h.at, t)}</span>{h.undo && <p><button type="button" className="fd-quiet" disabled={busy} onClick={() => ask(h.undo!.action, h.undo!.input)}>Undo</button></p>}</div></li>
          ))}</ul>
        </section>
      )}
    </div>
  );
}

const thisDevice = () => (/iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : /Macintosh/.test(navigator.userAgent) ? 'Mac' : /Windows/.test(navigator.userAgent) ? 'Windows PC' : /Android/.test(navigator.userAgent) ? 'Android phone' : 'This device');

/** The first device needs the password and two-step code. Each one after needs a code from a device already here. */
function Devices({ me, ask, busy, reload }: { me: Me; reload: () => Promise<unknown> } & Pick<ScreenProps, 'ask' | 'busy'>) {
  const first = !me.devices.length;
  const [form, setForm] = useState({ password: '', code: '', ticket: '', name: thisDevice() });
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState('');
  const [working, setWorking] = useState(false);
  const field = (key: keyof typeof form) => ({ value: form[key], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value }) });
  const setUp = async (e: React.FormEvent) => {
    e.preventDefault(); setSaid(''); setWorking(true);
    const start = await send<{ ask_id: string; challenge: string; user: { id: string; name: string }; known: string[] }>('/device/start', first ? { password: form.password, code: form.code } : { ticket: form.ticket });
    if (!start.ok) { setSaid(onThisDevice(start.message)); setWorking(false); return; }
    try {
      const credential = await makeDevice(start);
      const done = await send<{ message: string }>('/device/finish', { ask_id: start.ask_id, credential, name: form.name }, { once: true });
      setSaid(onThisDevice(done.message));
      if (done.ok) { setForm({ ...form, password: '', code: '', ticket: '' }); setOpen(false); }
    } catch (err) { setSaid((err as Error).message); }
    await reload(); setWorking(false);
  };
  return (
    <>
      {first ? <p style={{ maxWidth: 620, marginBottom: 18 }}>You can look at everything now. To change anything, set up {readerName()} on this device first.</p> : (
        <ul className="fd-list" style={{ maxWidth: 720, marginBottom: 18 }}>{me.devices.map((d) => <li key={d.device_id} className="fd-line"><div><b>{d.name}</b> <span className="fd-mute">Added {shortDay(d.added_at)}{d.used_at ? `, last used ${shortDay(d.used_at)}` : ''}</span></div><button type="button" className="fd-quiet" disabled={busy} onClick={() => ask('device_remove', { device: d.device_id })}>Remove</button></li>)}</ul>
      )}
      {!first && !open && <div className="fd-row"><button type="button" className="fd-btn" disabled={busy} onClick={() => ask('device_add')}>Get a code for another device</button><button type="button" className="fd-btn" onClick={() => { setOpen(true); setSaid(''); }}>I have a code. Set up this one</button></div>}
      {first && !me.two_step && <p>Turn on two-step sign-in first. <Link className="fd-quiet" href="/lenses/settings">Open Settings</Link></p>}
      {(first ? me.two_step : open) && (
        <form onSubmit={setUp} style={{ display: 'grid', gap: 14, maxWidth: 420 }}>
          {first ? (
            <>
              <label className="fd-field"><span>Your Concord password</span><input type="password" autoComplete="current-password" required {...field('password')} /></label>
              <label className="fd-field"><span>Two-step code</span><input inputMode="numeric" autoComplete="one-time-code" required {...field('code')} /></label>
            </>
          ) : <label className="fd-field"><span>The code from your other device</span><input inputMode="numeric" autoComplete="off" required {...field('ticket')} /></label>}
          <label className="fd-field"><span>What to call this device</span><input maxLength={60} required {...field('name')} /></label>
          <div className="fd-row"><button type="submit" className="fd-btn fd-go" disabled={working}>{working ? `Waiting for ${readerName()}` : `Set up ${readerName()}`}</button>{!first && <button type="button" className="fd-btn" disabled={working} onClick={() => setOpen(false)}>Cancel</button>}</div>
        </form>
      )}
      <p role="status" style={{ marginTop: said ? 14 : 0 }}>{said}</p>
    </>
  );
}
