'use client';

/**
 * PjSettingsPanel — project identity (name, description, dates), labels,
 * custom fields, automation rules and task templates for a project.
 */

import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, Tag, ListPlus, Zap, FileStack, Pencil, Check, X } from 'lucide-react';
import { saveServerFile, type ServerFile } from '@/components/projects/download';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { SkeletonTableRows, ErrorState } from '@/components/ui';

interface Label { id: string; name: string; color: string }
interface CustomField { id: string; name: string; type: string; options: string[] }
interface Rule {
  id: string; name: string; trigger: string; action: string; actionValue: string;
  condition: { field: string; equals: string } | null; enabled: boolean;
}
interface Template { id: string; name: string; taskDefaults: { title: string; points: number }; subtasks: string[] }
interface ProjectIdentity {
  id: string; name: string; key: string;
  description?: string | null; startDate?: string | null; targetDate?: string | null;
  duplicatedFrom?: { projectId: string; name: string; key: string; at: string } | null;
}

const COLORS = ['red', 'orange', 'amber', 'lime', 'emerald', 'teal', 'sky', 'indigo', 'violet', 'pink', 'zinc'];
const TRIGGERS = ['status_changed', 'task_created', 'assigned', 'priority_changed'];
const ACTIONS = ['set_status', 'set_priority', 'set_assignee', 'add_label', 'set_sprint'];

export function PjSettingsPanel({ projectId, project, onProjectSaved, onChange }: {
  projectId: string;
  project?: ProjectIdentity | null;
  onProjectSaved?: () => Promise<void> | void;
  onChange: () => void;
}) {
  const [labels, setLabels] = useState<Label[]>([]);
  const [fields, setFields] = useState<CustomField[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lForm, setLForm] = useState({ name: '', color: 'indigo' });
  const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
  const [lEditForm, setLEditForm] = useState({ name: '', color: 'indigo' });
  const [fForm, setFForm] = useState({ name: '', type: 'text', options: '' });
  const [rForm, setRForm] = useState({ name: '', trigger: 'status_changed', action: 'set_priority', actionValue: '' });
  const [tForm, setTForm] = useState({ name: '', title: '', points: '', subtasks: '' });
  const [idForm, setIdForm] = useState({ name: '', description: '', startDate: '', targetDate: '' });
  const [idError, setIdError] = useState<string | null>(null);
  const [idSaved, setIdSaved] = useState(false);

  useEffect(() => {
    if (project) {
      setIdForm({
        name: project.name || '',
        description: project.description || '',
        startDate: project.startDate || '',
        targetDate: project.targetDate || '',
      });
      setIdSaved(false);
    }
  }, [project?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveIdentity = async () => {
    if (!project || !idForm.name.trim()) { setIdError('A project needs a name.'); return; }
    const r = await lensRun('projects', 'project-update', {
      id: project.id,
      name: idForm.name.trim(),
      description: idForm.description.trim(),
      startDate: idForm.startDate || null,
      targetDate: idForm.targetDate || null,
    });
    if (r.data?.ok === false) { setIdError(r.data?.error || 'Could not save project details.'); setIdSaved(false); return; }
    setIdError(null);
    setIdSaved(true);
    if (onProjectSaved) await onProjectSaved();
  };

  const refresh = useCallback(async () => {
    setLoading(true);
    const [l, f, r, t] = await Promise.all([
      lensRun('projects', 'label-list', { projectId }),
      lensRun('projects', 'custom-field-list', { projectId }),
      lensRun('projects', 'rule-list', { projectId }),
      lensRun('projects', 'template-list', { projectId }),
    ]);
    if (l.data?.ok === false || f.data?.ok === false || r.data?.ok === false || t.data?.ok === false) {
      setLoadError(l.data?.error || f.data?.error || r.data?.error || t.data?.error || 'Could not load project settings.');
      setLoading(false);
      return;
    }
    setLoadError(null);
    setLabels(l.data?.result?.labels || []);
    setFields(f.data?.result?.fields || []);
    setRules(r.data?.result?.rules || []);
    setTemplates(t.data?.result?.templates || []);
    setLoading(false);
    onChange();
  }, [projectId, onChange]);

  useEffect(() => { void refresh(); }, [refresh]);

  const addLabel = async () => {
    if (!lForm.name.trim()) return;
    await lensRun('projects', 'label-create', { projectId, name: lForm.name.trim(), color: lForm.color });
    setLForm({ name: '', color: 'indigo' });
    await refresh();
  };
  const startEditLabel = (l: Label) => {
    setEditingLabelId(l.id);
    setLEditForm({ name: l.name, color: l.color });
  };
  const cancelEditLabel = () => setEditingLabelId(null);
  const saveEditLabel = async () => {
    if (!editingLabelId || !lEditForm.name.trim()) return;
    await lensRun('projects', 'label-update', { id: editingLabelId, name: lEditForm.name.trim(), color: lEditForm.color });
    setEditingLabelId(null);
    await refresh();
  };
  const addField = async () => {
    if (!fForm.name.trim()) return;
    await lensRun('projects', 'custom-field-create', {
      projectId, name: fForm.name.trim(), type: fForm.type,
      options: fForm.options.split(',').map((x) => x.trim()).filter(Boolean),
    });
    setFForm({ name: '', type: 'text', options: '' });
    await refresh();
  };
  const addRule = async () => {
    if (!rForm.name.trim()) return;
    await lensRun('projects', 'rule-create', {
      projectId, name: rForm.name.trim(), trigger: rForm.trigger,
      action: rForm.action, actionValue: rForm.actionValue.trim(),
    });
    setRForm({ name: '', trigger: 'status_changed', action: 'set_priority', actionValue: '' });
    await refresh();
  };
  const addTemplate = async () => {
    if (!tForm.name.trim()) return;
    await lensRun('projects', 'template-create', {
      projectId, name: tForm.name.trim(),
      taskDefaults: { title: tForm.title.trim() || tForm.name.trim(), points: Number(tForm.points) || 0 },
      subtasks: tForm.subtasks.split(',').map((x) => x.trim()).filter(Boolean),
    });
    setTForm({ name: '', title: '', points: '', subtasks: '' });
    await refresh();
  };

  if (loading) {
    return (
      <div className="space-y-5" aria-busy="true">
        <div className="rounded-lg border border-lattice-border bg-lattice-surface/70 overflow-hidden"><SkeletonTableRows rows={2} columns={2} /></div>
        <div className="rounded-lg border border-lattice-border bg-lattice-surface/70 overflow-hidden"><SkeletonTableRows rows={2} columns={3} /></div>
        <div className="rounded-lg border border-lattice-border bg-lattice-surface/70 overflow-hidden"><SkeletonTableRows rows={2} columns={3} /></div>
        <div className="rounded-lg border border-lattice-border bg-lattice-surface/70 overflow-hidden"><SkeletonTableRows rows={2} columns={2} /></div>
      </div>
    );
  }

  if (loadError) {
    return <div className="p-4"><ErrorState message={loadError} onRetry={refresh} /></div>;
  }

  return (
    <div className="space-y-5">
      <DataSection projectId={projectId} onChange={onChange} />
      {/* Project identity */}
      {project && (
        <section>
          <h3 className="flex items-center gap-1 text-xs font-semibold text-gray-300 mb-2">
            <Pencil className="w-3.5 h-3.5 text-indigo-400" /> Project
          </h3>
          <div className="space-y-2 max-w-xl">
            <label className="block">
              <span className="text-[11px] text-gray-400">Name</span>
              <input aria-label="Project name" value={idForm.name}
                onChange={(e) => { setIdForm({ ...idForm, name: e.target.value }); setIdSaved(false); }}
                className="mt-0.5 w-full px-2 py-1.5 text-xs bg-lattice-elevated border border-lattice-border rounded-lg text-gray-100" />
            </label>
            <label className="block">
              <span className="text-[11px] text-gray-400">Description</span>
              <textarea aria-label="Project description" value={idForm.description} rows={3}
                onChange={(e) => { setIdForm({ ...idForm, description: e.target.value }); setIdSaved(false); }}
                className="mt-0.5 w-full px-2 py-1.5 text-xs bg-lattice-elevated border border-lattice-border rounded-lg text-gray-100" />
            </label>
            <div className="flex gap-2">
              <label className="block flex-1">
                <span className="text-[11px] text-gray-400">Start date</span>
                <input aria-label="Project start date" type="date" value={idForm.startDate}
                  onChange={(e) => { setIdForm({ ...idForm, startDate: e.target.value }); setIdSaved(false); }}
                  className="mt-0.5 w-full px-2 py-1.5 text-xs bg-lattice-elevated border border-lattice-border rounded-lg text-gray-100" />
              </label>
              <label className="block flex-1">
                <span className="text-[11px] text-gray-400">Target date</span>
                <input aria-label="Project target date" type="date" value={idForm.targetDate}
                  onChange={(e) => { setIdForm({ ...idForm, targetDate: e.target.value }); setIdSaved(false); }}
                  className="mt-0.5 w-full px-2 py-1.5 text-xs bg-lattice-elevated border border-lattice-border rounded-lg text-gray-100" />
              </label>
            </div>
            {project.duplicatedFrom && (
              <p className="text-[11px] text-gray-400">
                Duplicated from <span className="font-mono">{project.duplicatedFrom.key}</span> — {project.duplicatedFrom.name}
                {' '}on {project.duplicatedFrom.at.slice(0, 10)}.
              </p>
            )}
            {idError && <p className="text-[11px] text-rose-300">{idError}</p>}
            {idSaved && <p className="text-[11px] text-emerald-300">Saved — the new name and dates apply across the switcher and Portfolio.</p>}
            <button type="button" onClick={() => void saveIdentity()}
              className="px-3 py-1.5 text-[11px] font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg">Save project details</button>
          </div>
        </section>
      )}
      {/* Labels */}
      <section>
        <h3 className="flex items-center gap-1 text-xs font-semibold text-gray-300 mb-2">
          <Tag className="w-3.5 h-3.5 text-indigo-400" /> Labels
        </h3>
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <input placeholder="Label name" value={lForm.name} onChange={(e) => setLForm({ ...lForm, name: e.target.value })} className={inp} />
          <div className="flex gap-1">
            {COLORS.map((c) => (
              <button key={c} type="button" onClick={() => setLForm({ ...lForm, color: c })}
                className={cn('w-5 h-5 rounded-full', lForm.color === c ? 'ring-2 ring-white ring-offset-1 ring-offset-lattice-surface' : '')}
                style={{ background: cssColor(c) }} />
            ))}
          </div>
          <button type="button" onClick={addLabel} className={btn}><Plus className="w-3.5 h-3.5" /> Label</button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {labels.map((l) => (
            editingLabelId === l.id ? (
              <span key={l.id} className="flex items-center gap-1.5 bg-lattice-surface/70 border border-lattice-border rounded-lg pl-2 pr-1 py-0.5">
                <input value={lEditForm.name} onChange={(e) => setLEditForm({ ...lEditForm, name: e.target.value })}
                  className="w-24 bg-lattice-void border border-lattice-border rounded px-1.5 py-0.5 text-[10px] text-white" />
                <div className="flex gap-0.5">
                  {COLORS.map((c) => (
                    <button key={c} type="button" onClick={() => setLEditForm({ ...lEditForm, color: c })}
                      aria-label={`Set label color ${c}`}
                      className={cn('w-4 h-4 rounded-full', lEditForm.color === c ? 'ring-2 ring-white ring-offset-1 ring-offset-lattice-surface' : '')}
                      style={{ background: cssColor(c) }} />
                  ))}
                </div>
                <button aria-label="Save label" type="button" onClick={saveEditLabel} className="text-emerald-400 hover:text-emerald-300">
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button aria-label="Cancel edit" type="button" onClick={cancelEditLabel} className="text-lattice-muted hover:text-gray-300">
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            ) : (
              <span key={l.id} className="flex items-center gap-1 text-[10px] text-white rounded-lg pl-2 pr-1 py-0.5"
                style={{ background: cssColor(l.color) }}>
                {l.name}
                <button aria-label={`Edit label ${l.name}`} type="button" onClick={() => startEditLabel(l)}
                  className="opacity-70 hover:opacity-100"><Pencil className="w-2.5 h-2.5" /></button>
                <button aria-label={`Delete label ${l.name}`} type="button" onClick={() => lensRun('projects', 'label-delete', { id: l.id }).then(refresh)}
                  className="opacity-70 hover:opacity-100">×</button>
              </span>
            )
          ))}
          {labels.length === 0 && <Empty text="No labels." />}
        </div>
      </section>

      {/* Custom fields */}
      <section>
        <h3 className="flex items-center gap-1 text-xs font-semibold text-gray-300 mb-2">
          <ListPlus className="w-3.5 h-3.5 text-indigo-400" /> Custom fields
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
          <input placeholder="Field name" value={fForm.name} onChange={(e) => setFForm({ ...fForm, name: e.target.value })} className={inp} />
          <select value={fForm.type} onChange={(e) => setFForm({ ...fForm, type: e.target.value })} className={inp}>
            {['text', 'number', 'select', 'date'].map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <input placeholder="Options (csv, for select)" value={fForm.options}
            onChange={(e) => setFForm({ ...fForm, options: e.target.value })} className={inp} />
          <button type="button" onClick={addField} className={btn}><Plus className="w-3.5 h-3.5" /> Field</button>
        </div>
        {fields.length === 0 ? <Empty text="No custom fields." /> : (
          <ul className="space-y-1">
            {fields.map((f) => (
              <li key={f.id} className="flex items-center gap-2 bg-lattice-surface/70 border border-lattice-border rounded-lg px-3 py-1.5">
                <span className="text-xs text-gray-200 flex-1">{f.name}</span>
                <span className="text-[10px] text-gray-400">{f.type}{f.options.length ? ` · ${f.options.join('/')}` : ''}</span>
                <button aria-label="Delete" type="button" onClick={() => lensRun('projects', 'custom-field-delete', { id: f.id }).then(refresh)}
                  className="text-lattice-muted hover:text-rose-400"><Trash2 className="w-3.5 h-3.5" /></button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Automation rules */}
      <section>
        <h3 className="flex items-center gap-1 text-xs font-semibold text-gray-300 mb-2">
          <Zap className="w-3.5 h-3.5 text-amber-400" /> Automation rules
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
          <input placeholder="Rule name" value={rForm.name} onChange={(e) => setRForm({ ...rForm, name: e.target.value })} className={inp} />
          <select value={rForm.trigger} onChange={(e) => setRForm({ ...rForm, trigger: e.target.value })} className={inp}>
            {TRIGGERS.map((x) => <option key={x} value={x}>when {x.replace(/_/g, ' ')}</option>)}
          </select>
          <select value={rForm.action} onChange={(e) => setRForm({ ...rForm, action: e.target.value })} className={inp}>
            {ACTIONS.map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}
          </select>
          <input placeholder="Value (e.g. urgent)" value={rForm.actionValue}
            onChange={(e) => setRForm({ ...rForm, actionValue: e.target.value })} className={inp} />
        </div>
        <button type="button" onClick={addRule} className={cn(btn, 'px-3 py-1.5 mb-2')}>
          <Plus className="w-3.5 h-3.5" /> Add rule
        </button>
        {rules.length === 0 ? <Empty text="No automation rules." /> : (
          <ul className="space-y-1">
            {rules.map((r) => (
              <li key={r.id} className="flex items-center gap-2 bg-lattice-surface/70 border border-lattice-border rounded-lg px-3 py-1.5">
                <span className="text-xs text-gray-200 flex-1">
                  {r.name} <span className="text-gray-400">— when {r.trigger.replace(/_/g, ' ')} → {r.action.replace(/_/g, ' ')} {r.actionValue}</span>
                </span>
                <button type="button" onClick={() => lensRun('projects', 'rule-toggle', { id: r.id, enabled: !r.enabled }).then(refresh)}
                  className={cn('text-[10px] px-1.5 py-0.5 rounded', r.enabled ? 'bg-emerald-900/50 text-emerald-300' : 'bg-lattice-elevated text-gray-400')}>
                  {r.enabled ? 'on' : 'off'}
                </button>
                <button aria-label="Delete" type="button" onClick={() => { setRules((prev) => prev.filter((x) => x.id !== r.id)); void lensRun('projects', 'rule-delete', { id: r.id }).then(refresh); }}
                  className="text-lattice-muted hover:text-rose-400"><Trash2 className="w-3.5 h-3.5" /></button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Templates */}
      <section>
        <h3 className="flex items-center gap-1 text-xs font-semibold text-gray-300 mb-2">
          <FileStack className="w-3.5 h-3.5 text-indigo-400" /> Task templates
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
          <input placeholder="Template name" value={tForm.name} onChange={(e) => setTForm({ ...tForm, name: e.target.value })} className={inp} />
          <input placeholder="Task title" value={tForm.title} onChange={(e) => setTForm({ ...tForm, title: e.target.value })} className={inp} />
          <input placeholder="Points" inputMode="numeric" value={tForm.points}
            onChange={(e) => setTForm({ ...tForm, points: e.target.value })} className={inp} />
          <button type="button" onClick={addTemplate} className={btn}><Plus className="w-3.5 h-3.5" /> Template</button>
        </div>
        <input placeholder="Subtasks (comma-separated)" value={tForm.subtasks}
          onChange={(e) => setTForm({ ...tForm, subtasks: e.target.value })} className={cn(inp, 'w-full mb-2')} />
        {templates.length === 0 ? <Empty text="No templates." /> : (
          <ul className="space-y-1">
            {templates.map((t) => (
              <li key={t.id} className="flex items-center gap-2 bg-lattice-surface/70 border border-lattice-border rounded-lg px-3 py-1.5">
                <span className="text-xs text-gray-200 flex-1">{t.name}
                  <span className="text-[10px] text-gray-400"> · {t.subtasks.length} subtasks</span>
                </span>
                <button type="button" onClick={() => lensRun('projects', 'template-apply', { id: t.id }).then(refresh)}
                  className="text-[10px] px-2 py-0.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded">Apply</button>
                <button aria-label="Delete" type="button" onClick={() => { setTemplates((prev) => prev.filter((x) => x.id !== t.id)); void lensRun('projects', 'template-delete', { id: t.id }).then(refresh); }}
                  className="text-lattice-muted hover:text-rose-400"><Trash2 className="w-3.5 h-3.5" /></button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function DataSection({ projectId, onChange }: { projectId: string; onChange: () => void }) {
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [skipped, setSkipped] = useState<{ row: number; reason: string }[]>([]);
  const run = async (action: 'issues-export' | 'calendar-ics') => {
    const r = await lensRun('projects', action, { projectId });
    if (r.data?.ok === false || !saveServerFile(r.data?.result as ServerFile)) { setMsg({ tone: 'bad', text: r.data?.error || 'Could not make that file.' }); return; }
    setMsg({ tone: 'ok', text: 'File saved to your downloads.' });
  };
  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setSkipped([]);
    const csv = await file.text();
    const r = await lensRun('projects', 'issues-import', { projectId, csv });
    if (r.data?.ok === false) { setMsg({ tone: 'bad', text: r.data?.message || r.data?.error || 'Import failed. Nothing was imported.' }); return; }
    const res = r.data?.result as { created: number; skipped: { row: number; reason: string }[]; note: string };
    setSkipped(res.skipped);
    setMsg({ tone: 'ok', text: `Imported ${res.created} issue${res.created === 1 ? '' : 's'}${res.skipped.length ? `; ${res.skipped.length} row${res.skipped.length === 1 ? '' : 's'} skipped` : ''}. ${res.note}` });
    onChange();
  };
  return (
    <section aria-label="Import and export" className="space-y-2 bg-lattice-surface/70 border border-lattice-border rounded-xl p-3">
      <h3 className="text-xs font-semibold text-gray-300">Import and export</h3>
      <p className="text-[11px] text-gray-400">Bring issues in from Linear or Jira (CSV export), or take them out. The calendar file holds open due dates and sprints.</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-[11px] px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg cursor-pointer">
          Import issues from CSV
          <input type="file" accept=".csv,text/csv" className="sr-only" aria-label="Import issues from CSV" onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        <button type="button" onClick={() => void run('issues-export')} className="text-[11px] px-2.5 py-1.5 bg-lattice-elevated hover:bg-lattice-border text-gray-200 rounded-lg">Export issues as CSV</button>
        <button type="button" onClick={() => void run('calendar-ics')} className="text-[11px] px-2.5 py-1.5 bg-lattice-elevated hover:bg-lattice-border text-gray-200 rounded-lg">Download calendar file (.ics)</button>
      </div>
      {msg && <p role="status" className={`text-[11px] ${msg.tone === 'ok' ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
      {skipped.length > 0 && (
        <ul className="text-[11px] text-amber-200 space-y-0.5" aria-label="Skipped rows">
          {skipped.slice(0, 20).map((x) => <li key={x.row}>Row {x.row}: {x.reason}</li>)}
        </ul>
      )}
    </section>
  );
}

const inp = 'bg-lattice-void border border-lattice-border rounded-lg px-2 py-1.5 text-xs text-white';
const btn = 'flex items-center justify-center gap-1 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium rounded-lg';
function Empty({ text }: { text: string }) {
  return <p className="text-[11px] text-gray-400 italic">{text}</p>;
}
function cssColor(c: string): string {
  const map: Record<string, string> = {
    red: '#dc2626', orange: '#ea580c', amber: '#d97706', lime: '#65a30d', emerald: '#059669',
    teal: '#0d9488', sky: '#0284c7', indigo: '#4f46e5', violet: '#7c3aed', pink: '#db2777', zinc: '#a1a1aa',
  };
  return map[c] || '#a1a1aa';
}
