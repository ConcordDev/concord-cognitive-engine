'use client';

/**
 * One row of the quick-page list (S6, P4): title, word count, last edited
 * (local time), and the page's first line. The full text is one disclosure
 * away; there is no whole-body dump and no monospace prose. Row actions live
 * in a single menu so a phone row is one column and nothing overlaps.
 */

import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { countWords, editedLabel, firstLine } from './pageMeta';

export interface GalleyPage { id: string; title: string; body: string; updatedAt?: string }

export function PageRow({ item, exporting, armed, onOpen, onExportJson, onExportCsv, onArm, onCancelArm, onDelete }: {
  item: GalleyPage;
  exporting: boolean;
  armed: boolean;
  onOpen: () => void;
  onExportJson: () => void;
  onExportCsv: () => void;
  onArm: () => void;
  onCancelArm: () => void;
  onDelete: () => Promise<void>;
}) {
  const words = countWords(item.body);
  const first = firstLine(item.body);
  const edited = editedLabel(item.updatedAt);
  return (
    <li className="gl-row" data-testid={`page-row-${item.id}`}>
      <h2 className="gl-heading gl-row-title">
        <button type="button" onClick={onOpen} data-testid={`open-page-${item.id}`}>{item.title}</button>
      </h2>
      <div className="gl-row-meta gl-mono">
        <span data-testid={`page-words-${item.id}`}>{words} word{words === 1 ? '' : 's'}</span>
        {edited ? <span data-testid={`page-edited-${item.id}`}>{edited}</span> : null}
      </div>
      {first ? (
        <>
          <p className="gl-row-first" data-testid={`page-first-${item.id}`}>{first}</p>
          <details className="gl-row-read">
            <summary>Read the page</summary>
            <p className="gl-prose" data-testid={`creative-writing-body-${item.id}`}>{item.body}</p>
          </details>
        </>
      ) : (
        <p className="gl-row-first" data-testid={`page-first-${item.id}`}>No text yet — open the page to write.</p>
      )}
      <details className="gl-menu">
        <summary aria-label={`Actions for ${item.title}`}>⋯</summary>
        <div className="gl-menu-items">
          <button type="button" data-testid={`edit-page-${item.id}`} onClick={onOpen}>Edit</button>
          <button type="button" data-testid={`export-json-${item.id}`} disabled={exporting} onClick={onExportJson}>Export JSON</button>
          <button type="button" data-testid={`export-csv-${item.id}`} disabled={exporting} onClick={onExportCsv}>Export CSV</button>
          <StickyDeleteConfirm
            armed={armed}
            onArm={onArm}
            onCancel={onCancelArm}
            onConfirm={onDelete}
            armLabel="Delete"
            confirmLabel={`Delete “${item.title}”?`}
            className="gl-link"
          />
        </div>
      </details>
    </li>
  );
}
