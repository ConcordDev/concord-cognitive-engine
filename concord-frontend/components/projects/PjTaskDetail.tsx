'use client';

/**
 * PjTaskDetail — the full issue editor: fields, sub-issues, dependencies,
 * custom fields, attachments, threaded comments and activity history.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Loader2, X, Trash2, Link2, Paperclip, MessageSquare, History, GitBranch, Upload, FileDown,
  Code2 as Github, MessageCircle, CheckCircle2, Clock,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { WorkThread } from '@/components/threads/WorkThread';
import { RelayHandoff } from '@/components/projects/relay/RelayHandoff';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui';

interface Member { id: string; name: string }
interface Sprint { id: string; name: string }
interface Milestone { id: string; name: string }
interface Label { id: string; name: string; color: string }
interface CustomField { id: string; name: string; type: string; options: string[] }
interface Task {
  id: string; ref: string; title: string; description: string | null; type: string;
  status: string; priority: string; assigneeId: string | null; sprintId: string | null;
  milestoneId: string | null; parentId: string | null; labels: string[];
  customFields: Record<string, string | number>; points: number;
  startDate: string | null; dueDate: string | null;
}
interface Detail {
  task: Task;
  parent: { ref: string; title: string } | null;
  subtasks: { id: string; ref: string; title: string; status: string }[];
  subtaskProgress: number | null;
  relations: { id: string; kind: string; task: { id: string; ref: string; title: string } | null }[];
  attachments: {
    id: string; name: string; url?: string; kind?: string;
    fileName?: string; mimeType?: string; bytes?: number;
    integrationKind?: string; ciStatus?: string | null;
  }[];
  comments: { id: string; body: string; author: string; parentCommentId: string | null; mentions: string[]; createdAt: string }[];
  activity: { id: string; action: string; detail: string | null; at: string }[];
}

interface Integration { id: string; kind: string; target: string; enabled: boolean }

const TYPES = ['story', 'bug', 'task', 'epic', 'chore'];
const STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'done'];
const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'];
const REL_KINDS = ['blocks', 'blocked_by', 'relates', 'duplicates'];
const CI_STATUSES = ['passed', 'failed', 'running'];

export function PjTaskDetail({
  taskId, projectId, members, sprints, milestones, labels, customFields, allTasks, onClose, onChange,
}: {
  taskId: string; projectId: string;
  members: Member[]; sprints: Sprint[]; milestones: Milestone[];
  labels: Label[]; customFields: CustomField[];
  allTasks: { id: string; ref: string; title: string }[];
  onClose: () => void; onChange: () => void;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [comment, setComment] = useState('');
  // S7 (F8/F9): title, description and custom-field text values are
  // LOCAL DRAFTS, committed on blur/Enter. They used to bind straight
  // to server state (custom fields saved per keystroke, then a refresh
  // snapped the input back to the server's string mid-typing — "PR4
  // field value" stored as "Rfeae"), and a sibling field's save
  // refresh replaced the whole detail object, wiping drafts and focus.
  const [titleDraft, setTitleDraft] = useState('');
  const [descDraft, setDescDraft] = useState('');
  const [fieldDrafts, setFieldDrafts] = useState<Record<string, string>>({});
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [att, setAtt] = useState({ name: '', url: '' });
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [rel, setRel] = useState({ toTaskId: '', kind: 'blocks' });
  const [subtaskTitle, setSubtaskTitle] = useState('');
  const [timeForm, setTimeForm] = useState({ hours: '', note: '' });
  const [timeMsg, setTimeMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [itgLink, setItgLink] = useState({ integrationId: '', url: '', label: '', ciStatus: 'passed' });
  const [confirmDelete, setConfirmDelete] = useState(false);

  const draftTaskRef = useRef<string | null>(null);
  const refresh = useCallback(async () => {
    const r = await lensRun('projects', 'task-detail', { id: taskId });
    const d = (r.data?.result as Detail | null) || null;
    setDetail(d);
    // Drafts sync from the server ONLY when a different task opens —
    // a same-task refresh (a sibling field just saved) must never
    // overwrite what the user is typing (F8/F9).
    if (d && draftTaskRef.current !== taskId) {
      draftTaskRef.current = taskId;
      setTitleDraft(d.task.title);
      setDescDraft(d.task.description || '');
      setFieldDrafts({});
    }
    setLoading(false);
  }, [taskId]);

  useEffect(() => { void refresh(); }, [refresh]);

  // Keyboard + focus: Escape closes the issue (a text field in focus is blurred first so its
  // draft commits), and focus goes back to whatever opened the issue.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) el.blur();
      e.preventDefault();
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus();
    };
  }, []);

  // Connected integrations for this project — used to attach an external
  // tracker item (GitHub PR/issue, CI run, Slack thread) to this issue.
  useEffect(() => {
    let stale = false;
    (async () => {
      const r = await lensRun('projects', 'integration-list', { projectId });
      const list = (r.data?.result?.integrations as Integration[] | undefined) || [];
      if (!stale) setIntegrations(list.filter((i) => i.enabled));
    })();
    return () => { stale = true; };
  }, [projectId]);

  const [patchError, setPatchError] = useState<string | null>(null);
  const [blockedPatch, setBlockedPatch] = useState<Record<string, unknown> | null>(null);
  const [patchWarning, setPatchWarning] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState('');
  const [labelError, setLabelError] = useState<string | null>(null);
  const addLabelInline = async () => {
    const name = newLabel.trim();
    if (!name) return;
    const made = await lensRun('projects', 'label-create', { projectId, name });
    if (made.data?.ok === false) { setLabelError(made.data?.error || 'Could not create that label.'); return; }
    const label = (made.data?.result as { label?: { name: string } } | undefined)?.label;
    setLabelError(null);
    setNewLabel('');
    onChange();
    if (label && !t?.labels.includes(label.name)) await patch({ labels: [...(t?.labels || []), label.name] });
  };
  const [handoff, setHandoff] = useState<{ from: string | null; to: string | null } | null>(null);
  const nameOf = (id: string | null | undefined) => (id ? members.find((m) => m.id === id)?.name || null : null);
  const patch = async (p: Record<string, unknown>) => {
    const before = detail?.task.assigneeId ?? null;
    const r = await lensRun('projects', 'task-update', { id: taskId, ...p });
    if (r.data?.ok === false) {
      // S8: a refused change (WIP limit, blocked-by) names itself; a
      // blocked move can be overridden here — the domain records the
      // override in this issue's Activity.
      const msg = r.data?.error || 'That change was refused.';
      setPatchError(msg);
      setBlockedPatch(/blocked by/.test(msg) ? p : null);
      await refresh();
      return;
    }
    setPatchError(null);
    setBlockedPatch(null);
    setPatchWarning((r.data?.result as { warning?: string } | undefined)?.warning || null);
    // The baton moves only now, on the server's ok, and only when the holder really changed.
    if ('assigneeId' in p) {
      const after = ((r.data?.result as { task?: { assigneeId: string | null } } | undefined)?.task?.assigneeId) ?? null;
      setHandoff(after !== before ? { from: nameOf(before), to: nameOf(after) } : null);
    }
    await refresh();
    onChange();
  };

  const setField = async (fieldId: string, value: string) => {
    await lensRun('projects', 'task-set-field', { taskId, fieldId, value });
    await refresh();
  };

  // F23: date inputs draft locally and commit on blur, like the text
  // fields (S7). Firing task-update on every change event meant each
  // per-segment partial value from a split-field date control drew an
  // invalid-date banner, and the refusal path refreshed the panel —
  // snapping the input back mid-entry. While editing there is now no
  // round-trip, no banner, no reset; a commit sends a complete date
  // or a deliberate clear, and an abandoned partial entry simply
  // reverts to the stored value, which never changed.
  const [dateDrafts, setDateDrafts] = useState<Record<string, string>>({});
  const commitDate = async (key: 'startDate' | 'dueDate', stored: string | null) => {
    const v = dateDrafts[key];
    if (v === undefined) return;
    setDateDrafts((prev) => { const next = { ...prev }; delete next[key]; return next; });
    if (v === (stored || '')) return;
    // An empty read-back is ambiguous: split-field controls report ''
    // for a half-typed date AND for a deliberate clear. Treating it as
    // a clear would erase the stored date on every abandoned entry —
    // so an empty commit simply reverts; clearing is the explicit
    // Clear button beside the input, never a side effect.
    if (v === '') return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return; // partial entry, abandoned
    await patch({ [key]: v });
  };

  const commitFieldDraft = async (fieldId: string) => {
    const v = fieldDrafts[fieldId];
    if (v === undefined) return;
    setFieldDrafts((prev) => { const next = { ...prev }; delete next[fieldId]; return next; });
    // F23: a date-typed field commits only a complete date — a
    // partial entry is abandoned, never stored raw, and an empty
    // read-back (ambiguous with a half-typed entry) reverts instead
    // of erasing; custom dates clear via their Clear button.
    const field = customFields.find((f) => f.id === fieldId);
    if (field?.type === 'date' && (v === '' || !/^\d{4}-\d{2}-\d{2}$/.test(v))) return;
    await setField(fieldId, v);
  };

  const logTime = async () => {
    setTimeMsg(null);
    const r = await lensRun('projects', 'task-log-time', { taskId, hours: Number(timeForm.hours), note: timeForm.note.trim() });
    const body = r.data as { ok?: boolean; error?: string; message?: string; result?: { entry?: { hours: number }; engagementName?: string } } | undefined;
    if (body?.ok) {
      setTimeMsg({ tone: 'ok', text: `Logged ${body.result?.entry?.hours} h to ${body.result?.engagementName}.` });
      setTimeForm({ hours: '', note: '' });
    } else setTimeMsg({ tone: 'bad', text: body?.message || body?.error || 'Could not log the time.' });
  };
  const startTimer = async () => {
    setTimeMsg(null);
    const r = await lensRun('projects', 'task-timer-start', { taskId });
    const body = r.data as { ok?: boolean; error?: string; message?: string } | undefined;
    setTimeMsg(body?.ok
      ? { tone: 'ok', text: 'Timer started. Stop it in the Timer room; the time lands on this issue.' }
      : { tone: 'bad', text: body?.message || body?.error || 'Could not start the timer.' });
  };
  const addSubtask = async () => {
    if (!subtaskTitle.trim()) return;
    const r = await lensRun('projects', 'task-create', { projectId, title: subtaskTitle.trim(), parentId: taskId });
    if (r.data?.ok === false) { setPatchError(r.data?.error || 'That was not saved.'); return; }
    setPatchError(null);
    setSubtaskTitle('');
    await refresh();
    onChange();
  };

  const addRelation = async () => {
    if (!rel.toTaskId) return;
    const r = await lensRun('projects', 'relation-add', { fromTaskId: taskId, toTaskId: rel.toTaskId, kind: rel.kind });
    if (r.data?.ok === false) { setPatchError(r.data?.error || 'That was not saved.'); return; }
    setPatchError(null);
    setRel({ toTaskId: '', kind: 'blocks' });
    await refresh();
  };

  const addAttachment = async () => {
    if (!att.url.trim()) return;
    const r = await lensRun('projects', 'attachment-add', { taskId, url: att.url.trim(), name: att.name.trim() });
    if (r.data?.ok === false) { setPatchError(r.data?.error || 'That was not saved.'); return; }
    setPatchError(null);
    setAtt({ name: '', url: '' });
    await refresh();
  };

  const selectedIntegration = integrations.find((i) => i.id === itgLink.integrationId);

  const linkIntegration = async () => {
    if (!itgLink.integrationId || !itgLink.url.trim()) return;
    const r = await lensRun('projects', 'integration-link', {
      taskId, integrationId: itgLink.integrationId, url: itgLink.url.trim(),
      label: itgLink.label.trim() || undefined,
      ciStatus: selectedIntegration?.kind === 'ci' ? itgLink.ciStatus : undefined,
    });
    if (r.data?.ok !== false) {
      setItgLink({ integrationId: '', url: '', label: '', ciStatus: 'passed' });
      await refresh();
    }
  };

  // Read the selected file as base64 and upload it as a binary attachment.
  const uploadFile = async (file: File) => {
    setUploadError(null);
    if (file.size > 5 * 1024 * 1024) { setUploadError('File exceeds the 5 MB limit.'); return; }
    setUploading(true);
    try {
      const data: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('read failed'));
        reader.readAsDataURL(file);
      });
      const r = await lensRun('projects', 'attachment-upload', {
        taskId, fileName: file.name,
        mimeType: file.type || 'application/octet-stream', data,
      });
      if (r.data?.ok === false) setUploadError(r.data?.error || 'Upload failed.');
      else await refresh();
    } catch {
      setUploadError('Could not read the file.');
    }
    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Fetch a binary attachment and trigger a browser download.
  const downloadAttachment = async (id: string, fileName: string) => {
    const r = await lensRun<{ data: string; mimeType: string; fileName: string }>(
      'projects', 'attachment-download', { id });
    const res = r.data?.result;
    if (!r.data?.ok || !res) return;
    const link = document.createElement('a');
    link.href = `data:${res.mimeType};base64,${res.data}`;
    link.download = res.fileName || fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const addComment = async () => {
    if (!comment.trim()) return;
    const r = await lensRun('projects', 'task-comment-add', { taskId, body: comment.trim(), parentCommentId: replyTo || undefined });
    if (r.data?.ok === false) { setPatchError(r.data?.error || 'That was not saved.'); return; }
    setPatchError(null);
    setComment('');
    setReplyTo(null);
    await refresh();
  };

  if (loading || !detail) {
    return (
      <div className="fixed inset-0 z-50 flex items-stretch justify-end bg-black/40">
        <div className="w-full sm:w-[560px] max-w-full bg-lattice-void border-l border-lattice-border overflow-y-auto p-4 space-y-3" aria-busy="true">
          <Skeleton width="70%" height={20} />
          <Skeleton lines={2} />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} variant="block" height={40} />)}
          </div>
          <Skeleton variant="block" height={80} />
        </div>
      </div>
    );
  }

  const t = detail.task;

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-end bg-black/40"
      role="dialog" aria-modal="true" aria-label={`Issue ${t.ref}`}>
      <div className="w-full sm:w-[560px] max-w-full bg-lattice-void border-l border-lattice-border overflow-y-auto">
        {/* Header */}
        <div className="flex items-center gap-2 px-4 py-3 border-b border-lattice-border">
          <span className="text-[10px] font-mono text-indigo-400">{t.ref}</span>
          <select value={t.type} onChange={(e) => patch({ type: e.target.value })}
            className="bg-lattice-surface border border-lattice-border rounded px-1.5 py-0.5 text-[10px] text-gray-200">
            {TYPES.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <span className="flex-1" />
          <button aria-label="Close" type="button" onClick={onClose} className="text-gray-400 hover:text-gray-200">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <WorkThread on={`projects.task:${t.id}`} within="projects" inline="strip" stamp={`${t.title}${t.status}${t.dueDate || ''}`} onChange={() => { void refresh(); onChange(); }} />
          <input value={titleDraft} onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={(e) => { if (e.target.value !== t.title) void patch({ title: e.target.value }); }}
            className="w-full bg-lattice-surface border border-lattice-border rounded-lg px-3 py-2 text-sm font-semibold text-white" />
          <textarea value={descDraft} placeholder="Description"
            onChange={(e) => setDescDraft(e.target.value)}
            onBlur={(e) => { if (e.target.value !== (t.description || '')) void patch({ description: e.target.value }); }}
            rows={3} className="w-full bg-lattice-surface border border-lattice-border rounded-lg px-3 py-2 text-xs text-white resize-y" />

          {patchError && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-rose-300 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">
              <span>{patchError}</span>
              {blockedPatch && (
                <button type="button"
                  onClick={() => void patch({ ...blockedPatch, overrideBlocked: true })}
                  className="px-2 py-0.5 bg-rose-900 hover:bg-rose-800 text-rose-100 rounded">
                  Move anyway — recorded in Activity
                </button>
              )}
            </div>
          )}

          {handoff && <RelayHandoff from={handoff.from} to={handoff.to} />}
          {patchWarning && (
            <div role="status" className="flex items-center justify-between gap-2 text-[11px] text-amber-200 bg-amber-950/40 border border-amber-900/50 rounded-lg px-3 py-2">
              <span>{patchWarning}</span>
              <button type="button" onClick={() => setPatchWarning(null)} className="text-amber-300 hover:text-amber-100" aria-label="Dismiss warning">✕</button>
            </div>
          )}

          {/* Field grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Field label="Status">
              <select value={t.status} onChange={(e) => patch({ status: e.target.value })} className={selCls}>
                {STATUSES.map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}
              </select>
            </Field>
            <Field label="Priority">
              <select value={t.priority} onChange={(e) => patch({ priority: e.target.value })} className={selCls}>
                {PRIORITIES.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </Field>
            <Field label="Assignee">
              <select value={t.assigneeId || ''} onChange={(e) => patch({ assigneeId: e.target.value })} className={selCls}>
                <option value="">Unassigned</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </Field>
            <Field label="Points">
              <input type="number" value={t.points || ''} onChange={(e) => patch({ points: Number(e.target.value) || 0 })}
                className={cn(selCls, 'tabular-nums')} />
            </Field>
            <Field label="Sprint">
              <select value={t.sprintId || ''} onChange={(e) => patch({ sprintId: e.target.value })} className={selCls}>
                <option value="">No sprint</option>
                {sprints.map((sp) => <option key={sp.id} value={sp.id}>{sp.name}</option>)}
              </select>
            </Field>
            <Field label="Milestone">
              <select value={t.milestoneId || ''} onChange={(e) => patch({ milestoneId: e.target.value })} className={selCls}>
                <option value="">None</option>
                {milestones.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </Field>
            <Field label="Start">
              <span className="flex items-center gap-1">
                <input type="date" value={dateDrafts.startDate ?? (t.startDate || '')}
                  onChange={(e) => setDateDrafts((prev) => ({ ...prev, startDate: e.target.value }))}
                  onBlur={() => void commitDate('startDate', t.startDate)} className={cn(selCls, 'tabular-nums', 'flex-1')} />
                {t.startDate && (
                  <button type="button" aria-label="Clear start date" title="Clear start date"
                    onClick={() => { setDateDrafts((prev) => { const next = { ...prev }; delete next.startDate; return next; }); void patch({ startDate: '' }); }}
                    className="text-lattice-muted hover:text-gray-200 text-xs px-1">×</button>
                )}
              </span>
            </Field>
            <Field label="Due">
              <span className="flex items-center gap-1">
                <input type="date" value={dateDrafts.dueDate ?? (t.dueDate || '')}
                  onChange={(e) => setDateDrafts((prev) => ({ ...prev, dueDate: e.target.value }))}
                  onBlur={() => void commitDate('dueDate', t.dueDate)} className={cn(selCls, 'tabular-nums', 'flex-1')} />
                {t.dueDate && (
                  <button type="button" aria-label="Clear due date" title="Clear due date"
                    onClick={() => { setDateDrafts((prev) => { const next = { ...prev }; delete next.dueDate; return next; }); void patch({ dueDate: '' }); }}
                    className="text-lattice-muted hover:text-gray-200 text-xs px-1">×</button>
                )}
              </span>
            </Field>
          </div>

          {/* Parent */}
          <Field label="Parent issue">
            <select value={t.parentId || ''} onChange={(e) => patch({ parentId: e.target.value })} className={selCls}>
              <option value="">No parent</option>
              {allTasks.filter((x) => x.id !== t.id).map((x) => <option key={x.id} value={x.id}>{x.ref} {x.title}</option>)}
            </select>
          </Field>

          {/* Labels */}
          {(
            <div>
              <p className="text-[10px] text-gray-400 uppercase mb-1">Labels</p>
              <div className="flex flex-wrap gap-1">
                {labels.map((l) => {
                  const on = t.labels.includes(l.name);
                  return (
                    <button key={l.id} type="button"
                      onClick={() => patch({ labels: on ? t.labels.filter((x) => x !== l.name) : [...t.labels, l.name] })}
                      className={cn('text-[10px] px-2 py-0.5 rounded border',
                        on ? 'border-transparent text-white' : 'border-lattice-border text-gray-400',
                        on ? `bg-${l.color}-600` : '')}
                      style={on ? { background: cssColor(l.color) } : {}}>
                      {l.name}
                    </button>
                  );
                })}
              </div>
              <div className="mt-1.5 flex items-center gap-1">
                <input aria-label="New label name" placeholder="New label" value={newLabel} maxLength={30}
                  onChange={(e) => setNewLabel(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addLabelInline(); } }}
                  className="w-32 rounded border border-lattice-border bg-lattice-void px-2 py-0.5 text-[11px] text-white" />
                <button type="button" onClick={() => void addLabelInline()} disabled={!newLabel.trim()}
                  className="text-[10px] px-2 py-0.5 bg-lattice-elevated hover:bg-lattice-border text-gray-200 rounded disabled:opacity-40">Add label</button>
                {labelError && <span className="text-[10px] text-rose-300">{labelError}</span>}
              </div>
            </div>
          )}

          {/* Custom fields */}
          {customFields.length > 0 && (
            <div className="grid grid-cols-2 gap-2">
              {customFields.map((f) => (
                <Field key={f.id} label={f.name}>
                  {f.type === 'select' ? (
                    <select value={String(t.customFields[f.id] ?? '')} onChange={(e) => setField(f.id, e.target.value)} className={selCls}>
                      <option value="">—</option>
                      {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : f.type === 'date' ? (
                    <span className="flex items-center gap-1">
                      <input type="date"
                        value={fieldDrafts[f.id] ?? String(t.customFields[f.id] ?? '')}
                        onChange={(e) => setFieldDrafts((prev) => ({ ...prev, [f.id]: e.target.value }))}
                        onBlur={() => void commitFieldDraft(f.id)}
                        className={cn(selCls, 'flex-1')} />
                      {!!t.customFields[f.id] && (
                        <button type="button" aria-label={`Clear ${f.name}`} title={`Clear ${f.name}`}
                          onClick={() => void setField(f.id, '')}
                          className="text-lattice-muted hover:text-gray-200 text-xs px-1">×</button>
                      )}
                    </span>
                  ) : (
                    <input type={f.type === 'number' ? 'number' : 'text'}
                      value={fieldDrafts[f.id] ?? String(t.customFields[f.id] ?? '')}
                      onChange={(e) => setFieldDrafts((prev) => ({ ...prev, [f.id]: e.target.value }))}
                      onBlur={() => void commitFieldDraft(f.id)}
                      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                      className={selCls} />
                  )}
                </Field>
              ))}
            </div>
          )}

          {/* Subtasks */}
          <Section icon={GitBranch} title={`Sub-issues${detail.subtaskProgress != null ? ` · ${detail.subtaskProgress}%` : ''}`} numeric>
            <ul className="space-y-1 mb-1.5">
              {detail.subtasks.map((st) => (
                <li key={st.id} className="flex items-center gap-2 text-[11px] text-gray-300">
                  <span className="font-mono text-gray-400">{st.ref}</span>
                  <span className="flex-1 truncate">{st.title}</span>
                  <span className="text-gray-400">{st.status.replace(/_/g, ' ')}</span>
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-2">
              <input placeholder="New sub-issue" value={subtaskTitle} onChange={(e) => setSubtaskTitle(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addSubtask(); } }}
                className="flex-1 bg-lattice-surface border border-lattice-border rounded px-2 py-1 text-[11px] text-white" />
              <button type="button" onClick={addSubtask} className="text-[11px] px-2 py-1 bg-lattice-elevated hover:bg-lattice-border rounded text-gray-200">Add</button>
            </div>
          </Section>

          {/* Relations */}
          <Section icon={Clock} title="Time">
            <div className="flex flex-wrap items-center gap-2">
              <input aria-label="Hours" type="number" min="0.01" max="24" step="0.25" placeholder="Hours" value={timeForm.hours}
                onChange={(e) => setTimeForm({ ...timeForm, hours: e.target.value })}
                className="w-20 bg-lattice-surface border border-lattice-border rounded px-2 py-1 text-[11px] text-white" />
              <input aria-label="Time note" placeholder="What was done (optional)" value={timeForm.note}
                onChange={(e) => setTimeForm({ ...timeForm, note: e.target.value })}
                className="flex-1 min-w-[120px] bg-lattice-surface border border-lattice-border rounded px-2 py-1 text-[11px] text-white" />
              <button type="button" onClick={logTime} className="text-[11px] px-2 py-1 bg-lattice-elevated hover:bg-lattice-border rounded text-gray-200">Log time</button>
              <button type="button" onClick={startTimer} className="text-[11px] px-2 py-1 bg-lattice-elevated hover:bg-lattice-border rounded text-gray-200">Start timer</button>
            </div>
            {timeMsg && <p role="status" className={timeMsg.tone === 'ok' ? 'mt-1 text-[11px] text-emerald-300' : 'mt-1 text-[11px] text-amber-300'}>{timeMsg.text}</p>}
          </Section>
          <Section icon={Link2} title="Dependencies">
            <ul className="space-y-1 mb-1.5">
              {detail.relations.map((r) => (
                <li key={r.id} className="flex items-center gap-2 text-[11px]">
                  <span className="text-indigo-400 w-20">{r.kind.replace(/_/g, ' ')}</span>
                  <span className="flex-1 truncate text-gray-300">{r.task ? `${r.task.ref} ${r.task.title}` : '—'}</span>
                  <button aria-label="Delete" type="button" onClick={() => lensRun('projects', 'relation-delete', { id: r.id }).then(refresh)}
                    className="text-lattice-muted hover:text-rose-400"><Trash2 className="w-3 h-3" /></button>
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-2">
              <select value={rel.kind} onChange={(e) => setRel({ ...rel, kind: e.target.value })}
                className="bg-lattice-surface border border-lattice-border rounded px-1.5 py-1 text-[11px] text-white">
                {REL_KINDS.map((k) => <option key={k} value={k}>{k.replace(/_/g, ' ')}</option>)}
              </select>
              <select value={rel.toTaskId} onChange={(e) => setRel({ ...rel, toTaskId: e.target.value })}
                className="flex-1 bg-lattice-surface border border-lattice-border rounded px-1.5 py-1 text-[11px] text-white">
                <option value="">Pick issue…</option>
                {allTasks.filter((x) => x.id !== t.id).map((x) => <option key={x.id} value={x.id}>{x.ref} {x.title}</option>)}
              </select>
              <button type="button" onClick={addRelation} className="text-[11px] px-2 py-1 bg-lattice-elevated hover:bg-lattice-border rounded text-gray-200">Link</button>
            </div>
          </Section>

          {/* Attachments */}
          <Section icon={Paperclip} title="Attachments">
            <ul className="space-y-1 mb-1.5">
              {detail.attachments.map((a) => {
                const IntegrationIcon = a.integrationKind === 'github' ? Github
                  : a.integrationKind === 'slack' ? MessageCircle : CheckCircle2;
                return (
                  <li key={a.id} className="flex items-center gap-2 text-[11px]">
                    {a.kind === 'binary' ? (
                      <>
                        <FileDown className="w-3 h-3 text-emerald-400 shrink-0" />
                        <button type="button" onClick={() => downloadAttachment(a.id, a.fileName || a.name)}
                          className="flex-1 truncate text-emerald-400 hover:underline text-left">{a.name}</button>
                        <span className="text-[9px] text-gray-400 tabular-nums">{fmtBytes(a.bytes || 0)}</span>
                      </>
                    ) : a.kind === 'integration' ? (
                      <>
                        <IntegrationIcon className="w-3 h-3 text-teal-400 shrink-0" />
                        <a href={a.url} target="_blank" rel="noopener noreferrer" className="flex-1 truncate text-teal-300 hover:underline">{a.name}</a>
                        {a.ciStatus && (
                          <span className={cn('text-[9px] px-1.5 py-0.5 rounded',
                            a.ciStatus === 'passed' ? 'bg-emerald-900/50 text-emerald-300'
                              : a.ciStatus === 'failed' ? 'bg-rose-900/50 text-rose-300' : 'bg-amber-900/50 text-amber-300')}>
                            {a.ciStatus}
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <Link2 className="w-3 h-3 text-indigo-400 shrink-0" />
                        <a href={a.url} target="_blank" rel="noopener noreferrer" className="flex-1 truncate text-indigo-400 hover:underline">{a.name}</a>
                      </>
                    )}
                    <button aria-label="Delete" type="button" onClick={() => lensRun('projects', 'attachment-delete', { id: a.id }).then(refresh)}
                      className="text-lattice-muted hover:text-rose-400"><Trash2 className="w-3 h-3" /></button>
                  </li>
                );
              })}
              {detail.attachments.length === 0 && (
                <li className="text-[10px] text-gray-400 italic">No attachments yet.</li>
              )}
            </ul>
            {integrations.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 mb-1.5">
                <select value={itgLink.integrationId} onChange={(e) => setItgLink({ ...itgLink, integrationId: e.target.value })}
                  className="bg-lattice-surface border border-lattice-border rounded px-1.5 py-1 text-[11px] text-white">
                  <option value="">Link integration…</option>
                  {integrations.map((i) => <option key={i.id} value={i.id}>{i.kind}: {i.target}</option>)}
                </select>
                <input placeholder="https://… PR / run / thread" value={itgLink.url}
                  onChange={(e) => setItgLink({ ...itgLink, url: e.target.value })}
                  className="flex-1 min-w-[10rem] bg-lattice-surface border border-lattice-border rounded px-2 py-1 text-[11px] text-white" />
                <input placeholder="Label (optional)" value={itgLink.label}
                  onChange={(e) => setItgLink({ ...itgLink, label: e.target.value })}
                  className="w-28 bg-lattice-surface border border-lattice-border rounded px-2 py-1 text-[11px] text-white" />
                {selectedIntegration?.kind === 'ci' && (
                  <select value={itgLink.ciStatus} onChange={(e) => setItgLink({ ...itgLink, ciStatus: e.target.value })}
                    className="bg-lattice-surface border border-lattice-border rounded px-1.5 py-1 text-[11px] text-white">
                    {CI_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                )}
                <button type="button" onClick={linkIntegration}
                  disabled={!itgLink.integrationId || !itgLink.url.trim()}
                  className="flex items-center gap-1 text-[11px] px-2 py-1 bg-teal-700 hover:bg-teal-600 disabled:opacity-40 rounded text-white">
                  <Link2 className="w-3 h-3" /> Attach
                </button>
              </div>
            )}
            <div className="flex items-center gap-2 mb-1.5">
              <input placeholder="Name" value={att.name} onChange={(e) => setAtt({ ...att, name: e.target.value })}
                className="w-28 bg-lattice-surface border border-lattice-border rounded px-2 py-1 text-[11px] text-white" />
              <input placeholder="https://… link" value={att.url} onChange={(e) => setAtt({ ...att, url: e.target.value })}
                className="flex-1 bg-lattice-surface border border-lattice-border rounded px-2 py-1 text-[11px] text-white" />
              <button type="button" onClick={addAttachment} className="text-[11px] px-2 py-1 bg-lattice-elevated hover:bg-lattice-border rounded text-gray-200">Add link</button>
            </div>
            <div className="flex items-center gap-2">
              <input ref={fileInputRef} type="file" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadFile(f); }} />
              <button type="button" onClick={() => fileInputRef.current?.click()} disabled={uploading}
                className="flex items-center gap-1 text-[11px] px-2 py-1 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 rounded text-white">
                {uploading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3" />}
                {uploading ? 'Uploading…' : 'Upload file'}
              </button>
              <span className="text-[9px] text-gray-400">Binary files up to 5 MB</span>
            </div>
            {uploadError && <p className="text-[10px] text-rose-400 mt-1">{uploadError}</p>}
          </Section>

          {/* Comments */}
          <Section icon={MessageSquare} title="Comments">
            <ul className="space-y-1.5 mb-1.5">
              {detail.comments.map((c) => (
                <li key={c.id} className={cn('text-[11px] bg-lattice-surface rounded px-2 py-1.5', c.parentCommentId && 'ml-4')}>
                  <p className="text-gray-200">{c.body}</p>
                  <p className="text-[9px] text-gray-400">
                    {c.author}
                    <button type="button" onClick={() => setReplyTo(c.id)} className="ml-2 hover:text-indigo-300">reply</button>
                  </p>
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-2">
              <input placeholder={replyTo ? 'Reply…' : 'Comment…'} value={comment}
                onChange={(e) => setComment(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void addComment(); }}
                className="flex-1 bg-lattice-surface border border-lattice-border rounded px-2 py-1 text-[11px] text-white" />
              {replyTo && <button type="button" onClick={() => setReplyTo(null)} className="text-[10px] text-gray-400">cancel</button>}
              <button type="button" onClick={addComment} className="text-[11px] px-2 py-1 bg-indigo-600 hover:bg-indigo-500 rounded text-white">Post</button>
            </div>
          </Section>

          {/* Activity */}
          <Section icon={History} title="Activity">
            <ul className="space-y-0.5">
              {detail.activity.map((a) => (
                <li key={a.id} className="text-[10px] text-gray-400">
                  <span className="text-gray-400">{a.action}</span>{a.detail ? ` — ${a.detail}` : ''}
                </li>
              ))}
            </ul>
          </Section>

          {confirmDelete ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-900/50 bg-rose-950/40 px-2.5 py-2">
              <span className="text-[11px] text-rose-200">
                Delete {detail.task.ref} “{detail.task.title}” for good? Its comments, attachments and activity go with it.
              </span>
              <button type="button" onClick={() => lensRun('projects', 'task-delete', { id: taskId }).then(() => { onChange(); onClose(); })}
                className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-rose-600 hover:bg-rose-500 text-white rounded-lg">
                <Trash2 className="w-3.5 h-3.5" /> Delete issue
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)}
                className="px-2 py-1 text-[11px] text-zinc-300">Cancel</button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)}
              className="flex items-center gap-1 px-2.5 py-1.5 text-xs bg-lattice-elevated hover:bg-rose-900 text-gray-200 rounded-lg">
              <Trash2 className="w-3.5 h-3.5" /> Delete issue
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const selCls = 'w-full bg-lattice-surface border border-lattice-border rounded px-1.5 py-1 text-[11px] text-white';

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function cssColor(c: string): string {
  const map: Record<string, string> = {
    red: '#dc2626', rose: '#e11d48', orange: '#ea580c', amber: '#d97706', yellow: '#ca8a04',
    lime: '#65a30d', green: '#16a34a', emerald: '#059669', teal: '#0d9488', cyan: '#0891b2',
    sky: '#0284c7', blue: '#2563eb', indigo: '#4f46e5', violet: '#7c3aed', purple: '#9333ea',
    fuchsia: '#c026d3', pink: '#db2777', zinc: '#a1a1aa',
  };
  return map[c] || '#a1a1aa';
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[9px] text-gray-400 uppercase mb-0.5">{label}</span>
      {children}
    </label>
  );
}

function Section({ icon: Icon, title, children, numeric }: { icon: typeof Link2; title: string; children: React.ReactNode; numeric?: boolean }) {
  return (
    <div className="border-t border-lattice-border pt-2.5">
      <p className={cn('flex items-center gap-1 text-[11px] font-semibold text-gray-400 mb-1.5', numeric && 'tabular-nums')}>
        <Icon className="w-3 h-3" /> {title}
      </p>
      {children}
    </div>
  );
}
