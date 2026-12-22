// Whole-household export and import: one JSON file the household owns. People, chores, meals,
// events, bills, contacts, pets and the house jobs list. Import skips anything already there
// (same type and same title), so running it twice changes nothing.
export const EXPORT_FORMAT = 'concord-household';
export const EXPORT_VERSION = 1;
export const EXPORT_TYPES = ['FamilyMember', 'Pet', 'Chore', 'MealPlan', 'CalendarEvent', 'BudgetEntry', 'EmergencyContact', 'MaintenanceItem'] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];

export interface ExportRecord { title: string; data: Record<string, unknown>; status?: string }
export interface HouseJobRecord { task: string; area?: string; dueDate?: string; intervalDays?: number; season?: string; notes?: string; lastDone?: string }
export interface HouseholdExport {
  format: typeof EXPORT_FORMAT; version: number; exportedAt: string;
  records: Record<ExportType, ExportRecord[]>;
  houseJobs: HouseJobRecord[];
}

interface Item { title: string; data: unknown; meta?: { status?: string } }

export function buildHouseholdExport(
  byType: Partial<Record<ExportType, Item[]>>, houseJobs: HouseJobRecord[], now: Date = new Date(),
): HouseholdExport {
  const records = {} as Record<ExportType, ExportRecord[]>;
  for (const t of EXPORT_TYPES) {
    records[t] = (byType[t] || []).map((i) => ({ title: i.title, data: { ...((i.data as Record<string, unknown>) || {}) }, status: i.meta?.status }));
  }
  return {
    format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: now.toISOString(), records,
    houseJobs: houseJobs.map((j) => ({ task: j.task, area: j.area, dueDate: j.dueDate, intervalDays: j.intervalDays, season: j.season, notes: j.notes, lastDone: j.lastDone })),
  };
}

export function parseHouseholdExport(text: string): { ok: true; value: HouseholdExport } | { ok: false; error: string } {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: 'That file is not valid JSON.' }; }
  const r = raw as Partial<HouseholdExport> | null;
  if (!r || r.format !== EXPORT_FORMAT) return { ok: false, error: 'That is not a Concord household export.' };
  if (typeof r.version !== 'number' || r.version > EXPORT_VERSION) return { ok: false, error: 'That export is from a newer version than this app reads.' };
  const records = {} as Record<ExportType, ExportRecord[]>;
  for (const t of EXPORT_TYPES) {
    const list = (r.records as Record<string, unknown> | undefined)?.[t];
    records[t] = Array.isArray(list)
      ? list.filter((x): x is ExportRecord => !!x && typeof (x as ExportRecord).title === 'string' && typeof (x as ExportRecord).data === 'object')
      : [];
  }
  const houseJobs = Array.isArray(r.houseJobs) ? r.houseJobs.filter((j) => j && typeof j.task === 'string') : [];
  return { ok: true, value: { format: EXPORT_FORMAT, version: r.version, exportedAt: String(r.exportedAt || ''), records, houseJobs } };
}

/** What an import would add: everything whose (type, title) is not already in the household. */
export function planImport(
  file: HouseholdExport, existing: Partial<Record<ExportType, { title: string }[]>>,
): { toCreate: { type: ExportType; record: ExportRecord }[]; skipped: number } {
  const toCreate: { type: ExportType; record: ExportRecord }[] = [];
  let skipped = 0;
  for (const t of EXPORT_TYPES) {
    const have = new Set((existing[t] || []).map((i) => i.title.trim().toLowerCase()));
    for (const rec of file.records[t]) {
      const key = rec.title.trim().toLowerCase();
      if (have.has(key)) { skipped += 1; continue; }
      have.add(key);
      toCreate.push({ type: t, record: rec });
    }
  }
  return { toCreate, skipped };
}
