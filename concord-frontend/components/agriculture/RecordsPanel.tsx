'use client';

import { Children, cloneElement, useEffect, useId, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import {
  Bug,
  Calendar,
  CheckCircle2,
  Clock,
  Droplets,
  Edit2,
  Filter,
  Layers,
  MapPin,
  Plus,
  Scale,
  Search,
  Sprout,
  Trash2,
  TrendingUp,
  Wheat,
  X,
  Zap,
} from 'lucide-react';
import { ds } from '@/lib/design-system';
import { cn } from '@/lib/utils';
import { ErrorState } from '@/components/common/EmptyState';
import { DensityToggle } from '@/components/ui/DensityToggle';
import { useLensData, type LensItem } from '@/lib/hooks/use-lens-data';
import { useDensity } from '@/lib/hooks/useDensity';
import { useFarmDesk } from './FarmDeskContext';
import {
  CERT_TYPES,
  EQUIPMENT_TYPES,
  QUALITY_GRADES,
  SOIL_TYPES,
  SPECIES_LIST,
  STATUS_CONFIG,
  WATER_SYSTEMS,
  artifactTypeFor,
  type AgricultureArtifact,
  type RecordKind,
  type Status,
} from './ag-types';

interface FormState {
  name: string;
  description: string;
  status: Status;
  notes: string;
  acreage: string;
  soilType: string;
  location: string;
  currentCrop: string;
  phLevel: string;
  variety: string;
  fieldName: string;
  plantDate: string;
  expectedHarvest: string;
  estimatedYield: string;
  yieldUnit: string;
  species: string;
  breed: string;
  headCount: string;
  pasture: string;
  equipmentType: string;
  make: string;
  model: string;
  year: string;
  hours: string;
  condition: string;
  systemType: string;
  coverageAcres: string;
  flowRate: string;
  waterSource: string;
  crop: string;
  field: string;
  harvestDate: string;
  quantity: string;
  quality: string;
  pricePerUnit: string;
  buyer: string;
  certType: string;
  certBody: string;
  expiryDate: string;
}

const EMPTY_FORM: FormState = {
  name: '',
  description: '',
  status: 'planned',
  notes: '',
  acreage: '',
  soilType: 'Loam',
  location: '',
  currentCrop: '',
  phLevel: '',
  variety: '',
  fieldName: '',
  plantDate: '',
  expectedHarvest: '',
  estimatedYield: '',
  yieldUnit: 'bu/ac',
  species: 'Cattle',
  breed: '',
  headCount: '',
  pasture: '',
  equipmentType: 'Tractor',
  make: '',
  model: '',
  year: '',
  hours: '',
  condition: 'Good',
  systemType: 'Center Pivot',
  coverageAcres: '',
  flowRate: '',
  waterSource: '',
  crop: '',
  field: '',
  harvestDate: '',
  quantity: '',
  quality: 'Grade A',
  pricePerUnit: '',
  buyer: '',
  certType: 'USDA Organic',
  certBody: '',
  expiryDate: '',
};

function formFromItem(item: LensItem<AgricultureArtifact>): FormState {
  const d = item.data;
  return {
    ...EMPTY_FORM,
    name: d.name || item.title,
    description: d.description || '',
    status: d.status || 'planned',
    notes: d.notes || '',
    acreage: String(d.acreage || ''),
    soilType: d.soilType || 'Loam',
    location: d.location || '',
    currentCrop: d.currentCrop || '',
    phLevel: String(d.phLevel || ''),
    variety: d.variety || '',
    fieldName: d.fieldName || '',
    plantDate: d.plantDate || '',
    expectedHarvest: d.expectedHarvest || '',
    estimatedYield: String(d.estimatedYield || ''),
    yieldUnit: d.yieldUnit || 'bu/ac',
    species: d.species || 'Cattle',
    breed: d.breed || '',
    headCount: String(d.headCount || ''),
    pasture: d.pasture || '',
    equipmentType: d.equipmentType || 'Tractor',
    make: d.make || '',
    model: d.model || '',
    year: String(d.year || ''),
    hours: String(d.hours || ''),
    condition: d.condition || 'Good',
    systemType: d.systemType || 'Center Pivot',
    coverageAcres: String(d.coverageAcres || ''),
    flowRate: String(d.flowRate || ''),
    waterSource: d.waterSource || '',
    crop: d.crop || '',
    field: d.field || '',
    harvestDate: d.harvestDate || '',
    quantity: String(d.quantity || ''),
    quality: d.quality || 'Grade A',
    pricePerUnit: String(d.pricePerUnit || ''),
    buyer: d.buyer || '',
    certType: d.certType || 'USDA Organic',
    certBody: d.certBody || '',
    expiryDate: d.expiryDate || '',
  };
}

// Empty numeric inputs stay ABSENT (build(agriculture) S1c): the old
// `parseFloat(x) || 0` turned an untouched field into a stored 0 — a
// fabricated measurement (0 acres, 0 head, pH 0). JSON drops undefined,
// so the key simply isn't sent and the record carries no invented value.
function numOrUndef(raw: string, parse: (s: string) => number): number | undefined {
  if (raw.trim() === '') return undefined;
  const n = parse(raw);
  return Number.isFinite(n) ? n : undefined;
}

function payloadFromForm(form: FormState, type: AgricultureArtifact['type']): AgricultureArtifact {
  const base: AgricultureArtifact = {
    name: form.name,
    type,
    status: form.status,
    description: form.description,
    notes: form.notes,
  };
  if (type === 'Field') {
    Object.assign(base, {
      acreage: numOrUndef(form.acreage, parseFloat),
      soilType: form.soilType,
      location: form.location,
      currentCrop: form.currentCrop,
      phLevel: numOrUndef(form.phLevel, parseFloat),
    });
  } else if (type === 'Crop') {
    Object.assign(base, {
      variety: form.variety,
      fieldName: form.fieldName,
      plantDate: form.plantDate,
      expectedHarvest: form.expectedHarvest,
      estimatedYield: numOrUndef(form.estimatedYield, parseFloat),
      yieldUnit: form.yieldUnit,
    });
  } else if (type === 'Animal') {
    Object.assign(base, {
      species: form.species,
      breed: form.breed,
      headCount: numOrUndef(form.headCount, (s) => parseInt(s, 10)),
      pasture: form.pasture,
    });
  } else if (type === 'FarmEquipment') {
    Object.assign(base, {
      equipmentType: form.equipmentType,
      make: form.make,
      model: form.model,
      year: numOrUndef(form.year, (s) => parseInt(s, 10)),
      hours: numOrUndef(form.hours, (s) => parseInt(s, 10)),
      condition: form.condition,
    });
  } else if (type === 'WaterSystem') {
    Object.assign(base, {
      systemType: form.systemType,
      coverageAcres: numOrUndef(form.coverageAcres, parseFloat),
      flowRate: numOrUndef(form.flowRate, parseFloat),
      waterSource: form.waterSource,
    });
  } else if (type === 'Harvest') {
    Object.assign(base, {
      crop: form.crop,
      field: form.field,
      harvestDate: form.harvestDate,
      quantity: numOrUndef(form.quantity, parseFloat),
      quality: form.quality,
      pricePerUnit: numOrUndef(form.pricePerUnit, parseFloat),
      buyer: form.buyer,
    });
  } else if (type === 'Certification') {
    Object.assign(base, {
      certType: form.certType,
      certBody: form.certBody,
      expiryDate: form.expiryDate,
    });
  }
  return base;
}

// FIX-agriculture-007: each Records tab filters on its own
// relevant field — previously every tab listed the crop
// lifecycle statuses, which mean nothing for livestock,
// equipment, water, harvest or certifications.
const FILTER_BY_KIND: Record<RecordKind, { field: keyof AgricultureArtifact; label: string; allLabel: string; options: { value: string; label: string }[] }> = {
  fields: { field: 'soilType', label: 'soil type', allLabel: 'All soil types', options: SOIL_TYPES.map((s) => ({ value: s, label: s })) },
  crops: { field: 'status', label: 'status', allLabel: 'All statuses', options: Object.entries(STATUS_CONFIG).map(([k, v]) => ({ value: k, label: v.label })) },
  livestock: { field: 'species', label: 'species', allLabel: 'All species', options: SPECIES_LIST.map((s) => ({ value: s, label: s })) },
  equipment: { field: 'equipmentType', label: 'equipment type', allLabel: 'All equipment types', options: EQUIPMENT_TYPES.map((s) => ({ value: s, label: s })) },
  water: { field: 'systemType', label: 'system type', allLabel: 'All system types', options: WATER_SYSTEMS.map((s) => ({ value: s, label: s })) },
  harvest: { field: 'quality', label: 'quality', allLabel: 'All quality grades', options: QUALITY_GRADES.map((s) => ({ value: s, label: s })) },
  certs: { field: 'certType', label: 'certification type', allLabel: 'All certification types', options: CERT_TYPES.map((s) => ({ value: s, label: s })) },
};

export function RecordsPanel({ kind }: { kind: RecordKind }) {
  const artifactType = artifactTypeFor(kind);
  const filterCfg = FILTER_BY_KIND[kind];
  const { tokens } = useDensity();
  const { handleAction } = useFarmDesk();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterValue, setFilterValue] = useState<string>('all');
  const [sortKey, setSortKey] = useState<'default' | 'newest' | 'oldest' | 'name-asc' | 'name-desc'>('default');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<LensItem<AgricultureArtifact> | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saveError, setSaveError] = useState<string | null>(null);

  const { items, isLoading, isError, error, refetch, create, update, remove } =
    useLensData<AgricultureArtifact>('agriculture', artifactType, { noSeed: true });

  useEffect(() => {
    setEditorOpen(false);
    setEditingItem(null);
    setSearchQuery('');
    setFilterValue('all');
    setSortKey('default');
  }, [kind]);

  const filtered = useMemo(() => {
    let result = items;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          i.data.description?.toLowerCase().includes(q),
      );
    }
    if (filterValue !== 'all') {
      result = result.filter((i) => i.data[filterCfg.field] === filterValue);
    }
    const sorted = [...result];
    if (sortKey === 'default') return sorted;
    if (sortKey === 'name-asc') sorted.sort((a, b) => a.title.localeCompare(b.title));
    else if (sortKey === 'name-desc') sorted.sort((a, b) => b.title.localeCompare(a.title));
    else if (sortKey === 'newest') sorted.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
    else if (sortKey === 'oldest') sorted.sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
    return sorted;
  }, [items, searchQuery, filterValue, filterCfg.field, sortKey]);

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const openCreate = () => {
    setEditingItem(null);
    setForm(EMPTY_FORM);
    setSaveError(null);
    setEditorOpen(true);
  };

  const openEdit = (item: LensItem<AgricultureArtifact>) => {
    setEditingItem(item);
    setForm(formFromItem(item));
    setSaveError(null);
    setEditorOpen(true);
  };

  const handleSave = async () => {
    setSaveError(null);
    if (!form.name.trim()) { setSaveError('Name is required.'); return; }
    // FIX-agriculture-003: the Nov 10 sweep (76cac608a) cured the
    // FarmWorkbench/PassesPanel surfaces, but this Records editor —
    // the surface the Dec 8 re-walk used — validated only the name
    // (and Crop yield). A non-positive acreage and negative harvest
    // quantity/price sailed straight through to the generic create
    // and were stored with no message. Refuse them with named
    // messages, in the same shape as the existing checks. A blank
    // number is 'not provided' (numOrUndef drops it) and stays
    // allowed; only a present-but-invalid value refuses.
    if (artifactType === 'Field' && form.acreage.trim()) {
      const acreageN = Number(form.acreage);
      if (!Number.isFinite(acreageN) || acreageN <= 0) {
        setSaveError('Acreage must be a number greater than 0.');
        return;
      }
    }
    // Soil pH runs about 3 to 10; pH 15 was saved and then rated "soil good".
    if (artifactType === 'Field' && form.phLevel.trim()) {
      const phN = Number(form.phLevel);
      if (!Number.isFinite(phN) || phN < 3 || phN > 10) {
        setSaveError('Soil pH must be between 3 and 10.');
        return;
      }
    }
    if (artifactType === 'Harvest') {
      if (form.quantity.trim()) {
        const quantityN = Number(form.quantity);
        if (!Number.isFinite(quantityN) || quantityN < 0) {
          setSaveError('Quantity must be a number that is 0 or greater.');
          return;
        }
      }
      if (form.pricePerUnit.trim()) {
        const priceN = Number(form.pricePerUnit);
        if (!Number.isFinite(priceN) || priceN < 0) {
          setSaveError('Price must be a number that is 0 or greater.');
          return;
        }
      }
    }
    if (artifactType === 'Crop' && form.estimatedYield.trim()) {
      const yieldN = Number(form.estimatedYield);
      if (!Number.isFinite(yieldN) || yieldN < 0) {
        setSaveError('Estimated yield must be a number that is 0 or greater.');
        return;
      }
    }
    const data = payloadFromForm(form, artifactType);
    const payload = {
      title: form.name,
      data: data as Partial<AgricultureArtifact>,
      meta: { status: form.status, tags: [artifactType] },
    };
    try {
      const res = (editingItem
        ? await update(editingItem.id, payload)
        : await create(payload)) as
        | { ok?: boolean; error?: string; errors?: string[] }
        | undefined;
      // The generic lens-create path RESOLVES with { ok: false, error,
      // errors[] } on a refused write (build(agriculture) S1c): surface the
      // server's named errors in the editor and keep it open, instead of
      // closing silently over a record that was never saved — the
      // error-swallowing half of the founding-create refusal.
      if (res && res.ok === false) {
        setSaveError(
          res.errors?.length
            ? res.errors.join(' ')
            : res.error || 'Save failed — the record was not saved.',
        );
        return;
      }
      setEditorOpen(false);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Save failed — the record was not saved.');
    }
  };

  if (isLoading) {
    return (
      <div className={ds.panel} role="status" aria-live="polite" aria-busy="true">
        <p className={ds.textMuted}>Loading {kind}…</p>
      </div>
    );
  }

  if (isError) {
    return (
      <div role="alert">
        <ErrorState error={error?.message} onRetry={() => refetch()} />
      </div>
    );
  }

  return (
    <div className="space-y-4" style={{ gap: tokens.gapPx }}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Search ${kind}...`}
            className={cn(ds.input, 'pl-10')}
            aria-label={`Search ${kind}`}
          />
        </div>
        <select
          value={filterValue}
          onChange={(e) => setFilterValue(e.target.value)}
          className={cn(ds.select, 'w-40')}
          aria-label={`Filter by ${filterCfg.label}`}
        >
          <option value="all">{filterCfg.allLabel}</option>
          {filterCfg.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <select
          value={sortKey}
          onChange={(e) => setSortKey(e.target.value as typeof sortKey)}
          className={cn(ds.select, 'w-40')}
          aria-label={`Sort ${kind}`}
        >
          <option value="default">Default order</option>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="name-asc">Name A–Z</option>
          <option value="name-desc">Name Z–A</option>
        </select>
        <button
          type="button"
          onClick={() => {
            setSearchQuery('');
            setFilterValue('all');
          }}
          className={ds.btnGhost}
        >
          <Filter className="w-4 h-4" /> Clear
        </button>
        <DensityToggle variant="dropdown" />
        <button type="button" onClick={openCreate} className={ds.btnPrimary}>
          <Plus className="w-4 h-4" /> New {artifactType}
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className={cn(ds.panel, 'text-center py-12')}>
          <Wheat className="w-10 h-10 text-gray-600 mx-auto mb-3" />
          <p className={ds.textMuted}>No {kind} found. Create one to get started.</p>
          <button type="button" onClick={openCreate} className={cn(ds.btnPrimary, 'mt-4 mx-auto')}>
            <Plus className="w-4 h-4" /> Create your first {artifactType}
          </button>
        </div>
      ) : (
        <div className={ds.grid3}>
          {filtered.map((item) => (
            <RecordCard
              key={item.id}
              item={item}
              onEdit={() => openEdit(item)}
              onAnalyze={() => handleAction('analyze', item.id)}
              onPlanCrop={() => handleAction('plan-crop', item.id)}
              onDelete={() => remove(item.id)}
            />
          ))}
        </div>
      )}

      {editorOpen && (
        <EditorModal
          kind={kind}
          artifactType={artifactType}
          form={form}
          setField={setField}
          editing={Boolean(editingItem)}
          onClose={() => setEditorOpen(false)}
          onSave={handleSave}
          saveError={saveError}
        />
      )}
    </div>
  );
}

function RecordCard({
  item,
  onEdit,
  onAnalyze,
  onPlanCrop,
  onDelete,
}: {
  item: LensItem<AgricultureArtifact>;
  onEdit: () => void;
  onAnalyze: () => void;
  onPlanCrop: () => void;
  onDelete: () => void;
}) {
  const d = item.data;
  const cfg = STATUS_CONFIG[d.status] ?? STATUS_CONFIG.planned;
  return (
    <div
      data-lens-theme="agriculture"
      className={ds.panelHover}
      onClick={onEdit}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onEdit();
        }
      }}
    >
      <div className="flex items-start justify-between mb-2">
        <h3 className={ds.heading3}>{item.title}</h3>
        <span className={ds.badge(cfg.color)}>{cfg.label}</span>
      </div>
      {d.description && <p className={cn(ds.textMuted, 'line-clamp-2 mb-2')}>{d.description}</p>}
      {d.type === 'Field' && (
        <div className="mt-2 space-y-1 text-sm">
          {d.acreage ? (
            <p className="flex items-center gap-1 text-gray-400">
              <Layers className="w-3 h-3" /> {d.acreage} acres - {d.soilType}
            </p>
          ) : null}
          {d.currentCrop ? (
            <p className="flex items-center gap-1 text-gray-400">
              <Sprout className="w-3 h-3" /> {d.currentCrop}
            </p>
          ) : null}
          {d.phLevel ? (
            <p className="flex items-center gap-1 text-gray-400">
              pH {d.phLevel} | N: {d.nitrogenPpm || '?'} ppm
            </p>
          ) : null}
          {d.location ? (
            <p className="flex items-center gap-1 text-gray-400">
              <MapPin className="w-3 h-3" /> {d.location}
            </p>
          ) : null}
        </div>
      )}
      {d.type === 'Crop' && (
        <div className="mt-2 space-y-1 text-sm">
          {d.variety && <p className="font-medium text-green-400">{d.variety}</p>}
          {d.fieldName && <p className="text-gray-400">Field: {d.fieldName}</p>}
          {d.plantDate && (
            <p className="flex items-center gap-1 text-gray-400">
              <Calendar className="w-3 h-3" /> Planted {d.plantDate}
            </p>
          )}
          {d.estimatedYield ? (
            <p className="flex items-center gap-1 text-gray-400">
              <TrendingUp className="w-3 h-3" /> Est. yield: {d.estimatedYield} {d.yieldUnit}
            </p>
          ) : null}
          {d.pestPressure ? (
            <p className="flex items-center gap-1 text-gray-400">
              <Bug className="w-3 h-3" /> Pest pressure: {d.pestPressure}
            </p>
          ) : null}
        </div>
      )}
      {d.type === 'Animal' && (
        <div className="mt-2 space-y-1 text-sm">
          <p className="font-medium">
            {d.species} - {d.breed}
          </p>
          <p className="text-gray-400">
            Head count: <span className="text-white font-bold">{d.headCount}</span>
          </p>
          {d.pasture && <p className="text-gray-400">Pasture: {d.pasture}</p>}
          {d.weightAvg ? (
            <p className="flex items-center gap-1 text-gray-400">
              <Scale className="w-3 h-3" /> Avg weight: {d.weightAvg} lbs
            </p>
          ) : null}
          {d.nextVetVisit && (
            <p className="flex items-center gap-1 text-gray-400">
              <Calendar className="w-3 h-3" /> Next vet: {d.nextVetVisit}
            </p>
          )}
        </div>
      )}
      {d.type === 'FarmEquipment' && (
        <div className="mt-2 space-y-1 text-sm">
          <p className="font-medium">
            {d.make} {d.model} ({d.year})
          </p>
          <p className="text-gray-400">
            {d.equipmentType} - {d.condition}
          </p>
          {d.hours ? (
            <p className="flex items-center gap-1 text-gray-400">
              <Clock className="w-3 h-3" /> {d.hours.toLocaleString()} hours
            </p>
          ) : null}
          {d.nextService && (
            <p className="flex items-center gap-1 text-gray-400">
              <Calendar className="w-3 h-3" /> Service due: {d.nextService}
            </p>
          )}
        </div>
      )}
      {d.type === 'WaterSystem' && (
        <div className="mt-2 space-y-1 text-sm">
          <p className="font-medium text-blue-400">{d.systemType}</p>
          {d.coverageAcres ? <p className="text-gray-400">{d.coverageAcres} acres coverage</p> : null}
          {d.flowRate ? (
            <p className="flex items-center gap-1 text-gray-400">
              <Droplets className="w-3 h-3" /> {d.flowRate} {d.flowUnit}
            </p>
          ) : null}
          {d.waterSource && <p className="text-gray-400">Source: {d.waterSource}</p>}
        </div>
      )}
      {d.type === 'Harvest' && (
        <div className="mt-2 space-y-1 text-sm">
          <p className="font-medium">
            {d.crop} from {d.field}
          </p>
          {d.quantity ? (
            <p className="text-gray-400">
              {d.quantity.toLocaleString()} {d.quantityUnit} - {d.quality}
            </p>
          ) : null}
          {d.pricePerUnit && d.quantity ? (
            <p className="text-green-400 font-bold">
              ${(d.quantity * d.pricePerUnit).toLocaleString()} total
            </p>
          ) : null}
          {d.buyer && <p className="text-gray-400">Buyer: {d.buyer}</p>}
        </div>
      )}
      {d.type === 'Certification' && (
        <div className="mt-2 space-y-1 text-sm">
          <p className="font-medium text-green-400">{d.certType}</p>
          {d.certBody && <p className="text-gray-400">Issued by: {d.certBody}</p>}
          {d.expiryDate && (
            <p
              className={cn(
                'flex items-center gap-1',
                new Date(d.expiryDate) < new Date() ? 'text-red-400' : 'text-gray-400',
              )}
            >
              <Calendar className="w-3 h-3" /> Expires: {d.expiryDate}
            </p>
          )}
          {d.certNumber && <p className={cn(ds.textMono, 'text-gray-400')}>#{d.certNumber}</p>}
        </div>
      )}
      <div className="flex items-center gap-2 mt-3 pt-3 border-t border-lattice-border">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
          className={cn(ds.btnSmall, 'text-gray-400 hover:text-white')}
        >
          <Edit2 className="w-3 h-3" /> Edit
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onAnalyze();
          }}
          className={cn(ds.btnSmall, 'text-neon-cyan hover:text-neon-cyan/80')}
        >
          <Zap className="w-3 h-3" /> Analyze
        </button>
        {d.type === 'Field' && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPlanCrop();
            }}
            className={cn(ds.btnSmall, 'text-emerald-400 hover:text-emerald-300')}
          >
            <Sprout className="w-3 h-3" /> Plan crop
          </button>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
          className={cn(ds.btnSmall, 'text-red-400 hover:text-red-300')}
        >
          <Trash2 className="w-3 h-3" /> Delete
        </button>
      </div>
    </div>
  );
}

function EditorModal({
  kind,
  artifactType,
  form,
  setField,
  editing,
  onClose,
  onSave,
  saveError,
}: {
  kind: RecordKind;
  artifactType: string;
  form: FormState;
  setField: <K extends keyof FormState>(key: K, value: FormState[K]) => void;
  editing: boolean;
  onClose: () => void;
  onSave: () => void;
  saveError?: string | null;
}) {
  return (
    <div
      className={ds.modalBackdrop}
      onClick={onClose}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div
        className={ds.modalContainer}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`${editing ? 'Edit' : 'New'} ${artifactType}`}
      >
        <div className={cn(ds.modalPanel, 'max-w-2xl max-h-[85vh] overflow-y-auto')}>
          <div className="flex items-center justify-between p-6 border-b border-lattice-border">
            <h2 className={ds.heading2}>
              {editing ? `Edit ${artifactType}` : `New ${artifactType}`}
            </h2>
            <button type="button" onClick={onClose} className={ds.btnGhost} aria-label="Close">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="p-6 space-y-4">
            <Field label="Name">
              <input
                value={form.name}
                onChange={(e) => setField('name', e.target.value)}
                className={ds.input}
                placeholder="Name..."
              />
            </Field>
            <Field label="Description">
              <textarea
                value={form.description}
                onChange={(e) => setField('description', e.target.value)}
                rows={2}
                className={ds.textarea}
              />
            </Field>
            <Field label="Status">
              <select
                value={form.status}
                onChange={(e) => setField('status', e.target.value as Status)}
                className={cn(ds.select, 'w-48')}
              >
                {Object.entries(STATUS_CONFIG).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </Field>

            {kind === 'fields' && (
              <div className={ds.grid3}>
                <Field label="Acreage">
                  <input type="number" value={form.acreage} onChange={(e) => setField('acreage', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Soil Type">
                  <select value={form.soilType} onChange={(e) => setField('soilType', e.target.value)} className={ds.select}>
                    {SOIL_TYPES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </Field>
                <Field label="pH Level">
                  <input type="number" step="0.1" min={3} max={10} value={form.phLevel} onChange={(e) => setField('phLevel', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Location (GPS)">
                  <input value={form.location} onChange={(e) => setField('location', e.target.value)} className={ds.input} placeholder="N40.82 W96.71" />
                </Field>
                <div className="col-span-2">
                  <Field label="Current Crop">
                    <input value={form.currentCrop} onChange={(e) => setField('currentCrop', e.target.value)} className={ds.input} />
                  </Field>
                </div>
              </div>
            )}

            {kind === 'crops' && (
              <div className={ds.grid2}>
                <Field label="Variety">
                  <input value={form.variety} onChange={(e) => setField('variety', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Field">
                  <input value={form.fieldName} onChange={(e) => setField('fieldName', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Plant Date">
                  <input type="date" value={form.plantDate} onChange={(e) => setField('plantDate', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Expected Harvest">
                  <input type="date" value={form.expectedHarvest} onChange={(e) => setField('expectedHarvest', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Estimated Yield">
                  <input type="number" value={form.estimatedYield} onChange={(e) => setField('estimatedYield', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Yield Unit">
                  <select value={form.yieldUnit} onChange={(e) => setField('yieldUnit', e.target.value)} className={ds.select}>
                    {['bu/ac', 'tons/ac', 'lbs/ac', 'cwt/ac'].map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </Field>
              </div>
            )}

            {kind === 'livestock' && (
              <div className={ds.grid2}>
                <Field label="Species">
                  <select value={form.species} onChange={(e) => setField('species', e.target.value)} className={ds.select}>
                    {SPECIES_LIST.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Breed">
                  <input value={form.breed} onChange={(e) => setField('breed', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Head Count">
                  <input type="number" value={form.headCount} onChange={(e) => setField('headCount', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Pasture">
                  <input value={form.pasture} onChange={(e) => setField('pasture', e.target.value)} className={ds.input} />
                </Field>
              </div>
            )}

            {kind === 'equipment' && (
              <div className={ds.grid3}>
                <Field label="Type">
                  <select value={form.equipmentType} onChange={(e) => setField('equipmentType', e.target.value)} className={ds.select}>
                    {EQUIPMENT_TYPES.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Make">
                  <input value={form.make} onChange={(e) => setField('make', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Model">
                  <input value={form.model} onChange={(e) => setField('model', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Year">
                  <input type="number" value={form.year} onChange={(e) => setField('year', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Hours">
                  <input type="number" value={form.hours} onChange={(e) => setField('hours', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Condition">
                  <select value={form.condition} onChange={(e) => setField('condition', e.target.value)} className={ds.select}>
                    {['Excellent', 'Good', 'Fair', 'Poor', 'Needs Repair'].map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </Field>
              </div>
            )}

            {kind === 'water' && (
              <div className={ds.grid2}>
                <Field label="System Type">
                  <select value={form.systemType} onChange={(e) => setField('systemType', e.target.value)} className={ds.select}>
                    {WATER_SYSTEMS.map((w) => (
                      <option key={w} value={w}>{w}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Coverage (acres)">
                  <input type="number" value={form.coverageAcres} onChange={(e) => setField('coverageAcres', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Flow Rate (gpm)">
                  <input type="number" value={form.flowRate} onChange={(e) => setField('flowRate', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Water Source">
                  <input value={form.waterSource} onChange={(e) => setField('waterSource', e.target.value)} className={ds.input} placeholder="Well, river, pond..." />
                </Field>
              </div>
            )}

            {kind === 'harvest' && (
              <div className={ds.grid2}>
                <Field label="Crop">
                  <input value={form.crop} onChange={(e) => setField('crop', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Field">
                  <input value={form.field} onChange={(e) => setField('field', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Harvest Date">
                  <input type="date" value={form.harvestDate} onChange={(e) => setField('harvestDate', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Quantity">
                  <input type="number" value={form.quantity} onChange={(e) => setField('quantity', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Quality">
                  <select value={form.quality} onChange={(e) => setField('quality', e.target.value)} className={ds.select}>
                    {QUALITY_GRADES.map((q) => (
                      <option key={q} value={q}>{q}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Price / Unit ($)">
                  <input type="number" step="0.01" value={form.pricePerUnit} onChange={(e) => setField('pricePerUnit', e.target.value)} className={ds.input} />
                </Field>
                <div className="col-span-2">
                  <Field label="Buyer">
                    <input value={form.buyer} onChange={(e) => setField('buyer', e.target.value)} className={ds.input} />
                  </Field>
                </div>
              </div>
            )}

            {kind === 'certs' && (
              <div className={ds.grid2}>
                <Field label="Certification Type">
                  <select value={form.certType} onChange={(e) => setField('certType', e.target.value)} className={ds.select}>
                    {CERT_TYPES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Certifying Body">
                  <input value={form.certBody} onChange={(e) => setField('certBody', e.target.value)} className={ds.input} />
                </Field>
                <Field label="Expiry Date">
                  <input type="date" value={form.expiryDate} onChange={(e) => setField('expiryDate', e.target.value)} className={ds.input} />
                </Field>
              </div>
            )}

            <Field label="Notes">
              <textarea
                value={form.notes}
                onChange={(e) => setField('notes', e.target.value)}
                rows={2}
                className={ds.textarea}
              />
            </Field>
          </div>
          {saveError && (
            <div role="alert" className="px-6 pt-4 text-sm text-red-400">
              {saveError}
            </div>
          )}
          <div className="flex items-center justify-end gap-3 p-6 border-t border-lattice-border">
            <button type="button" onClick={onClose} className={ds.btnSecondary}>
              Cancel
            </button>
            <button type="button" onClick={onSave} className={ds.btnPrimary}>
              <CheckCircle2 className="w-4 h-4" /> {editing ? 'Update' : 'Create'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  // The label is programmatically linked to its control (FIX-agriculture-009):
  // the child receives a generated id, the label points at it, and every
  // modal field's placeholder is raised from ds.input's gray-500 to
  // gray-400 so field text reads on the dark dialog surface.
  const rid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const id = `ag-field-${rid}`;
  const child = Children.only(children) as ReactElement<{ id?: string; className?: string }>;
  return (
    <div>
      <label className={ds.label} htmlFor={id}>{label}</label>
      {cloneElement(child, { id, className: cn(child.props.className, 'placeholder:text-gray-400') })}
    </div>
  );
}

export default RecordsPanel;
