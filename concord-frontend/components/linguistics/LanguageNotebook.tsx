'use client';

import { useState } from 'react';
import { NOTEBOOK_TABS, type ModeTab } from './linguistics-shared';
import { NotebookPanel } from './NotebookPanel';

/** The language notebook with its own section picker. */
export function LanguageNotebook() {
  const [mode, setMode] = useState<ModeTab>('Analyses');
  return (
    <div>
      <div role="group" aria-label="Notebook section" className="mb-3 flex flex-wrap gap-2">
        {NOTEBOOK_TABS.map((t) => (
          <button key={t.id} type="button" aria-pressed={mode === t.id} onClick={() => setMode(t.id)}
            className={`min-h-11 rounded-full border border-zinc-700 px-4 text-sm ${mode === t.id ? 'bg-fuchsia-600 font-bold text-white' : 'bg-zinc-900 text-zinc-200'}`}>
            {t.label}
          </button>
        ))}
      </div>
      <NotebookPanel mode={mode} />
    </div>
  );
}
