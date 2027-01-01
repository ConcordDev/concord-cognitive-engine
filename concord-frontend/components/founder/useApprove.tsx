'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { send } from '@/lib/founder/api';
import { onThisDevice, readerName, touch } from '@/lib/founder/touch';

interface Plan { ask_id: string; challenge: string; devices: string[]; title: string; lines: string[]; button: string }
interface Shown { kind: 'key' | 'link' | 'code'; value: string; note: string }
type Step = { at: 'reading' | 'busy'; plan: Plan } | { at: 'over'; title: string; message: string; ok: boolean; shown?: Shown; setUp?: boolean };
export type Ask = (action: string, input?: Record<string, unknown>) => Promise<void>;

/**
 * The only way the founder's screens change anything: the server says what would happen, the
 * founder reads it, and a fingerprint says yes. `after` runs once it's over, done or not.
 */
export function useApprove({ after, setUp }: { after: () => void; setUp: () => void }) {
  const [step, setStep] = useState<Step | null>(null);
  const [waiting, setWaiting] = useState(false);
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (step && !box.current?.open) box.current?.showModal(); }, [step]);

  const ask = useCallback<Ask>(async (action, input = {}) => {
    setWaiting(true);
    const r = await send<Plan>('/ask', { action, input });
    setWaiting(false);
    setStep(r.ok ? { at: 'reading', plan: r } : { at: 'over', title: 'Nothing was done', message: onThisDevice(r.message), ok: false, setUp: r.error === 'no_device' });
  }, []);

  const shut = () => {
    if (step?.at === 'busy') return;
    if (step?.at === 'reading') void send('/cancel', { ask_id: step.plan.ask_id });
    box.current?.close(); setStep(null);
  };
  const approve = async (plan: Plan) => {
    setStep({ at: 'busy', plan });
    let credential;
    try { credential = await touch(plan.challenge, plan.devices); } catch (err) {
      void send('/cancel', { ask_id: plan.ask_id });
      setStep({ at: 'over', title: 'Nothing was done', message: (err as Error).message.replace(' Nothing was done.', ''), ok: false });
      return;
    }
    const r = await send<{ message: string; shown?: Shown }>('/approve', { ask_id: plan.ask_id, credential }, { once: true });
    setStep({ at: 'over', title: r.ok ? 'Done' : r.error === 'no_answer' ? 'Not sure' : 'That didn’t happen', message: onThisDevice(r.message), ok: r.ok, shown: r.ok ? r.shown : undefined });
    after();
  };

  const dialog = (
    <dialog ref={box} aria-labelledby="fd-ask-title" onCancel={(e) => { e.preventDefault(); shut(); }}>
      {step && step.at !== 'over' && (
        <>
          <h2 id="fd-ask-title">{step.plan.title}</h2>
          <ul>{step.plan.lines.map((l) => <li key={l}>{l}</li>)}</ul>
          <div className="fd-row">
            <button type="button" className="fd-btn fd-go" disabled={step.at === 'busy'} onClick={() => approve(step.plan)}>{step.at === 'busy' ? `Waiting for ${readerName()}` : step.plan.button}</button>
            <button type="button" className="fd-btn" disabled={step.at === 'busy'} onClick={shut}>Cancel</button>
            <span className="fd-mute">{step.at === 'busy' ? '' : `Asks for ${readerName()}`}</span>
          </div>
        </>
      )}
      {step?.at === 'over' && (
        <div role="status">
          <h2 id="fd-ask-title">{step.title}</h2>
          <p style={{ marginBottom: 20 }}>{step.message}</p>
          {step.shown && <Secret shown={step.shown} />}
          <div className="fd-row">
            {step.setUp && <button type="button" className="fd-btn fd-go" onClick={() => { shut(); setUp(); }}>Set it up</button>}
            <button type="button" className="fd-btn" onClick={shut}>Close</button>
          </div>
        </div>
      )}
    </dialog>
  );
  return { ask, dialog, waiting };
}

function Secret({ shown }: { shown: Shown }) {
  const [copied, setCopied] = useState('');
  const copy = async () => {
    try { await navigator.clipboard.writeText(shown.value); setCopied('Copied'); } catch { setCopied('Select it and copy it by hand'); }
  };
  return (
    <div style={{ marginBottom: 20 }}>
      <code className="fd-secret">{shown.value}</code>
      <p className="fd-row"><button type="button" className="fd-btn" onClick={copy}>Copy</button><span className="fd-mute">{copied || shown.note}</span></p>
    </div>
  );
}
