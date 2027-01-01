'use client';

/** Undo, delete and clear, right beside the notes or pads they act on. */
import { Redo2, SlidersHorizontal, Trash2, Undo2 } from 'lucide-react';

export interface UndoControl { canUndo: boolean; canRedo: boolean; undo: () => void; redo: () => void }

const key = 'flex h-6 flex-shrink-0 items-center gap-1 rounded bg-white/10 px-2 text-zinc-100 hover:bg-white/15 disabled:opacity-35 max-sm:h-9 max-sm:px-2.5 max-sm:text-xs';

export function EditKeys({ history, selected, onDelete, what, onClear, clearLabel = 'Clear all', canClear, tools, onTools }: {
  history?: UndoControl;
  /** How many things are selected; Delete shows only when something is. */
  selected?: number;
  onDelete?: () => void;
  /** What one selected thing is called. */
  what?: string;
  onClear: () => void;
  clearLabel?: string;
  canClear: boolean;
  /** On a phone the rest of the controls sit behind one button. */
  tools?: boolean;
  onTools?: () => void;
}) {
  return (
    <span className="flex flex-shrink-0 items-center gap-1" role="group" aria-label="Edit">
      {history && (
        <>
          <button type="button" className={key} disabled={!history.canUndo} onClick={history.undo} data-testid="edit-undo"><Undo2 className="h-3.5 w-3.5" aria-hidden /> Undo</button>
          <button type="button" className={key} disabled={!history.canRedo} onClick={history.redo} aria-label="Redo" title="Redo"><Redo2 className="h-3.5 w-3.5" aria-hidden /></button>
        </>
      )}
      {!!selected && onDelete
        ? <button type="button" className={`${key} text-rose-200`} onClick={onDelete} data-testid="edit-delete"><Trash2 className="h-3.5 w-3.5" aria-hidden /> Delete {selected > 1 ? selected : what}</button>
        : <button type="button" className={key} disabled={!canClear} onClick={onClear} data-testid="edit-clear">{clearLabel}</button>}
      {onTools && <button type="button" className={key} aria-expanded={!!tools} onClick={onTools} data-testid="edit-tools"><SlidersHorizontal className="h-3.5 w-3.5" aria-hidden /> {tools ? 'Hide tools' : 'Tools'}</button>}
    </span>
  );
}
