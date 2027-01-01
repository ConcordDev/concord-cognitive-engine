'use client';

/**
 * Backup and restore for your own records: download everything you own as one
 * file, and put back whatever is missing from a file you saved earlier.
 * The file is checked first, so the counts are known before anything is written.
 */

import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Loader2, RotateCcw } from 'lucide-react';
import { api, lensRun } from '@/lib/api/client';

export interface RestoreCounts { total: number; imported: number; skipped: number }
interface Checked extends RestoreCounts { file: File; send: (check: boolean) => Promise<RestoreCounts> }
interface PackCheck { dtuCount?: number }
interface PackImport { imported?: { dtus: number; skipped: number } }

const records = (n: number) => `${n} ${n === 1 ? 'record' : 'records'}`;

function why(e: unknown): string {
  const said = (e as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
  if (typeof said === 'string' && said) return said;
  return e instanceof Error ? e.message : 'Something went wrong. Nothing was changed.';
}

const toServer = (body: unknown, type: string) => async (check: boolean): Promise<RestoreCounts> => {
  const { data } = await api.post(`/api/substrate/import${check ? '?check=1' : ''}`, body, { headers: { 'Content-Type': type } });
  if (!data?.ok) throw new Error(data?.error || 'The restore did not go through.');
  return { total: data.total, imported: data.imported, skipped: data.skipped };
};

/** A record pack carries checksums, so it goes through the pack importer that verifies them. */
const pack = (envelope: unknown) => async (check: boolean): Promise<RestoreCounts> => {
  const checked = await lensRun<PackCheck>('dtu_portability', 'validate', { envelope });
  if (!checked.data.ok) throw new Error('This pack is damaged or was changed after it was saved.');
  const total = checked.data.result?.dtuCount ?? 0;
  if (check) return { total, imported: total, skipped: 0 };
  const done = await lensRun<PackImport>('dtu_portability', 'import', { envelope });
  if (!done.data.ok) throw new Error(done.data.error || 'The restore did not go through.');
  return { total, imported: done.data.result?.imported?.dtus ?? 0, skipped: done.data.result?.imported?.skipped ?? 0 };
};

async function readBackup(file: File): Promise<Checked['send']> {
  const bytes = await file.arrayBuffer();
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (head[0] === 0x1f && head[1] === 0x8b) return toServer(bytes, 'application/gzip');
  let parsed: { dtus?: unknown; spec?: unknown; hashes?: unknown };
  try { parsed = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new Error('This isn’t a Concord backup. Choose the .gz or .json file you downloaded.'); }
  if (!parsed || !Array.isArray(parsed.dtus)) throw new Error('This file has no Concord records in it.');
  return parsed.spec && parsed.hashes ? pack(parsed) : toServer(parsed, 'application/json');
}

export function BackupRestore({ onRestored }: { onRestored?: (file: string, counts: RestoreCounts) => void | Promise<void> }) {
  const [busy, setBusy] = useState<'save' | 'check' | 'restore' | null>(null);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [done, setDone] = useState<RestoreCounts | null>(null);
  const [error, setError] = useState('');

  const run = async (what: 'save' | 'check' | 'restore', work: () => Promise<void>) => {
    setBusy(what); setError('');
    try { await work(); } catch (e) { setError(why(e)); } finally { setBusy(null); }
  };

  const save = () => run('save', async () => {
    const { data } = await api.get('/api/substrate/export', { responseType: 'arraybuffer' });
    const url = URL.createObjectURL(new Blob([data], { type: 'application/gzip' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `concord-backup-${new Date().toISOString().slice(0, 10)}.gz`;
    a.click();
    URL.revokeObjectURL(url);
  });

  const choose = (file: File) => run('check', async () => {
    setChecked(null); setDone(null);
    const send = await readBackup(file);
    setChecked({ file, send, ...(await send(true)) });
  });

  const restore = () => run('restore', async () => {
    if (!checked) return;
    const counts = await checked.send(false);
    setDone(counts); setChecked(null);
    await onRestored?.(checked.file.name, counts);
  });

  return (
    <div className="space-y-3">
      <button onClick={save} disabled={!!busy} className="w-full p-4 bg-void-800 rounded-lg hover:bg-void-700 transition-colors text-left disabled:opacity-50 flex items-center gap-3">
        {busy === 'save' ? <Loader2 className="w-8 h-8 text-neon-cyan animate-spin" /> : <Download className="w-8 h-8 text-neon-cyan" />}
        <span>
          <span className="block text-white font-medium">Download my backup</span>
          <span className="block text-void-400 text-sm">Every record you own, in one file</span>
        </span>
      </button>

      <label className={`w-full p-4 bg-void-800 rounded-lg hover:bg-void-700 transition-colors flex items-center gap-3 focus-within:ring-2 focus-within:ring-neon-blue ${busy ? 'opacity-50' : 'cursor-pointer'}`}>
        {busy === 'check' ? <Loader2 className="w-8 h-8 text-neon-blue animate-spin" /> : <RotateCcw className="w-8 h-8 text-neon-blue" />}
        <span>
          <span className="block text-white font-medium">Restore from a backup</span>
          <span className="block text-void-400 text-sm">Choose a .gz or .json file you downloaded. Only missing records are put back.</span>
        </span>
        <input
          type="file"
          aria-label="Choose a backup to restore"
          className="sr-only"
          accept=".gz,.gzip,.json"
          disabled={!!busy}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void choose(f); }}
        />
      </label>

      {checked && (
        <div className="p-4 bg-void-800 rounded-lg text-sm space-y-3">
          <p className="text-white font-medium truncate">{checked.file.name}</p>
          <p className="text-void-300">
            {records(checked.total)} in this backup.{checked.skipped > 0 && ` ${checked.skipped} already here or unreadable.`}
          </p>
          <p className="text-void-400 text-xs">Restored records are private to you. Attached files aren’t part of the backup.</p>
          <div className="flex gap-2">
            <button onClick={restore} disabled={!!busy || checked.imported === 0} className="btn-primary text-xs px-3 py-1.5 flex items-center gap-1 disabled:opacity-50">
              {busy === 'restore' && <Loader2 className="w-3 h-3 animate-spin" />}
              {checked.imported === 0 ? 'Nothing to restore' : `Restore ${records(checked.imported)}`}
            </button>
            <button onClick={() => setChecked(null)} disabled={!!busy} className="btn-secondary text-xs px-3 py-1.5">Cancel</button>
          </div>
        </div>
      )}
      {done && (
        <p role="status" className="flex items-center gap-2 text-sm text-neon-green">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {records(done.imported)} restored{done.skipped > 0 && `, ${done.skipped} left as they were`}.
        </p>
      )}
      {error && <p role="alert" className="flex items-center gap-2 text-sm text-red-300"><AlertTriangle className="w-4 h-4 shrink-0" /> {error}</p>}
    </div>
  );
}
