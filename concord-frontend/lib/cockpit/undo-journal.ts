import { api } from '@/lib/api/client';

export interface UndoReversal {
  domain: string;
  action: string;
  params: Record<string, unknown>;
}

export interface UndoApproval {
  actorId: string;
  actorLabel?: string;
  approvedAt: number | string;
  tool: string;
  arguments: Record<string, unknown>;
  argsHash?: string;
}

export interface UndoJournalEntry {
  id: string;
  actorId: string;
  tool: string;
  label: string | null;
  reversal: UndoReversal | null;
  undoable: boolean;
  uncertain: boolean;
  status: 'available' | 'undoing' | 'undone' | 'uncertain' | 'expired';
  createdAt: number;
  expiresAt: number;
  undoneAt: number | null;
  sessionId?: string;
  sessionLabel?: string;
  approval?: UndoApproval;
}

export interface UndoJournalGroup {
  dayKey: string;
  dayLabel: string;
  sessions: Array<{
    key: string;
    label: string;
    entries: UndoJournalEntry[];
  }>;
}

export interface UndoJournalPage {
  entries: UndoJournalEntry[];
  omitted: number;
}

export const UNDO_JOURNAL_KEY = ['cockpit-undo-journal'] as const;
export const UNDO_APPROVAL_ENDPOINT = '/api/cockpit/undo/:id/approval';
export const UNDO_APPROVALS_FLAGGED =
  process.env.NEXT_PUBLIC_ASTRA_UNDO_APPROVAL_DETAILS === 'true';

interface UndoApprovalClient {
  endpoint: string;
  load: (entryId: string) => Promise<UndoApproval | null>;
}

// The journal endpoint does not return approval records yet. This typed stub
// stays inert and renders no invented evidence; enabling the future endpoint
// can replace only this adapter.
export const undoApprovalClient: UndoApprovalClient = {
  endpoint: UNDO_APPROVAL_ENDPOINT,
  load: async () => null,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function parseUndoJournal(value: unknown): UndoJournalPage {
  if (!isRecord(value) || !Array.isArray(value.entries)) {
    throw new Error('The activity journal returned an incomplete response.');
  }

  let omitted = 0;
  const entries = value.entries.flatMap((raw) => {
    if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.tool !== 'string') {
      omitted += 1;
      return [];
    }
    const reversal = isRecord(raw.reversal)
      && typeof raw.reversal.domain === 'string'
      && typeof raw.reversal.action === 'string'
      && isRecord(raw.reversal.params)
      ? {
          domain: raw.reversal.domain,
          action: raw.reversal.action,
          params: raw.reversal.params,
        }
      : null;
    const approval = isRecord(raw.approval)
      && typeof raw.approval.actorId === 'string'
      && typeof raw.approval.tool === 'string'
      && isRecord(raw.approval.arguments)
      && (typeof raw.approval.approvedAt === 'number' || typeof raw.approval.approvedAt === 'string')
      ? {
          actorId: raw.approval.actorId,
          actorLabel: typeof raw.approval.actorLabel === 'string' ? raw.approval.actorLabel : undefined,
          approvedAt: raw.approval.approvedAt,
          tool: raw.approval.tool,
          arguments: raw.approval.arguments,
          argsHash: typeof raw.approval.argsHash === 'string' ? raw.approval.argsHash : undefined,
        }
      : undefined;
    const status = raw.status;
    const parsedStatus: UndoJournalEntry['status'] =
      status === 'available' || status === 'undoing' || status === 'undone'
        || status === 'uncertain' || status === 'expired'
        ? status
        : 'available';
    return [{
      id: raw.id,
      actorId: typeof raw.actorId === 'string' ? raw.actorId : '',
      tool: raw.tool,
      label: typeof raw.label === 'string' ? raw.label : null,
      reversal,
      undoable: raw.undoable === true,
      uncertain: raw.uncertain === true,
      status: parsedStatus,
      createdAt: Number(raw.createdAt) || 0,
      expiresAt: Number(raw.expiresAt) || 0,
      undoneAt: raw.undoneAt == null ? null : Number(raw.undoneAt),
      sessionId: typeof raw.sessionId === 'string' ? raw.sessionId : undefined,
      sessionLabel: typeof raw.sessionLabel === 'string' ? raw.sessionLabel : undefined,
      approval,
    }];
  });
  if (value.entries.length > 0 && entries.length === 0) {
    throw new Error('None of the activity entries could be read.');
  }
  return { entries, omitted };
}

export async function fetchUndoJournal(limit = 200): Promise<UndoJournalPage> {
  const response = await api.get('/api/cockpit/undo', {
    params: { limit },
    inlineError: true,
  });
  return parseUndoJournal(response.data);
}

export async function undoJournalEntry(id: string): Promise<void> {
  const response = await api.post(
    `/api/cockpit/undo/${encodeURIComponent(id)}`,
    {},
    {
      inlineError: true,
      validateStatus: (status) => (status >= 200 && status < 300) || status === 409,
    },
  );
  if (response.data?.ok !== true) {
    const error = new Error(response.data?.error || 'The reversal was not confirmed.') as Error & { code?: string };
    error.code = response.data?.reason;
    throw error;
  }
}

export function groupUndoJournal(entries: UndoJournalEntry[]): UndoJournalGroup[] {
  const groups = new Map<string, UndoJournalGroup>();
  for (const entry of entries) {
    const created = new Date(entry.createdAt * 1000);
    const dayKey = Number.isNaN(created.getTime()) ? 'unknown' : created.toISOString().slice(0, 10);
    const dayLabel = dayKey === 'unknown'
      ? 'Date unavailable'
      : created.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    const group = groups.get(dayKey) ?? { dayKey, dayLabel, sessions: [] };
    const sessionKey = entry.sessionId || 'unattached';
    const sessionLabel = entry.sessionLabel
      || (entry.sessionId ? `Session ${entry.sessionId.slice(0, 8)}` : 'Session not attached by the journal');
    let session = group.sessions.find((item) => item.key === sessionKey);
    if (!session) {
      session = { key: sessionKey, label: sessionLabel, entries: [] };
      group.sessions.push(session);
    }
    session.entries.push(entry);
    groups.set(dayKey, group);
  }
  return [...groups.values()];
}

export function undoFailureMessage(error: unknown): string {
  const body = (error as { details?: { apiCode?: string }; code?: string; message?: string })?.details;
  const code = body?.apiCode || (error as { code?: string })?.code;
  const message = (error as { message?: string })?.message;
  const mapped: Record<string, string> = {
    expired: 'This reversal window has expired.',
    no_reversal_registered: 'This action has no registered reversal and cannot be undone.',
    already_undone: 'This action has already been undone.',
    undo_uncertain: 'The outcome is not verified. Undo is disabled to avoid running it twice.',
    confirmation_required: 'The reversal now requires a fresh approval. Nothing was changed.',
    approval_required: 'The reversal now requires a fresh approval. Nothing was changed.',
    reversal_unverified: 'The server could not verify whether the reversal completed.',
  };
  return (code && mapped[code]) || message || 'Undo could not be confirmed. Try again.';
}

export function approvalDate(value: number | string): Date {
  if (typeof value === 'number' && value < 1_000_000_000_000) return new Date(value * 1000);
  return new Date(value);
}
