'use client';

/** The judges' three lights. White only when the server has the set. Red, with the reason, when it refuses one. */
import type { ReactNode } from 'react';
import css from './platform.module.css';

export type Call = { at: 'off' | 'sent' | 'white' | 'red' | 'here'; text?: string; more?: string; n: number };
const SAID = { off: ['', ''], sent: ['Sending', ''], white: ['Saved', ''], red: ['Not saved', ''], here: ['On this device', 'Your sets go up when the signal is back. Keep going.'] };
export default function Lamps({ call, children }: { call: Call; children?: ReactNode }) {
  const [text, more] = SAID[call.at];
  return (
    <div className={css.judges}>
      <div className={css.lamps} data-call={call.at} key={`${call.at}${call.n}`} aria-hidden="true"><i /><i /><i /></div>
      <p role={call.at === 'red' ? 'alert' : 'status'} data-call={call.at}><b>{call.text || text}</b>{(call.more || more) && <span>{call.more || more}</span>}{call.at === 'off' && children}</p>
    </div>
  );
}
