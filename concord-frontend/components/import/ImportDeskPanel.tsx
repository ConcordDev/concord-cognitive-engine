'use client';

/**
 * Import desk — Universal drop + structured ETL + job history + row analysis.
 * Restore / parity / tooling live as sibling tabs on the thin page shell.
 */


import { useState, useCallback, useMemo } from 'react';
import { Upload, FileJson, Database, Check, AlertTriangle, Loader2, FileText, Archive, RefreshCw, Clock, CheckCircle2, Download, BarChart3, Map, Search, GitMerge } from 'lucide-react';
import { motion } from 'framer-motion';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { api, apiHelpers, lensRun } from '@/lib/api/client';
import { useUIStore } from '@/store/ui';
import { ErrorState } from '@/components/common/EmptyState';
import { UniversalImport } from '@/components/import/UniversalImport';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';

// Mirrors server/domains/importdomain.js `validateImport`'s actual return
// shape exactly (status is "pass"|"warning"|"fail"; errors are grouped per
// row, each with its own field-level error list — not a flat {row,field,
// message} triple).
interface ValidateImportResult {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  validationRate: number;
  status: 'pass' | 'warning' | 'fail';
  fieldSummary: { field: string; errorCount: number; errorRate: number }[];
  errors: { rowIndex: number; errors: { field: string; error: string; value: unknown }[] }[];
  errorsTruncated: boolean;
  totalErrorCount: number;
}

interface MapFieldsResult {
  mappingCount: number;
  mappings: { source: string; target: string; confidence: number; confidenceLabel: string }[];
  unmappedSources: string[];
  unmappedTargets: string[];
  // Already percentages (0-100), not 0-1 fractions — matches
  // server/domains/importdomain.js's `mapFields` return shape exactly.
  coverage: { sourcesCovered: number; targetsCovered: number };
  averageConfidence: number;
}

// Mirrors server/domains/importdomain.js `detectDuplicates` exactly.
// `deduplicationSavings` is already a percentage (0-100).
interface DetectDuplicatesResult {
  totalRows: number;
  duplicateGroupCount: number;
  duplicateRowCount: number;
  deduplicationSavings: number;
  keyFields: string[];
  duplicateGroups: { keyValues: Record<string, unknown>; count: number; rowIndices: number[]; firstOccurrence: number; duplicateIndices: number[] }[];
  fieldRepetition: { field: string; uniqueValues: number; uniquenessRatio: number; mostRepeatedCount: number }[];
}

// Mirrors server/domains/importdomain.js `transformPreview` exactly.
// `changeRate` is already a percentage (0-100).
interface TransformPreviewResult {
  totalRows: number;
  previewCount: number;
  preview: Record<string, unknown>[];
  transformsApplied: number;
  totalValueChanges: number;
  changeLog: { rowIndex: number; field: string; operation: string; before: unknown; after: unknown }[];
  fieldImpact: { field: string; changedRows: number; changeRate: number }[];
}

interface ImportJob {
  id: string;
  filename: string;
  type: 'dtus' | 'personas' | 'memories' | 'config' | 'full_backup';
  status: 'pending' | 'validating' | 'importing' | 'completed' | 'failed';
  progress: number;
  records_total: number;
  records_imported: number;
  records_skipped: number;
  records_failed: number;
  errors: string[];
  started_at: string;
  completed_at?: string;
}

interface ValidationResult {
  valid: boolean;
  type: string;
  record_count: number;
  warnings: string[];
  errors: string[];
  schema_version: string;
  compatible: boolean;
}

// Mirrors server/domains/importdomain.js `inferSchema`'s actual field
// shape — the column name key is `source` (not `name`), and `required`
// is already computed server-side (not just the inverse of `nullable`).
interface InferredField { source: string; inferredType: string; confidence: number; nullable: boolean; required: boolean; }
interface InferSchemaResult { fields: InferredField[]; rowCount: number; }

/**
 * Minimal CSV parser (header row + comma-separated values, double-quote
 * escaping for embedded commas/quotes). Not a full RFC-4180 implementation
 * — good enough for the common case, and honestly limited rather than
 * silently mis-parsing exotic CSVs.
 */
function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') { inQuotes = false; }
      else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  if (rows.length === 0) return [];
  const header = rows[0];
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

function parseImportFile(filename: string, text: string): Record<string, unknown>[] {
  if (filename.toLowerCase().endsWith('.json')) {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed?.rows)) return parsed.rows;
    if (Array.isArray(parsed?.dtus)) return parsed.dtus;
    throw new Error('JSON must be an array of records, or { rows: [...] }.');
  }
  return parseCsv(text);
}

export function ImportDeskPanel() {
  // Fetch import job history from the backend via lens data API
  const {
    items: importJobItems,
    isLoading: jobsLoading, isError: isError, error: error, refetch: refetch,
    create: createJob,
    update: updateJob,
    remove: removeJob,
  } = useLensData<ImportJob>('import', 'import-job', { seed: [] });

  // FIX-import-004: history is searchable — filter rows by filename.
  const [historyFilter, setHistoryFilter] = useState('');

  const importJobs: ImportJob[] = importJobItems.map(item => ({
    id: item.id,
    filename: item.data.filename ?? item.title,
    type: item.data.type ?? 'dtus',
    status: item.data.status ?? 'pending',
    progress: item.data.progress ?? 0,
    records_total: item.data.records_total ?? 0,
    records_imported: item.data.records_imported ?? 0,
    records_skipped: item.data.records_skipped ?? 0,
    records_failed: item.data.records_failed ?? 0,
    errors: item.data.errors ?? [],
    started_at: item.data.started_at ?? item.createdAt,
    completed_at: item.data.completed_at,
  } as ImportJob));

  const visibleJobs: ImportJob[] = historyFilter.trim()
    ? importJobs.filter((j) => j.filename.toLowerCase().includes(historyFilter.trim().toLowerCase()))
    : importJobs;

  const [importActionResult, setImportActionResult] = useState<{ action: string; data: unknown } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  // Real rows parsed from the uploaded CSV/JSON — the analysis macros
  // (validateImport/mapFields/detectDuplicates/transformPreview) operate
  // on THESE, never on an empty import-job artifact (see capability map:
  // the previous wiring called them against a job-history record with no
  // `rows`/`schema` field, so every click returned the handler's own
  // "no rows provided" instructional fallback).
  const [analysisRows, setAnalysisRows] = useState<Record<string, unknown>[]>([]);
  const [analysisSchema, setAnalysisSchema] = useState<Record<string, { type: string; required?: boolean }>>({});
  const [targetFieldsInput, setTargetFieldsInput] = useState('');
  const [keyFieldsInput, setKeyFieldsInput] = useState('');
  const [transformField, setTransformField] = useState('');
  const [transformOp, setTransformOp] = useState('trim');

  const analysisColumns = useMemo(() => (analysisRows.length > 0 ? Object.keys(analysisRows[0]) : []), [analysisRows]);

  const handleImportAction = useCallback(async (action: string) => {
    if (analysisRows.length === 0) return;
    // FIX-import-005: Map Fields with a blank 'Map to fields' input ran
    // anyway and rendered a silent '0 mapped' — the form now refuses
    // with the requirement stated, in the result area. (Dedup keys are
    // deliberately NOT guarded: blank there means 'all columns', as
    // its placeholder documents.)
    if (action === 'mapFields' && targetFieldsInput.split(',').map((s) => s.trim()).filter(Boolean).length === 0) {
      setImportActionResult({ action, data: { error: 'Enter at least one target field to map to (comma-separated).' } });
      return;
    }
    // FIX-import-005 leg (founder ruling, 2026-11-13): field names are
    // capped at 120 characters (the standing field-name limit, enforced
    // server-side as well). Refuse here first so the limit is named in
    // the result area instead of discovered from a failed run.
    if (action === 'mapFields' && targetFieldsInput.split(',').map((s) => s.trim()).filter(Boolean).some((f) => f.length > 120)) {
      setImportActionResult({ action, data: { error: 'Field names are limited to 120 characters — shorten the longest target field and retry.' } });
      return;
    }
    if (action === 'detectDuplicates' && keyFieldsInput.split(',').map((s) => s.trim()).filter(Boolean).some((f) => f.length > 120)) {
      setImportActionResult({ action, data: { error: 'Field names are limited to 120 characters — shorten the longest dedup key and retry.' } });
      return;
    }
    setActionBusy(true);
    try {
      let input: Record<string, unknown> = { rows: analysisRows };
      if (action === 'validateImport') {
        input = { rows: analysisRows, schema: analysisSchema };
      } else if (action === 'mapFields') {
        const targetFields = targetFieldsInput.split(',').map((s) => s.trim()).filter(Boolean);
        input = { sourceFields: analysisColumns, targetFields };
      } else if (action === 'detectDuplicates') {
        const keyFields = keyFieldsInput.split(',').map((s) => s.trim()).filter(Boolean);
        input = { rows: analysisRows, keyFields, fuzzy: true };
      } else if (action === 'transformPreview') {
        input = { rows: analysisRows, transforms: transformField ? [{ field: transformField, operation: transformOp }] : [], previewCount: 5 };
      }
      const r = await lensRun('import', action, input);
      if (r.data.ok) setImportActionResult({ action, data: r.data.result });
      else setImportActionResult({ action, data: { error: r.data.error || 'Action failed' } });
    } catch (e) {
      setImportActionResult({ action, data: { error: e instanceof Error ? e.message : 'Action failed' } });
    } finally {
      setActionBusy(false);
    }
  }, [analysisRows, analysisSchema, analysisColumns, targetFieldsInput, keyFieldsInput, transformField, transformOp]);

  const [dragActive, setDragActive] = useState(false);
  const [validationResult, setValidationResult] = useState<ValidationResult | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [importMode, setImportMode] = useState<'merge' | 'replace' | 'skip_existing'>('merge');
  const [validating, setValidating] = useState(false);

  // Airbyte / Stitch idiom: m/r/s pick mode.
  const [importing, setImporting] = useState(false);

  const validateFile = useCallback(async (file: File) => {
    setValidating(true);
    setValidationResult(null);
    setAnalysisRows([]);
    setAnalysisSchema({});
    setImportActionResult(null);
    try {
      const text = await file.text();
      const kind = file.name.toLowerCase();
      const structured = kind.endsWith('.json') || kind.endsWith('.jsonl') || kind.endsWith('.csv');
      let rows: Record<string, unknown>[] = [];
      let parseError: string | null = null;
      if (structured && !text.trim()) parseError = 'The file is empty.';
      else {
        try { rows = parseImportFile(file.name, text); }
        catch (e) { parseError = e instanceof Error ? e.message : 'Could not parse the file.'; }
      }
      if (parseError || (structured && rows.length === 0)) {
        setValidationResult({
          valid: false,
          type: 'tabular',
          record_count: 0,
          warnings: [],
          errors: [parseError || 'JSON must be an array of records, or { rows: [...] }.'],
          schema_version: 'n/a',
          compatible: false,
        });
        return;
      }

      if (rows.length > 0) {
        // Real path: CSV or a row-shaped JSON array. Infer a schema, then
        // validate every row against it — both real macros
        // (server/domains/importdomain.js), not a guess dressed up as one.
        const schemaR = await lensRun<InferSchemaResult>('import', 'inferSchema', { rows });
        const fields = schemaR.data.ok ? (schemaR.data.result?.fields || []) : [];
        const schema: Record<string, { type: string; required?: boolean }> = {};
        for (const f of fields) schema[f.source] = { type: f.inferredType, required: f.required };

        const validateR = await lensRun<ValidateImportResult>('import', 'validateImport', { rows, schema });
        if (!validateR.data.ok || !validateR.data.result) throw new Error(validateR.data.error || 'Validation failed.');
        const v = validateR.data.result;

        setAnalysisRows(rows);
        setAnalysisSchema(schema);
        setValidationResult({
          valid: v.status !== 'fail',
          type: 'tabular',
          record_count: v.totalRows,
          warnings: v.status === 'warning' ? [`${v.invalidRows} of ${v.totalRows} rows have issues (${v.validationRate}% valid).`] : [],
          errors: (v.errors || []).slice(0, 5).map((e) =>
            `Row ${e.rowIndex}: ${(e.errors || []).map((sub) => `${sub.field} — ${sub.error}`).join('; ')}`
          ),
          schema_version: `${fields.length} inferred fields`,
          compatible: v.status !== 'fail',
        });
      } else {
        // Not row-shaped (e.g. a .zip backup or freeform JSON) — the
        // validateImport/mapFields/etc. tools don't apply to this file;
        // fall back to a generic ingest-queue restore honestly, without
        // fabricating a row count or schema for content that has neither.
        setValidationResult({
          valid: true,
          type: 'freeform',
          record_count: 0,
          warnings: ['Not a row-shaped CSV/JSON file — the schema/dedup/mapping tools below need one. This file will be queued as a single freeform ingest item.'],
          errors: [],
          schema_version: 'n/a',
          compatible: true,
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Validation request failed';
      setValidationResult({
        valid: false,
        type: 'unknown',
        record_count: 0,
        warnings: [],
        errors: [message],
        schema_version: 'unknown',
        compatible: false,
      });
    } finally {
      setValidating(false);
    }
  }, []);

  const handleDrag = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const file = e.dataTransfer.files[0];
      setSelectedFile(file);
      validateFile(file);
    }
  }, [validateFile]);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setSelectedFile(file);
      validateFile(file);
    }
  };

  const [dupWarning, setDupWarning] = useState<string | null>(null);
  const [dupWarnedKey, setDupWarnedKey] = useState<string | null>(null);
  const startImport = async () => {
    if (!selectedFile || !validationResult) return;

    // FIX-import-003: re-importing a file that already completed created a
    // duplicate job with no warning. Same filename + same record count in
    // the completed history now stops for an explicit confirmation first.
    const fileKey = `${selectedFile.name}|${validationResult.record_count}`;
    if (dupWarnedKey !== fileKey) {
      const prior = importJobs.find(j => j.filename === selectedFile.name && j.status === 'completed' && j.records_total === validationResult.record_count);
      if (prior) {
        setDupWarning(`"${selectedFile.name}" was already imported (${prior.records_imported} records). Import it again?`);
        setDupWarnedKey(fileKey);
        return;
      }
    }
    setDupWarning(null);
    setImporting(true);
    try {
      const fileText = await selectedFile.text();

      // Queue the import via the ingest queue API
      const response = await apiHelpers.ingest.queue({
        text: fileText,
        title: selectedFile.name,
        tags: ['import', validationResult.type, importMode],
        declaredSourceType: `import-${validationResult.type}`,
      });

      const respData = response.data;

      // Record the import job in lens data for history tracking
      await createJob({
        title: selectedFile.name,
        data: {
          filename: selectedFile.name,
          type: validationResult.type,
          status: respData?.status === 'completed' ? 'completed' : 'importing',
          progress: respData?.status === 'completed' ? 100 : 0,
          records_total: validationResult.record_count,
          records_imported: respData?.imported || 0,
          records_skipped: 0,
          records_failed: 0,
          errors: [],
          started_at: new Date().toISOString(),
          completed_at: respData?.status === 'completed' ? new Date().toISOString() : undefined,
          import_mode: importMode,
          queue_id: respData?.id || respData?.queueId,
        } as unknown as Partial<ImportJob>,
        meta: { tags: ['import', validationResult.type], status: 'active' },
      });

      setSelectedFile(null);
      setValidationResult(null);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Import failed';
      // Still record the failed job in history
      await createJob({
        title: selectedFile.name,
        data: {
          filename: selectedFile.name,
          type: validationResult.type,
          status: 'failed',
          progress: 0,
          records_total: validationResult.record_count,
          records_imported: 0,
          records_skipped: 0,
          records_failed: validationResult.record_count,
          errors: [message],
          started_at: new Date().toISOString(),
          completed_at: new Date().toISOString(),
        } as unknown as Partial<ImportJob>,
        meta: { tags: ['import', 'failed'], status: 'failed' },
      });
    } finally {
      setImporting(false);
    }
  };

  const handleQuickImport = async (action: 'restore' | 'full_restore' | 'template') => {
    setImporting(true);
    try {
      const prompts: Record<string, { text: string; title: string; sourceType: string }> = {
        restore: { text: 'restore-from-backup', title: 'Backup Restore', sourceType: 'backup-restore' },
        full_restore: { text: 'full-system-restore', title: 'Full System Restore', sourceType: 'full-restore' },
        template: { text: 'import-template', title: 'Template Import', sourceType: 'template-import' },
      };
      const p = prompts[action];
      await apiHelpers.ingest.manual({
        text: p.text,
        title: p.title,
        declaredSourceType: p.sourceType,
        tags: ['import', action],
      });
      await createJob({
        title: p.title,
        data: {
          filename: p.title,
          type: 'full_backup',
          status: 'importing',
          progress: 0,
          records_total: 0,
          records_imported: 0,
          records_skipped: 0,
          records_failed: 0,
          errors: [],
          started_at: new Date().toISOString(),
        } as unknown as Partial<ImportJob>,
        meta: { tags: ['import', action], status: 'active' },
      });
    } catch (e) {
      console.error('Import job creation failed:', e);
      useUIStore.getState().addToast({ type: 'error', message: 'Import job creation failed' });
    } finally {
      setImporting(false);
    }
  };

  const handleExportSubstrate = async () => {
    setImporting(true);
    try {
      const response = await api.get('/api/substrate/export', { responseType: 'arraybuffer' });
      const blob = new Blob([response.data], { type: 'application/gzip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `substrate-export-${new Date().toISOString().slice(0, 10)}.gz`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) { console.error('[Import] Failed to export substrate:', e); useUIStore.getState().addToast({ type: 'error', message: 'Failed to export substrate' }); }
    finally { setImporting(false); }
  };

  const handleImportSubstrate = async (file: File) => {
    setImporting(true);
    try {
      const buffer = await file.arrayBuffer();
      await api.post('/api/substrate/import', buffer, { headers: { 'Content-Type': 'application/gzip' } }).then(r => r.data);
      await createJob({
        title: file.name,
        data: {
          filename: file.name,
          type: 'full_backup',
          status: 'completed',
          progress: 100,
          records_total: 1,
          records_imported: 1,
          records_skipped: 0,
          records_failed: 0,
          errors: [],
          started_at: new Date().toISOString(),
          completed_at: new Date().toISOString(),
        } as unknown as Partial<ImportJob>,
        meta: { tags: ['import', 'substrate'], status: 'completed' },
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Substrate import failed';
      await createJob({
        title: file.name,
        data: {
          filename: file.name,
          type: 'full_backup',
          status: 'failed',
          progress: 0,
          records_total: 0,
          records_imported: 0,
          records_skipped: 0,
          records_failed: 1,
          errors: [message],
          started_at: new Date().toISOString(),
          completed_at: new Date().toISOString(),
        } as unknown as Partial<ImportJob>,
        meta: { tags: ['import', 'substrate', 'failed'], status: 'failed' },
      });
    } finally { setImporting(false); }
  };

  const getStatusColor = (status: ImportJob['status']) => {
    switch (status) {
      case 'completed': return 'text-neon-green';
      case 'failed': return 'text-red-400';
      case 'importing': return 'text-neon-blue';
      case 'validating': return 'text-yellow-400';
      default: return 'text-void-400';
    }
  };

  const getStatusIcon = (status: ImportJob['status']) => {
    switch (status) {
      case 'completed': return <Check className="w-4 h-4" />;
      case 'failed': return <AlertTriangle className="w-4 h-4" />;
      case 'importing':
      case 'validating':
        return <Loader2 className="w-4 h-4 animate-spin" />;
      default: return <FileJson className="w-4 h-4" />;
    }
  };

  const getTypeIcon = (type: ImportJob['type']) => {
    switch (type) {
      case 'dtus': return <FileText className="w-4 h-4" />;
      case 'full_backup': return <Archive className="w-4 h-4" />;
      default: return <Database className="w-4 h-4" />;
    }
  };


  if (isError) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <ErrorState error={error?.message} onRetry={refetch} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0 * 0.05 }} className="panel p-3 flex items-center gap-3">
          <Upload className="w-5 h-5 text-neon-blue" />
          <div>
            <p className="text-lg font-bold">{importJobs.length}</p>
            <p className="text-xs text-gray-400">Total Imports</p>
          </div>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1 * 0.05 }} className="panel p-3 flex items-center gap-3">
          <Clock className="w-5 h-5 text-neon-yellow" />
          <div>
            <p className="text-lg font-bold">{importJobs.filter(j => j.status === 'pending' || j.status === 'importing' || j.status === 'validating').length}</p>
            <p className="text-xs text-gray-400">Pending</p>
          </div>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 2 * 0.05 }} className="panel p-3 flex items-center gap-3">
          <AlertTriangle className="w-5 h-5 text-red-400" />
          <div>
            <p className="text-lg font-bold">{importJobs.filter(j => j.status === 'failed').length}</p>
            <p className="text-xs text-gray-400">Failed</p>
          </div>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 3 * 0.05 }} className="panel p-3 flex items-center gap-3">
          <CheckCircle2 className="w-5 h-5 text-neon-green" />
          <div>
            <p className="text-lg font-bold">{importJobs.filter(j => j.status === 'completed').length}</p>
            <p className="text-xs text-gray-400">Completed</p>
          </div>
        </motion.div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Universal Import — Drop any file */}
        <div className="space-y-4">
          <UniversalImport
            onImported={async (result) => {
              // Record the import in lens history
              await createJob({
                title: result.filename,
                data: {
                  filename: result.filename,
                  type: result.category as ImportJob['type'],
                  status: 'completed',
                  progress: 100,
                  records_total: 1,
                  records_imported: 1,
                  records_skipped: 0,
                  records_failed: 0,
                  errors: [],
                  started_at: new Date().toISOString(),
                  completed_at: new Date().toISOString(),
                } as unknown as Partial<ImportJob>,
                meta: { tags: ['import', result.category], status: 'completed' },
              });
            }}
          />

          {/* Legacy structured import (JSON/JSONL/ZIP backups) */}
          <div className="lens-card">
            <h2 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
              <FileJson className="w-4 h-4 text-neon-blue" />
              Structured Data Import
            </h2>
            <p className="text-void-500 text-xs mb-3">
              For Concord backups, JSON/JSONL data files, and ZIP archives.
            </p>
            {/* The whole box is the label: a click or tap anywhere opens the picker. */}
            <div role="region" aria-label="Structured data import: drop backup or data files here, or browse to choose one">
            <label
              className={`block border-2 border-dashed rounded-lg p-4 text-center transition-colors focus-within:ring-2 focus-within:ring-neon-blue ${
                validating ? 'cursor-wait' : 'cursor-pointer'
              } ${
                dragActive
                  ? 'border-neon-blue bg-neon-blue/10'
                  : 'border-void-600 hover:border-void-500 hover:bg-white/[0.02]'
              }`}
              onDragEnter={handleDrag}
              onDragLeave={handleDrag}
              onDragOver={handleDrag}
              onDrop={handleDrop}
              data-testid="import-structured-drop"
            >
              {validating ? (
                <Loader2 className="w-8 h-8 mx-auto mb-2 text-neon-blue animate-spin" aria-hidden />
              ) : (
                <Upload className={`w-8 h-8 mx-auto mb-2 ${dragActive ? 'text-neon-blue' : 'text-void-500'}`} aria-hidden />
              )}
              <span className="block text-void-400 text-sm mb-2">
                {validating ? 'Validating...' : 'Drop backup or data files here, or click anywhere in this box to choose one'}
              </span>
              <span className="btn-secondary inline-block text-xs">Browse</span>
              <input
                type="file"
                aria-label="Choose a backup or data file"
                className="sr-only"
                accept=".json,.jsonl,.csv,.zip"
                onChange={handleFileSelect}
                disabled={validating}
              />
            </label>
            </div>

            {/* Validation Result */}
            {validationResult && selectedFile && (
              <div className="mt-3 p-3 bg-void-800 rounded-lg text-sm">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-white font-medium truncate">{selectedFile.name}</span>
                  {validationResult.valid ? (
                    <span className="text-neon-green text-xs flex items-center gap-1">
                      <Check className="w-3 h-3" /> Valid
                    </span>
                  ) : (
                    <span className="text-red-400 text-xs flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" /> Invalid
                    </span>
                  )}
                </div>
                <div className="flex gap-2 mb-2">
                  {(['merge', 'replace', 'skip_existing'] as const).map(mode => (
                    <button
                      key={mode}
                      onClick={() => setImportMode(mode)}
                      className={`px-2 py-0.5 rounded text-xs capitalize ${
                        importMode === mode
                          ? 'bg-neon-blue text-white'
                          : 'bg-void-700 text-void-300 hover:bg-void-600'
                      }`}
                    >
                      {mode.replace('_', ' ')}
                    </button>
                  ))}
                </div>
                {[...validationResult.errors, ...validationResult.warnings].map((line, i) => (
                  <p key={i} className={`mb-2 text-xs ${i < validationResult.errors.length ? 'text-red-300' : 'text-amber-300'}`}>{line}</p>
                ))}
                {dupWarning && (
                  <p role="alert" className="mb-2 flex items-start gap-1.5 text-[11px] text-amber-300">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {dupWarning}
                  </p>
                )}
                <button
                  onClick={startImport}
                  disabled={!validationResult.valid || importing}
                  className="btn-primary w-full flex items-center justify-center gap-1 text-xs py-1.5 focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  {importing && <Loader2 className="w-3 h-3 animate-spin" />}
                  {importing ? 'Importing...' : dupWarning ? 'Import anyway' : 'Import'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Import Options */}
        <div className="lens-card">
          <h2 className="text-lg font-semibold text-white mb-4 flex items-center gap-2">
            <Database className="w-5 h-5 text-neon-purple" />
            Quick Import
          </h2>

          <div className="space-y-3">
            <button
              onClick={() => handleQuickImport('restore')}
              disabled={importing}
              className="w-full p-4 bg-void-800 rounded-lg hover:bg-void-700 transition-colors text-left disabled:opacity-50"
            >
              <div className="flex items-center gap-3">
                <RefreshCw className={`w-8 h-8 text-neon-blue ${importing ? 'animate-spin' : ''}`} />
                <div>
                  <p className="text-white font-medium">Restore from Backup</p>
                  <p className="text-void-400 text-sm">Load from automatic backup point</p>
                </div>
              </div>
            </button>

            <button
              onClick={() => handleQuickImport('full_restore')}
              disabled={importing}
              className="w-full p-4 bg-void-800 rounded-lg hover:bg-void-700 transition-colors text-left disabled:opacity-50"
            >
              <div className="flex items-center gap-3">
                <Archive className="w-8 h-8 text-neon-purple" />
                <div>
                  <p className="text-white font-medium">Full System Restore</p>
                  <p className="text-void-400 text-sm">Restore entire system from archive</p>
                </div>
              </div>
            </button>

            <button
              onClick={() => handleQuickImport('template')}
              disabled={importing}
              className="w-full p-4 bg-void-800 rounded-lg hover:bg-void-700 transition-colors text-left disabled:opacity-50"
            >
              <div className="flex items-center gap-3">
                <FileText className="w-8 h-8 text-neon-green" />
                <div>
                  <p className="text-white font-medium">Import Template</p>
                  <p className="text-void-400 text-sm">Load preconfigured templates</p>
                </div>
              </div>
            </button>

            <button
              onClick={handleExportSubstrate}
              disabled={importing}
              className="w-full p-4 bg-void-800 rounded-lg hover:bg-void-700 transition-colors text-left disabled:opacity-50"
            >
              <div className="flex items-center gap-3">
                <Download className="w-8 h-8 text-neon-cyan" />
                <div>
                  <p className="text-white font-medium">Export Substrate</p>
                  <p className="text-void-400 text-sm">Download full substrate as compressed archive</p>
                </div>
              </div>
            </button>

            <label className="w-full p-4 bg-void-800 rounded-lg hover:bg-void-700 transition-colors text-left disabled:opacity-50 cursor-pointer block">
              <div className="flex items-center gap-3">
                <Upload className="w-8 h-8 text-neon-yellow" />
                <div>
                  <p className="text-white font-medium">Import Substrate</p>
                  <p className="text-void-400 text-sm">Restore from a substrate archive (.gz)</p>
                </div>
              </div>
              <input
                type="file"
                aria-label="Choose a substrate archive to import"
                className="block w-full text-xs text-zinc-300 file:mr-2 file:rounded file:border file:border-zinc-700 file:bg-zinc-800 file:px-2 file:py-1 file:text-xs file:text-zinc-100"
                accept=".gz,.gzip"
                disabled={importing}
                onChange={(e) => {
                  if (e.target.files?.[0]) handleImportSubstrate(e.target.files[0]);
                }}
              />
            </label>
          </div>

          {/* Supported Formats */}
          <div className="mt-6 p-4 bg-void-800 rounded-lg">
            <h3 className="text-white font-medium mb-3">Supported Formats</h3>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div className="flex items-center gap-2 text-void-300">
                <Check className="w-4 h-4 text-neon-green" /> Audio (MP3, WAV, FLAC...)
              </div>
              <div className="flex items-center gap-2 text-void-300">
                <Check className="w-4 h-4 text-neon-green" /> Images (PNG, JPG, SVG...)
              </div>
              <div className="flex items-center gap-2 text-void-300">
                <Check className="w-4 h-4 text-neon-green" /> Video (MP4, WebM, MOV...)
              </div>
              <div className="flex items-center gap-2 text-void-300">
                <Check className="w-4 h-4 text-neon-green" /> Documents (PDF, TXT, MD...)
              </div>
              <div className="flex items-center gap-2 text-void-300">
                <Check className="w-4 h-4 text-neon-green" /> Data (JSON, CSV, XML...)
              </div>
              <div className="flex items-center gap-2 text-void-300">
                <Check className="w-4 h-4 text-neon-green" /> Code (JS, Python, Rust...)
              </div>
              <div className="flex items-center gap-2 text-void-300">
                <Check className="w-4 h-4 text-neon-green" /> Backups (JSON, ZIP)
              </div>
              <div className="flex items-center gap-2 text-void-300">
                <Check className="w-4 h-4 text-neon-green" /> Anything else
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Import History */}
      <div className="lens-card mt-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h2 className="text-lg font-semibold text-white flex items-center gap-2">
            <FileJson className="w-5 h-5 text-neon-green" />
            Import History
          </h2>
          <input
            value={historyFilter}
            onChange={(e) => setHistoryFilter(e.target.value)}
            placeholder="Filter history by filename…"
            aria-label="Filter import history by filename"
            className="bg-void-800 border border-void-700 rounded-lg px-3 py-1.5 text-sm text-white placeholder:text-void-500 w-64"
          />
        </div>

        {jobsLoading ? (
          <div className="flex items-center justify-center p-8 text-void-400">
            <Loader2 className="w-6 h-6 animate-spin mr-2" />
            Loading import history...
          </div>
        ) : importJobs.length === 0 ? (
          <div className="text-center p-8 text-void-500">
            No import jobs yet. Upload a file or use quick import to get started.
          </div>
        ) : visibleJobs.length === 0 ? (
          <div className="text-center p-8 text-void-500">
            No import jobs match “{historyFilter}”.
          </div>
        ) : (
          <div className="space-y-3">
            {visibleJobs.map((job, index) => (
              <motion.div key={job.id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.05 }} className="p-4 bg-void-800 rounded-lg">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-3">
                    {getTypeIcon(job.type)}
                    <div>
                      <p className="text-white font-medium">{job.filename}</p>
                      <p className="text-void-400 text-sm capitalize">{job.type.replace('_', ' ')}</p>
                    </div>
                  </div>
                  <div className={`flex items-center gap-2 ${getStatusColor(job.status)}`}>
                    {getStatusIcon(job.status)}
                    <span className="capitalize">{job.status}</span>
                  </div>
                </div>

                {/* Progress Bar */}
                {(job.status === 'importing' || job.status === 'validating') && (
                  <div className="mb-2">
                    <div className="h-2 bg-void-700 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-neon-blue transition-all duration-300"
                        style={{ width: `${job.progress}%` }}
                      />
                    </div>
                    <p className="text-void-400 text-sm mt-1">{job.progress}% complete</p>
                  </div>
                )}

                {/* Stats */}
                <div className="grid grid-cols-4 gap-4 text-sm mt-2">
                  <div>
                    <span className="text-void-400">Total:</span>
                    <span className="text-white ml-2">{job.records_total.toLocaleString()}</span>
                  </div>
                  <div>
                    <span className="text-void-400">Imported:</span>
                    <span className="text-neon-green ml-2">{job.records_imported.toLocaleString()}</span>
                  </div>
                  <div>
                    <span className="text-void-400">Skipped:</span>
                    <span className="text-yellow-400 ml-2">{job.records_skipped}</span>
                  </div>
                  <div>
                    <span className="text-void-400">Failed:</span>
                    <span className="text-red-400 ml-2">{job.records_failed}</span>
                  </div>
                </div>

                {job.errors.length > 0 && (
                  <div className="mt-2 p-2 bg-red-900/20 rounded text-red-400 text-sm">
                    {job.errors.map((error, i) => (
                      <p key={i}>* {error}</p>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between mt-2">
                  <p className="text-void-500 text-xs">
                    Started: {new Date(job.started_at).toLocaleString()}
                    {job.completed_at && ` | Completed: ${new Date(job.completed_at).toLocaleString()}`}
                  </p>
                  <span className="flex items-center gap-2">
                    {(job.status === 'importing' || job.status === 'pending') && (
                      <button
                        onClick={() => updateJob(job.id, { data: { ...job, status: 'completed', progress: 100, completed_at: new Date().toISOString() } as unknown as Record<string, unknown> })}
                        className="text-xs px-2 py-1 bg-neon-green/10 text-neon-green rounded hover:bg-neon-green/20 transition-colors"
                      >
                        Mark Complete
                      </button>
                    )}
                    <StickyDeleteConfirm
                      onConfirm={() => { void removeJob(job.id); }}
                      armLabel="Delete"
                      confirmLabel={`Delete "${job.filename}"?`}
                      armAriaLabel={`Delete import job ${job.filename} from history`}
                      confirmAriaLabel={`Confirm delete import job ${job.filename}`}
                    />
                  </span>
                </div>
              </motion.div>
            ))}
          </div>
        )}
      </div>

      {/* AI Import Actions Panel — operates on the rows parsed from the
          "Structured Data Import" upload above, not a fake artifact. */}
      <div className="panel p-4 space-y-4">
        <h2 className="font-semibold flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-neon-blue" />
          Row Analysis Actions
        </h2>
        {analysisRows.length === 0 ? (
          <p className="text-xs text-gray-400">Upload a CSV or row-shaped JSON file above to unlock schema validation, field mapping, duplicate detection, and transform preview on the real parsed rows.</p>
        ) : (
          <p className="text-xs text-gray-400">{analysisRows.length} rows parsed from {selectedFile?.name} · columns: {analysisColumns.join(', ')}</p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <label className="flex items-center gap-2">
            <span className="text-gray-400 w-24 shrink-0">Map to fields</span>
            <input value={targetFieldsInput} onChange={(e) => setTargetFieldsInput(e.target.value)} placeholder="title, tags, summary…" className="input-lattice flex-1 text-xs" disabled={analysisRows.length === 0} />
          </label>
          <label className="flex items-center gap-2">
            <span className="text-gray-400 w-24 shrink-0">Dedup keys</span>
            <input value={keyFieldsInput} onChange={(e) => setKeyFieldsInput(e.target.value)} placeholder="empty = all columns" className="input-lattice flex-1 text-xs" disabled={analysisRows.length === 0} />
          </label>
          <label className="flex items-center gap-2">
            <span className="text-gray-400 w-24 shrink-0">Transform field</span>
            <select value={transformField} onChange={(e) => setTransformField(e.target.value)} className="input-lattice flex-1 text-xs" disabled={analysisRows.length === 0}>
              <option value="">select column…</option>
              {analysisColumns.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="text-gray-400 w-24 shrink-0">Operation</span>
            <select value={transformOp} onChange={(e) => setTransformOp(e.target.value)} className="input-lattice flex-1 text-xs" disabled={analysisRows.length === 0}>
              {['trim', 'lowercase', 'uppercase', 'toNumber', 'toDate', 'truncate'].map((op) => <option key={op} value={op}>{op}</option>)}
            </select>
          </label>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[
            { action: 'validateImport', label: 'Validate Import', icon: CheckCircle2, color: 'text-neon-green' },
            { action: 'mapFields', label: 'Map Fields', icon: Map, color: 'text-neon-cyan' },
            { action: 'detectDuplicates', label: 'Detect Duplicates', icon: Search, color: 'text-yellow-400' },
            { action: 'transformPreview', label: 'Transform Preview', icon: GitMerge, color: 'text-neon-purple' },
          ].map(({ action, label, icon: Icon, color }) => (
            <button
              key={action}
              onClick={() => handleImportAction(action)}
              disabled={actionBusy || analysisRows.length === 0}
              className="flex items-center gap-2 px-4 py-3 bg-lattice-surface border border-lattice-border rounded-lg text-sm font-medium text-white hover:border-neon-blue/40 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {actionBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Icon className={`w-4 h-4 ${color}`} />
              )}
              {label}
            </button>
          ))}
        </div>

        {importActionResult && !actionBusy && (() => {
          if (importActionResult.action === 'validateImport') {
            const d = importActionResult.data as ValidateImportResult;
            return (
              <div className="space-y-3 pt-2 border-t border-lattice-border">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-neon-green">Validation Results</h3>
                  <span className={`text-xs px-2 py-1 rounded font-medium ${d.status === 'pass' ? 'bg-neon-green/20 text-neon-green' : d.status === 'warning' ? 'bg-yellow-400/20 text-yellow-400' : 'bg-red-400/20 text-red-400'}`}>
                    {d.status}
                  </span>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {[
                    { label: 'Total Rows', value: (d.totalRows || 0).toLocaleString(), color: 'text-gray-300' },
                    { label: 'Valid', value: (d.validRows || 0).toLocaleString(), color: 'text-neon-green' },
                    { label: 'Invalid', value: (d.invalidRows || 0).toLocaleString(), color: 'text-red-400' },
                    { label: 'Rate', value: `${(d.validationRate || 0).toFixed(1)}%`, color: 'text-neon-cyan' },
                  ].map(s => (
                    <div key={s.label} className="lens-card text-center">
                      <p className={`text-lg font-bold ${s.color}`}>{s.value}</p>
                      <p className="text-xs text-gray-400">{s.label}</p>
                    </div>
                  ))}
                </div>
                <div className="h-2 bg-lattice-deep rounded-full overflow-hidden">
                  <div className="h-full bg-neon-green rounded-full" style={{ width: `${d.validationRate || 0}%` }} />
                </div>
                {(d.errors || []).slice(0, 3).map((rowErr, i) => (
                  <p key={i} className="text-xs text-red-400">
                    Row {rowErr.rowIndex}: {rowErr.errors.map((e) => `${e.field} — ${e.error}`).join('; ')}
                  </p>
                ))}
                {d.totalErrorCount > 3 && <p className="text-xs text-gray-400">+{d.totalErrorCount - 3} more errors</p>}
              </div>
            );
          }
          if (importActionResult.action === 'mapFields') {
            const d = importActionResult.data as MapFieldsResult & { error?: string };
            if (d.error) {
              return (
                <div className="pt-2 border-t border-lattice-border">
                  <p role="alert" className="text-xs text-red-400">{d.error}</p>
                </div>
              );
            }
            return (
              <div className="space-y-3 pt-2 border-t border-lattice-border">
                <h3 className="text-sm font-semibold text-neon-cyan">Field Mappings — {d.mappingCount} mapped</h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="lens-card text-center">
                    <p className="text-lg font-bold text-neon-cyan">{(d.coverage?.sourcesCovered ?? 0).toFixed(1)}%</p>
                    <p className="text-xs text-gray-400">Coverage</p>
                  </div>
                  <div className="lens-card text-center">
                    <p className="text-lg font-bold text-neon-green">{((d.averageConfidence || 0) * 100).toFixed(1)}%</p>
                    <p className="text-xs text-gray-400">Avg Confidence</p>
                  </div>
                  <div className="lens-card text-center">
                    <p className="text-lg font-bold text-yellow-400">{(d.unmappedSources || []).length}</p>
                    <p className="text-xs text-gray-400">Unmapped</p>
                  </div>
                </div>
                <div className="space-y-2 max-h-40 overflow-y-auto">
                  {(d.mappings || []).map((m, i) => (
                    <div key={i} className="flex items-center justify-between text-xs">
                      <span className="text-gray-300">{m.source}</span>
                      <span className="text-gray-400">→</span>
                      <span className="text-neon-cyan">{m.target}</span>
                      <span className={`px-1.5 py-0.5 rounded text-xs ${m.confidence > 0.8 ? 'bg-neon-green/10 text-neon-green' : m.confidence > 0.5 ? 'bg-yellow-400/10 text-yellow-400' : 'bg-red-400/10 text-red-400'}`}>
                        {m.confidenceLabel}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          }
          if (importActionResult.action === 'detectDuplicates') {
            const d = importActionResult.data as DetectDuplicatesResult;
            return (
              <div className="space-y-3 pt-2 border-t border-lattice-border">
                <h3 className="text-sm font-semibold text-yellow-400">Duplicate Detection</h3>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {[
                    { label: 'Total Rows', value: (d.totalRows || 0).toLocaleString(), color: 'text-gray-300' },
                    { label: 'Dup Groups', value: (d.duplicateGroupCount || 0).toString(), color: 'text-yellow-400' },
                    { label: 'Dup Rows', value: (d.duplicateRowCount || 0).toLocaleString(), color: 'text-red-400' },
                    { label: 'Savings', value: `${(d.deduplicationSavings || 0).toFixed(1)}%`, color: 'text-neon-green' },
                  ].map(s => (
                    <div key={s.label} className="lens-card text-center">
                      <p className={`text-lg font-bold ${s.color}`}>{s.value}</p>
                      <p className="text-xs text-gray-400">{s.label}</p>
                    </div>
                  ))}
                </div>
                {(d.keyFields || []).length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    <span className="text-xs text-gray-400 mr-1">Key fields:</span>
                    {d.keyFields.map((f, i) => (
                      <span key={i} className="text-xs px-2 py-0.5 bg-yellow-400/10 text-yellow-400 rounded">{f}</span>
                    ))}
                  </div>
                )}
                {(d.fieldRepetition || []).slice(0, 3).map((fr, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs" title={`${fr.uniqueValues} unique values, most-repeated value seen ${fr.mostRepeatedCount}x`}>
                    <span className="text-gray-400 w-24 truncate">{fr.field}</span>
                    <div className="flex-1 h-1.5 bg-lattice-deep rounded-full overflow-hidden">
                      <div className="h-full bg-yellow-400 rounded-full" style={{ width: `${fr.uniquenessRatio}%` }} />
                    </div>
                    <span className="text-gray-400">{fr.uniquenessRatio.toFixed(1)}% unique</span>
                  </div>
                ))}
              </div>
            );
          }
          if (importActionResult.action === 'transformPreview') {
            const d = importActionResult.data as TransformPreviewResult;
            return (
              <div className="space-y-3 pt-2 border-t border-lattice-border">
                <h3 className="text-sm font-semibold text-neon-purple">Transform Preview</h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="lens-card text-center">
                    <p className="text-lg font-bold text-neon-purple">{d.transformsApplied || 0}</p>
                    <p className="text-xs text-gray-400">Transforms Applied</p>
                  </div>
                  <div className="lens-card text-center">
                    <p className="text-lg font-bold text-neon-cyan">{d.totalValueChanges || 0}</p>
                    <p className="text-xs text-gray-400">Value Changes</p>
                  </div>
                  <div className="lens-card text-center">
                    <p className="text-lg font-bold text-gray-300">{d.previewCount || 0}</p>
                    <p className="text-xs text-gray-400">Preview Rows</p>
                  </div>
                </div>
                {(d.fieldImpact || []).slice(0, 4).map((fi, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs">
                    <span className="text-gray-400 w-28 truncate">{fi.field}</span>
                    <div className="flex-1 h-1.5 bg-lattice-deep rounded-full overflow-hidden">
                      <div className="h-full bg-neon-purple rounded-full" style={{ width: `${fi.changeRate}%` }} />
                    </div>
                    <span className="text-gray-400">{fi.changedRows} changes</span>
                  </div>
                ))}
              </div>
            );
          }
          return null;
        })()}
      </div>

    </div>
  );
}
