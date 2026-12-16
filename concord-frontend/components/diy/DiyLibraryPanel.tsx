'use client';

/**
 * DiyLibraryPanel — Projects/Tools/Materials/Instructions/Ideas/Gallery CRUD
 * + dashboard. Extracted from diy/page.tsx consolidation.
 */

import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { motion } from 'framer-motion';
import { useLensData, LensItem } from '@/lib/hooks/use-lens-data';
import { useRunArtifact } from '@/lib/hooks/use-lens-artifacts';
import { lensRun } from '@/lib/api/client';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { ds } from '@/lib/design-system';
import { cn } from '@/lib/utils';
import {
  Wrench, Plus, Search, Trash2, DollarSign, Clock, CheckCircle2,
  Hammer, Package, X, BarChart3, Zap, Camera, BookOpen, Lightbulb,
} from 'lucide-react';
import { ErrorState } from '@/components/common/EmptyState';
import {
  type ModeTab, type ArtifactType, type Status, type DIYArtifact,
  STATUS_CONFIG, CATEGORIES, DIFFICULTIES, TOOL_CONDITIONS, MATERIAL_UNITS,
} from '@/components/diy/diy-shared';
import { activateOnEnterOrSpace } from '@/lib/a11y/editable-target';

const MODE_TABS: { id: ModeTab; label: string; icon: typeof Wrench; artifactType: ArtifactType }[] = [
  { id: 'projects', label: 'Projects', icon: Hammer, artifactType: 'Project' },
  { id: 'tools', label: 'Tools', icon: Wrench, artifactType: 'Tool' },
  { id: 'materials', label: 'Materials', icon: Package, artifactType: 'Material' },
  { id: 'instructions', label: 'Instructions', icon: BookOpen, artifactType: 'Instruction' },
  { id: 'ideas', label: 'Ideas', icon: Lightbulb, artifactType: 'Idea' },
  { id: 'gallery', label: 'Gallery', icon: Camera, artifactType: 'GalleryItem' },
];

/**
 * What one item contributes to Total Cost. Materials carry no cost
 * field — their line total is quantity × unit price (the figure the
 * material card already shows) — so an aggregate that summed only
 * `cost` read $0 over a $30 material.
 */
export function diyItemCost(p: DIYArtifact): number {
  if (typeof p.cost === 'number') return p.cost;
  if (p.quantity && p.unitPrice) return p.quantity * p.unitPrice;
  return 0;
}

function optionalNonNegative(label: string, raw: string): string | null {
  if (!raw.trim()) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return `${label} has to be a number that is 0 or more.`;
  return null;
}

export function DiyLibraryPanel({ mode }: { mode: ModeTab | 'dashboard' }) {
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<LensItem<DIYArtifact> | null>(null);

  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formStatus, setFormStatus] = useState<Status>('idea');
  const [formNotes, setFormNotes] = useState('');
  const [formCategory, setFormCategory] = useState(CATEGORIES[0]);
  const [formDifficulty, setFormDifficulty] = useState(DIFFICULTIES[0]);
  const [formEstimatedHours, setFormEstimatedHours] = useState('');
  const [formHoursSpent, setFormHoursSpent] = useState('');
  const [formCost, setFormCost] = useState('');
  const [formBudget, setFormBudget] = useState('');
  const [formBrand, setFormBrand] = useState('');
  const [formCondition, setFormCondition] = useState(TOOL_CONDITIONS[0]);
  const [formLocation, setFormLocation] = useState('');
  const [formQuantity, setFormQuantity] = useState('');
  const [formUnit, setFormUnit] = useState(MATERIAL_UNITS[0]);
  const [formUnitPrice, setFormUnitPrice] = useState('');
  const [formSupplier, setFormSupplier] = useState('');
  const [formStep, setFormStep] = useState('');
  const [formInstruction, setFormInstruction] = useState('');
  const [formSafetyNotes, setFormSafetyNotes] = useState('');
  const [formTags, setFormTags] = useState('');

  const formProblems = [
    optionalNonNegative('Estimated hours', formEstimatedHours),
    optionalNonNegative('Hours spent', formHoursSpent),
    optionalNonNegative('Cost', formCost),
    optionalNonNegative('Budget', formBudget),
    optionalNonNegative('Quantity', formQuantity),
    optionalNonNegative('Unit price', formUnitPrice),
  ].filter((msg): msg is string => !!msg);

  const activeArtifactType = MODE_TABS.find((t) => t.id === (mode === 'dashboard' ? 'projects' : mode))?.artifactType || 'Project';
  const { items, isLoading, isError, error, refetch, create, update, remove } =
    useLensData<DIYArtifact>('diy', activeArtifactType, { seed: [] });
  const runAction = useRunArtifact('diy');

  // Bridge (F-cycle-2): workshop builds live in the diy project-*
  // store, notebook projects in the artifact store — neither list
  // showed the other's projects. In Projects mode the workshop's
  // builds merge in as read-only rows (edited in the Workshop).
  const [workshopItems, setWorkshopItems] = useState<LensItem<DIYArtifact>[]>([]);
  useEffect(() => {
    if (mode !== 'projects') {
      setWorkshopItems([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const r = await lensRun('diy', 'project-list', {});
        const macro = r.data?.result as {
          result?: { projects?: Array<Record<string, unknown>> };
        } | undefined;
        const projects = macro?.result?.projects || [];
        if (cancelled) return;
        setWorkshopItems(
          projects.map((p) => ({
            id: `workshop:${String(p.id)}`,
            title: String(p.name || 'Workshop build'),
            data: {
              name: String(p.name || 'Workshop build'),
              type: 'Project',
              status: p.status === 'completed' ? 'completed' : p.status === 'in_progress' ? 'in_progress' : 'idea',
              description: String(p.description || ''),
              notes: '',
              category: String(p.category || ''),
              difficulty: String(p.difficulty || ''),
              estimatedHours: typeof p.estimatedHours === 'number' ? p.estimatedHours : undefined,
            } as DIYArtifact,
            meta: { tags: [], status: 'workshop', visibility: 'private' },
            createdAt: String(p.createdAt || ''),
            updatedAt: '',
            version: 0,
          })),
        );
      } catch {
        if (!cancelled) setWorkshopItems([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const mergedItems = useMemo(
    () => (mode === 'projects' ? [...items, ...workshopItems] : items),
    [items, workshopItems, mode],
  );

  const filtered = useMemo(() => {
    let result = mergedItems;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          (i.data as unknown as DIYArtifact).description?.toLowerCase().includes(q) ||
          (i.data as unknown as DIYArtifact).category?.toLowerCase().includes(q)
      );
    }
    if (filterStatus !== 'all')
      result = result.filter((i) => (i.data as unknown as DIYArtifact).status === filterStatus);
    return result;
  }, [mergedItems, searchQuery, filterStatus]);

  const handleAction = useCallback(
    async (action: string, artifactId?: string) => {
      const targetId = artifactId || filtered[0]?.id;
      if (!targetId) return;
      try {
        await runAction.mutateAsync({ id: targetId, action });
      } catch (err) {
        console.error('Action failed:', err);
      }
    },
    [filtered, runAction]
  );

  const resetForm = () => {
    setFormName('');
    setFormDescription('');
    setFormStatus('idea');
    setFormNotes('');
    setFormCategory(CATEGORIES[0]);
    setFormDifficulty(DIFFICULTIES[0]);
    setFormEstimatedHours('');
    setFormHoursSpent('');
    setFormCost('');
    setFormBudget('');
    setFormBrand('');
    setFormCondition(TOOL_CONDITIONS[0]);
    setFormLocation('');
    setFormQuantity('');
    setFormUnit(MATERIAL_UNITS[0]);
    setFormUnitPrice('');
    setFormSupplier('');
    setFormStep('');
    setFormInstruction('');
    setFormSafetyNotes('');
    setFormTags('');
  };

  const openCreate = () => {
    setEditingItem(null);
    resetForm();
    setEditorOpen(true);
  };
  const openEdit = (item: LensItem<DIYArtifact>) => {
    const d = item.data as unknown as DIYArtifact;
    setEditingItem(item);
    setFormName(d.name || '');
    setFormDescription(d.description || '');
    setFormStatus(d.status || 'idea');
    setFormNotes(d.notes || '');
    setFormCategory(d.category || CATEGORIES[0]);
    setFormDifficulty(d.difficulty || DIFFICULTIES[0]);
    setFormEstimatedHours(d.estimatedHours?.toString() || '');
    setFormHoursSpent(d.hoursSpent?.toString() || '');
    setFormCost(d.cost?.toString() || '');
    setFormBudget(d.budget?.toString() || '');
    setFormBrand(d.brand || '');
    setFormCondition(d.condition || TOOL_CONDITIONS[0]);
    setFormLocation(d.location || '');
    setFormQuantity(d.quantity?.toString() || '');
    setFormUnit(d.unit || MATERIAL_UNITS[0]);
    setFormUnitPrice(d.unitPrice?.toString() || '');
    setFormSupplier(d.supplier || '');
    setFormStep(d.step?.toString() || '');
    setFormInstruction(d.instruction || '');
    setFormSafetyNotes(d.safetyNotes || '');
    setFormTags(d.tags || '');
    setEditorOpen(true);
  };

  const handleSave = async () => {
    if (!formName.trim() || formProblems.length > 0) return;
    const data: Record<string, unknown> = {
      name: formName,
      type: activeArtifactType,
      status: formStatus,
      description: formDescription,
      notes: formNotes,
      category: formCategory,
      difficulty: formDifficulty,
      tags: formTags,
      estimatedHours: formEstimatedHours ? parseFloat(formEstimatedHours) : undefined,
      hoursSpent: formHoursSpent ? parseFloat(formHoursSpent) : undefined,
      cost: formCost ? parseFloat(formCost) : undefined,
      budget: formBudget ? parseFloat(formBudget) : undefined,
      brand: formBrand,
      condition: formCondition,
      location: formLocation,
      quantity: formQuantity ? parseFloat(formQuantity) : undefined,
      unit: formUnit,
      unitPrice: formUnitPrice ? parseFloat(formUnitPrice) : undefined,
      supplier: formSupplier,
      step: formStep ? parseInt(formStep) : undefined,
      instruction: formInstruction,
      safetyNotes: formSafetyNotes,
    };
    if (editingItem)
      await update(editingItem.id, {
        title: formName,
        data,
        meta: { tags: [], status: formStatus, visibility: 'private' },
      });
    else
      await create({
        title: formName,
        data,
        meta: { tags: [], status: formStatus, visibility: 'private' },
      });
    setEditorOpen(false);
  };

  const renderDashboard = () => {
    const all = mergedItems.map((i) => i.data as unknown as DIYArtifact);
    const totalCost = all.reduce((s, p) => s + diyItemCost(p), 0);
    const totalHours = all.reduce((s, p) => s + (p.hoursSpent || 0), 0);
    const completed = all.filter((p) => p.status === 'completed').length;
    return (
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className={ds.panel}>
          <Hammer className="w-5 h-5 text-orange-400 mb-2" />
          <p className={ds.textMuted}>Total Items</p>
          <p className="text-xl font-bold text-white">{mergedItems.length}</p>
        </div>
        <div className={ds.panel}>
          <CheckCircle2 className="w-5 h-5 text-green-400 mb-2" />
          <p className={ds.textMuted}>Completed</p>
          <p className="text-xl font-bold text-white">{completed}</p>
        </div>
        <div className={ds.panel}>
          <Clock className="w-5 h-5 text-cyan-400 mb-2" />
          <p className={ds.textMuted}>Hours Spent</p>
          <p className="text-xl font-bold text-white">{totalHours}h</p>
        </div>
        <div className={ds.panel}>
          <DollarSign className="w-5 h-5 text-yellow-400 mb-2" />
          <p className={ds.textMuted}>Total Cost</p>
          <p className="text-xl font-bold text-white">${totalCost.toLocaleString()}</p>
        </div>
      </div>
    );
  };

  const renderEditor = () => {
    if (!editorOpen) return null;
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
        onClick={() => setEditorOpen(false)} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
        <div
          className={cn(ds.panel, 'w-full max-w-lg max-h-[85vh] overflow-y-auto')}
          onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`${editingItem ? 'Edit' : 'New'} ${activeArtifactType}`}>
          <div className="flex items-center justify-between mb-4">
            <h3 className={ds.heading3}>
              {editingItem ? 'Edit' : 'New'} {activeArtifactType}
            </h3>
            <button onClick={() => setEditorOpen(false)} className={ds.btnGhost} aria-label="Close">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="space-y-3">
            <div>
              <label className={ds.label}>Name</label>
              <input
                className={ds.input}
                aria-label="Name"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
              />
            </div>
            <div>
              <label className={ds.label}>Description</label>
              <textarea
                className={ds.textarea}
                rows={2}
                aria-label="Description"
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={ds.label}>Status</label>
                <select
                  className={ds.select}
                  aria-label="Status"
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value as Status)}
                >
                  {Object.entries(STATUS_CONFIG).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={ds.label}>Category</label>
                <select
                  className={ds.select}
                  aria-label="Category"
                  value={formCategory}
                  onChange={(e) => setFormCategory(e.target.value)}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {activeArtifactType === 'Project' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={ds.label}>Difficulty</label>
                    <select
                      className={ds.select}
                      aria-label="Difficulty"
                      value={formDifficulty}
                      onChange={(e) => setFormDifficulty(e.target.value)}
                    >
                      {DIFFICULTIES.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={ds.label}>Budget</label>
                    <input
                      type="number"
                      className={ds.input}
                      aria-label="Budget"
                      value={formBudget}
                      onChange={(e) => setFormBudget(e.target.value)}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className={ds.label}>Est. Hours</label>
                    <input
                      type="number"
                      className={ds.input}
                      aria-label="Estimated hours"
                      value={formEstimatedHours}
                      onChange={(e) => setFormEstimatedHours(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className={ds.label}>Hours Spent</label>
                    <input
                      type="number"
                      className={ds.input}
                      aria-label="Hours spent"
                      value={formHoursSpent}
                      onChange={(e) => setFormHoursSpent(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className={ds.label}>Cost</label>
                    <input
                      type="number"
                      className={ds.input}
                      aria-label="Cost"
                      value={formCost}
                      onChange={(e) => setFormCost(e.target.value)}
                    />
                  </div>
                </div>
              </>
            )}

            {activeArtifactType === 'Tool' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={ds.label}>Brand</label>
                    <input
                      className={ds.input}
                      aria-label="Brand"
                      value={formBrand}
                      onChange={(e) => setFormBrand(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className={ds.label}>Condition</label>
                    <select
                      className={ds.select}
                      aria-label="Condition"
                      value={formCondition}
                      onChange={(e) => setFormCondition(e.target.value)}
                    >
                      {TOOL_CONDITIONS.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className={ds.label}>Storage Location</label>
                  <input
                    className={ds.input}
                    aria-label="Storage location"
                    value={formLocation}
                    onChange={(e) => setFormLocation(e.target.value)}
                  />
                </div>
              </>
            )}

            {activeArtifactType === 'Material' && (
              <>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className={ds.label}>Quantity</label>
                    <input
                      type="number"
                      className={ds.input}
                      aria-label="Quantity"
                      value={formQuantity}
                      onChange={(e) => setFormQuantity(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className={ds.label}>Unit</label>
                    <select
                      className={ds.select}
                      aria-label="Unit"
                      value={formUnit}
                      onChange={(e) => setFormUnit(e.target.value)}
                    >
                      {MATERIAL_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={ds.label}>Unit Price</label>
                    <input
                      type="number"
                      className={ds.input}
                      aria-label="Unit price"
                      value={formUnitPrice}
                      onChange={(e) => setFormUnitPrice(e.target.value)}
                    />
                  </div>
                </div>
                <div>
                  <label className={ds.label}>Supplier</label>
                  <input
                    className={ds.input}
                    aria-label="Supplier"
                    value={formSupplier}
                    onChange={(e) => setFormSupplier(e.target.value)}
                  />
                </div>
                <div>
                  <label className={ds.label}>Storage Location</label>
                  <input
                    className={ds.input}
                    aria-label="Storage location"
                    value={formLocation}
                    onChange={(e) => setFormLocation(e.target.value)}
                  />
                </div>
              </>
            )}

            {activeArtifactType === 'Instruction' && (
              <>
                <div>
                  <label className={ds.label}>Step Number</label>
                  <input
                    type="number"
                    className={ds.input}
                    aria-label="Step number"
                    value={formStep}
                    onChange={(e) => setFormStep(e.target.value)}
                  />
                </div>
                <div>
                  <label className={ds.label}>Instruction</label>
                  <textarea
                    className={ds.textarea}
                    rows={3}
                    aria-label="Instruction"
                    value={formInstruction}
                    onChange={(e) => setFormInstruction(e.target.value)}
                  />
                </div>
                <div>
                  <label className={ds.label}>Safety Notes</label>
                  <textarea
                    className={ds.textarea}
                    rows={2}
                    aria-label="Safety notes"
                    value={formSafetyNotes}
                    onChange={(e) => setFormSafetyNotes(e.target.value)}
                  />
                </div>
              </>
            )}

            {activeArtifactType === 'Idea' && (
              <>
                <div>
                  <label className={ds.label}>Difficulty</label>
                  <select
                    className={ds.select}
                    aria-label="Difficulty"
                    value={formDifficulty}
                    onChange={(e) => setFormDifficulty(e.target.value)}
                  >
                    {DIFFICULTIES.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={ds.label}>Est. Budget</label>
                  <input
                    type="number"
                    className={ds.input}
                    aria-label="Estimated budget"
                    value={formBudget}
                    onChange={(e) => setFormBudget(e.target.value)}
                  />
                </div>
              </>
            )}

            <div>
              <label className={ds.label}>Tags</label>
              <input
                className={ds.input}
                aria-label="Tags"
                value={formTags}
                onChange={(e) => setFormTags(e.target.value)}
                placeholder="Comma-separated..."
              />
            </div>
            <div>
              <label className={ds.label}>Notes</label>
              <textarea
                className={ds.textarea}
                rows={2}
                aria-label="Notes"
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
              />
            </div>
          </div>
          {formProblems.length > 0 && (
            <p role="alert" className="mt-3 text-xs text-rose-300">{formProblems[0]}</p>
          )}
          <div className="flex justify-end gap-2 mt-4">
            <button onClick={() => setEditorOpen(false)} className={ds.btnSecondary}>
              Cancel
            </button>
            <button onClick={handleSave} className={ds.btnPrimary} disabled={!formName.trim() || formProblems.length > 0}>
              Save
            </button>
          </div>
        </div>
      </div>
    );
  };

  const renderLibrary = () => (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            className={cn(ds.input, 'pl-10')}
            aria-label="Search items"
            placeholder="Search..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <select
          className={cn(ds.select, 'w-auto')}
          aria-label="Filter by status"
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
        >
          <option value="all">All Status</option>
          {Object.entries(STATUS_CONFIG).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
        <button onClick={openCreate} className={ds.btnPrimary}>
          <Plus className="w-4 h-4" /> New
        </button>
      </div>
      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <div className="w-6 h-6 border-2 border-orange-400 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <div className={cn(ds.panel, 'text-center py-12')}>
          <Wrench className="w-12 h-12 text-gray-600 mx-auto mb-3" />
          <p className={ds.textMuted}>No {activeArtifactType} items yet</p>
          <button onClick={openCreate} className={cn(ds.btnPrimary, 'mt-3')}>
            <Plus className="w-4 h-4" /> Create First
          </button>
        </div>
      ) : (
        filtered.map((item, index) => {
          const d = item.data as unknown as DIYArtifact;
          const sc = STATUS_CONFIG[d.status] || STATUS_CONFIG.idea;
          const isWorkshop = item.id.startsWith('workshop:');
          return (
            <motion.div
              key={item.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.05 }}
              className={ds.panelHover}
              onClick={() => {
                if (!isWorkshop) openEdit(item);
              }}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <Wrench className="w-5 h-5 text-orange-400" />
                  <div>
                    <p className="text-white font-medium">{d.name || item.title}</p>
                    <p className={ds.textMuted}>
                      {d.category && <span>{d.category} </span>}
                      {d.difficulty && <span>&middot; {d.difficulty} </span>}
                      {d.brand && <span>{d.brand} </span>}
                      {d.condition && <span>&middot; {d.condition} </span>}
                      {d.quantity && (
                        <span>
                          {d.quantity} {d.unit}{' '}
                        </span>
                      )}
                      {d.step && <span>Step {d.step} </span>}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {d.cost && <span className="text-xs text-green-400">${d.cost}</span>}
                  {d.estimatedHours && (
                    <span className="text-xs text-cyan-400">
                      {d.hoursSpent || 0}/{d.estimatedHours}h
                    </span>
                  )}
                  {d.unitPrice && d.quantity && (
                    <span className="text-xs text-green-400">
                      ${(d.unitPrice * d.quantity).toFixed(2)}
                    </span>
                  )}
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full bg-${sc.color}/20 text-${sc.color}`}
                  >
                    {sc.label}
                  </span>
                  {isWorkshop && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-300">
                      Workshop
                    </span>
                  )}
                  {!isWorkshop && (
                    <>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAction('analyze', item.id);
                        }}
                        className={ds.btnGhost}
                      aria-label="Activate">
                        <Zap className="w-4 h-4 text-orange-400" />
                      </button>
                      <StickyDeleteConfirm
                        onConfirm={() => remove(item.id)}
                        armLabel={<Trash2 className="w-4 h-4 text-red-400" />}
                        armAriaLabel={`Delete ${d.name || item.title}`}
                        confirmAriaLabel={`Confirm delete ${d.name || item.title}`}
                        className={ds.btnGhost}
                      />
                    </>
                  )}
                </div>
              </div>
            </motion.div>
          );
        })
      )}
    </div>
  );

  if (isError) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <ErrorState error={(error as Error)?.message} onRetry={() => refetch()} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* The four-stat row renders once: in dashboard mode
          renderDashboard() below carries it, so the inline row
          stands down there instead of duplicating it. */}
      {mode !== 'dashboard' && (() => {
        const all = mergedItems.map((i) => i.data as unknown as DIYArtifact);
        const totalCost = all.reduce((s, p) => s + diyItemCost(p), 0);
        const totalHours = all.reduce((s, p) => s + (p.hoursSpent || 0), 0);
        const completed = all.filter((p) => p.status === 'completed').length;
        return (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className={ds.panel}>
              <Hammer className="w-5 h-5 text-orange-400 mb-2" />
              <p className={ds.textMuted}>Total Items</p>
              <p className="text-xl font-bold text-white">{mergedItems.length}</p>
            </div>
            <div className={ds.panel}>
              <CheckCircle2 className="w-5 h-5 text-green-400 mb-2" />
              <p className={ds.textMuted}>Completed</p>
              <p className="text-xl font-bold text-white">{completed}</p>
            </div>
            <div className={ds.panel}>
              <Clock className="w-5 h-5 text-cyan-400 mb-2" />
              <p className={ds.textMuted}>Hours Spent</p>
              <p className="text-xl font-bold text-white">{totalHours}h</p>
            </div>
            <div className={ds.panel}>
              <DollarSign className="w-5 h-5 text-yellow-400 mb-2" />
              <p className={ds.textMuted}>Total Cost</p>
              <p className="text-xl font-bold text-white">${totalCost.toLocaleString()}</p>
            </div>
          </div>
        );
      })()}
      {runAction.isPending && (
        <span className="text-xs text-orange-400 animate-pulse">AI processing...</span>
      )}
      {mode === 'dashboard' ? renderDashboard() : renderLibrary()}
      {renderEditor()}
    </div>
  );
}
