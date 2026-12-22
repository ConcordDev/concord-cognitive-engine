/**
 * viewport-state — what is on the Proving Ground table, and what it is
 * called. The title comes from the thing on the table (design, then build,
 * then mesh), never from the beam study behind it: the bar strip used to
 * label an opened design with the stale study's name. A blank new design
 * has no title and no checks — nothing stale is presented as current.
 * Pure and pinned by tests/conkay-queue-health-viewport.test.ts.
 */

export interface TableState {
  /** A showcase/solved design is open. */
  designLabel?: string | null;
  /** A checked build report is open. */
  buildTitle?: string | null;
  /** A 3D mesh is in the viewport. */
  meshTitle?: string | null;
  /** The beam study's name (only its own label). */
  studyName?: string | null;
  /** New design: blank table, no stale study loaded. */
  blank?: boolean;
}

export type TableKind = 'blank' | 'design' | 'build' | 'mesh' | 'study';

export function tableKind(t: TableState): TableKind {
  if (t.designLabel) return 'design';
  if (t.buildTitle != null) return 'build';
  if (t.meshTitle != null) return 'mesh';
  if (t.blank) return 'blank';
  return 'study';
}

/** The label for what is on the table; null when the table is blank. */
export function viewportTitle(t: TableState): string | null {
  switch (tableKind(t)) {
    case 'design': return t.designLabel || null;
    case 'build': return t.buildTitle || t.meshTitle || 'ConKay build';
    case 'mesh': return t.meshTitle || 'ConKay model';
    case 'blank': return null;
    default: return t.studyName || null;
  }
}

/**
 * The name a save starts from: the design/build/mesh on the table when one
 * is, otherwise the study's own name. Never the stale study name while a
 * design is open.
 */
export function saveNameForTable(t: TableState): string {
  return viewportTitle(t) ?? '';
}

/** Beam-study readouts/checks describe the table only when the study is on it. */
export function studyIsOnTable(t: TableState): boolean {
  return tableKind(t) === 'study';
}
