/**
 * The bench stores one kind of row: a recipe DTU from POST /api/crafting/design,
 * read back by GET /api/crafting/recipes.
 *
 * output_subtype "piece" is an unknown subtype in recipe-validator.js. That
 * path has no skill gate and no invented ore list. Sword, bow, and staff
 * require levels a new bench does not have, so the first save must not
 * pretend to be one of those.
 */

export type BenchRecipe = { id: string; title: string };

/**
 * D1 — a bench piece is also a canonical lens artifact (domain "crafting",
 * created through POST /api/lens/crafting), joined to its recipe row by
 * data.recipeId. The artifact is the piece's platform identity: it is what
 * the shared Export reads (lens.list) and what publish acts on. A piece
 * without an artifactId predates D1 or its registration has not landed yet.
 */
export type BenchPiece = BenchRecipe & { artifactId?: string; published?: boolean; project?: PieceProject };

/**
 * FIX-crafting-004 — a piece is a project, not just a name (the Ravelry
 * shape: a project record with materials, steps, status and a photo).
 * The record lives in the recipe row's data.project, written by the
 * widened PATCH /api/crafting/recipes/:id; the bench reads it back from
 * the same recipes list it already pulls.
 */
export type PieceProjectStatus = 'planning' | 'in_progress' | 'paused' | 'finished';
export type PieceMaterial = { name: string; quantity: number; unitCost: number };
export type PieceStep = { label: string; done: boolean };
export type PieceProject = {
  status: PieceProjectStatus;
  photoUrl: string;
  notes: string;
  materials: PieceMaterial[];
  steps: PieceStep[];
};

export const PIECE_PROJECT_STATUSES: PieceProjectStatus[] = ['planning', 'in_progress', 'paused', 'finished'];

export function emptyProject(): PieceProject {
  return { status: 'planning', photoUrl: '', notes: '', materials: [], steps: [] };
}

function finiteNonNegative(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
}

/** Defensive read of a stored project record — a malformed row degrades
 *  to the empty project rather than breaking the bench. */
export function projectFromUnknown(v: unknown): PieceProject {
  const base = emptyProject();
  if (!v || typeof v !== 'object') return base;
  const p = v as Record<string, unknown>;
  const status = PIECE_PROJECT_STATUSES.includes(p.status as PieceProjectStatus)
    ? (p.status as PieceProjectStatus)
    : base.status;
  const materials: PieceMaterial[] = [];
  if (Array.isArray(p.materials)) {
    for (const m of p.materials) {
      if (!m || typeof m !== 'object') continue;
      const row = m as Record<string, unknown>;
      if (typeof row.name !== 'string' || !row.name.trim()) continue;
      materials.push({ name: row.name, quantity: finiteNonNegative(row.quantity), unitCost: finiteNonNegative(row.unitCost) });
    }
  }
  const steps: PieceStep[] = [];
  if (Array.isArray(p.steps)) {
    for (const s of p.steps) {
      if (!s || typeof s !== 'object') continue;
      const row = s as Record<string, unknown>;
      if (typeof row.label !== 'string' || !row.label.trim()) continue;
      steps.push({ label: row.label, done: row.done === true });
    }
  }
  return {
    status,
    photoUrl: typeof p.photoUrl === 'string' ? p.photoUrl : '',
    notes: typeof p.notes === 'string' ? p.notes : '',
    materials,
    steps,
  };
}

/** The project record each recipe row carries in its data, keyed by id. */
export function projectsFromRecipesList(data: unknown): Map<string, PieceProject> {
  const rows = (data as { recipes?: unknown } | null)?.recipes;
  const out = new Map<string, PieceProject>();
  if (!Array.isArray(rows)) return out;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = (row as { id?: unknown }).id;
    const project = (row as { data?: { project?: unknown } }).data?.project;
    if (typeof id === 'string' && id && project && typeof project === 'object') {
      out.set(id, projectFromUnknown(project));
    }
  }
  return out;
}

/** The bench's basic estimators, computed from the record itself:
 *  materials cost (Σ quantity × unitCost) and step progress. */
export function projectEstimates(project: PieceProject): { materialsCost: number; stepsDone: number; stepsTotal: number } {
  const materialsCost = project.materials.reduce((sum, m) => sum + m.quantity * m.unitCost, 0);
  const stepsDone = project.steps.filter((s) => s.done).length;
  return { materialsCost, stepsDone, stepsTotal: project.steps.length };
}

export type CanonicalArtifactRow = {
  id: string;
  recipeId: string;
  title: string;
  published: boolean;
  /** F7: the artifact's embedded name copies (data.name, data.spec.name,
   *  data.spec itself) — a rename must converge all of them, not just
   *  the title, or the exported artifact disagrees with the bench. */
  name?: string;
  specName?: string;
  spec?: unknown;
};

export function artifactsFromList(data: unknown): CanonicalArtifactRow[] {
  const rows = (data as { artifacts?: unknown } | null)?.artifacts;
  if (!Array.isArray(rows)) return [];
  const out: CanonicalArtifactRow[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = (row as { id?: unknown }).id;
    const title = (row as { title?: unknown }).title;
    const data = (row as { data?: { recipeId?: unknown; name?: unknown; spec?: unknown } }).data;
    const recipeId = data?.recipeId;
    const visibility = (row as { meta?: { visibility?: unknown } }).meta?.visibility;
    if (typeof id !== 'string' || !id) continue;
    if (typeof recipeId !== 'string' || !recipeId) continue;
    const spec = data?.spec && typeof data.spec === 'object' ? data.spec : undefined;
    const specName = (spec as { name?: unknown } | undefined)?.name;
    out.push({
      id,
      recipeId,
      title: typeof title === 'string' ? title : '',
      published: visibility === 'published',
      name: typeof data?.name === 'string' ? data.name : undefined,
      specName: typeof specName === 'string' ? specName : undefined,
      spec,
    });
  }
  return out;
}

/**
 * F7 — the body a rename sends to the canonical artifact. The lens
 * update shallow-merges `data`, so naming the copies converges them:
 * title, data.name, and (when the piece carries a spec) data.spec.name.
 * The spec sent is the piece's current spec with only its name moved —
 * the recipe row of record right after its PATCH, or the artifact's
 * own embedded copy when the row's spec is not at hand.
 */
export function pieceRenameBody(title: string, spec?: unknown): {
  title: string;
  data: Record<string, unknown>;
} {
  return {
    title,
    data: {
      name: title,
      ...(spec && typeof spec === 'object' ? { spec: { ...(spec as Record<string, unknown>), name: title } } : {}),
    },
  };
}

/** F7 — does this artifact's name (in any of its copies) lag the bench title? */
export function artifactNameLag(row: CanonicalArtifactRow, title: string): boolean {
  if (row.title !== title) return true;
  if (row.name !== undefined && row.name !== title) return true;
  if (row.specName !== undefined && row.specName !== title) return true;
  return false;
}

/**
 * F6's duplicate notice: the typed name (trimmed, case-insensitive)
 * already sits on the bench. The piece being edited does not count
 * against itself.
 */
export function isDuplicateName(name: string, pieces: BenchRecipe[], excludeId?: string): boolean {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return false;
  return pieces.some((p) => p.id !== excludeId && p.title.trim().toLowerCase() === wanted);
}

export function joinPieces(
  recipes: BenchRecipe[],
  artifacts: CanonicalArtifactRow[],
  projects?: Map<string, PieceProject>,
): BenchPiece[] {
  const byRecipe = new Map(artifacts.map((a) => [a.recipeId, a]));
  return recipes.map((r) => {
    const artifact = byRecipe.get(r.id);
    const project = projects?.get(r.id);
    return {
      ...r,
      ...(artifact ? { artifactId: artifact.id, published: artifact.published } : {}),
      ...(project ? { project } : {}),
    };
  });
}

export function pieceArtifactBody(piece: { id: string; title: string; spec?: unknown }): {
  type: string;
  title: string;
  data: Record<string, unknown>;
  meta: { tags: string[] };
} {
  return {
    type: 'recipe',
    title: piece.title,
    data: {
      recipeId: piece.id,
      name: piece.title,
      benchPiece: true,
      ...(piece.spec ? { spec: piece.spec } : {}),
    },
    meta: { tags: ['bench', 'recipe'] },
  };
}

/** The design spec each recipe row carries in its data, keyed by recipe id. */
export function specsFromRecipesList(data: unknown): Map<string, unknown> {
  const rows = (data as { recipes?: unknown } | null)?.recipes;
  const out = new Map<string, unknown>();
  if (!Array.isArray(rows)) return out;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = (row as { id?: unknown }).id;
    const spec = (row as { data?: { spec?: unknown } }).data?.spec;
    if (typeof id === 'string' && id && spec && typeof spec === 'object') out.set(id, spec);
  }
  return out;
}

export type PieceDesignInput = {
  /** The kind of thing being made. Defaults to 'piece' (no set kind). */
  outputSubtype?: string;
  /** Enchantments to apply. Only the names the server knows are kept. */
  enchantments?: string[];
  /** Free-text constraints for the piece (e.g. "must be one-handed"). */
  constraints?: string;
};

/**
 * Generation audit item 4 — the bench no longer builds a spec from the
 * name alone. The caller passes the full spec (kind, enchantments,
 * constraints) and pieceDesignBody carries it into the spec sent to
 * POST /api/crafting/design, so the recipe DTU holds a real design
 * instead of a deliberately unknown 'piece' with no materials.
 *
 * The one-arg call is unchanged: pieceDesignBody(name) still returns the
 * name-only 'piece' spec, so a new bench that picks no kind keeps the
 * no-skill-gate, no-invented-materials path the bench header documents.
 */
export const CRAFTING_OUTPUT_SUBTYPES = [
  'sword', 'bow', 'staff', 'shield', 'armor', 'potion', 'spell',
  'ability', 'building_plan', 'gadget', 'explosive',
] as const;

export const CRAFTING_ENCHANTMENTS = [
  'fire', 'ice', 'lightning', 'poison', 'healing', 'speed', 'strength', 'stealth',
] as const;

export function pieceDesignBody(name: string, opts: PieceDesignInput = {}): {
  name: string;
  spec: {
    name: string;
    output_type: string;
    output_subtype: string;
    enchantments?: string[];
    constraints?: string;
  };
} {
  const title = name.trim();
  const subtype = opts.outputSubtype && (CRAFTING_OUTPUT_SUBTYPES as readonly string[]).includes(opts.outputSubtype)
    ? opts.outputSubtype
    : 'piece';
  const enchantments = Array.isArray(opts.enchantments)
    ? opts.enchantments.filter((e) => (CRAFTING_ENCHANTMENTS as readonly string[]).includes(e))
    : [];
  const constraints = typeof opts.constraints === 'string' && opts.constraints.trim()
    ? opts.constraints.trim()
    : '';
  const spec: {
    name: string;
    output_type: string;
    output_subtype: string;
    enchantments?: string[];
    constraints?: string;
  } = { name: title, output_type: subtype, output_subtype: subtype };
  if (enchantments.length > 0) spec.enchantments = enchantments;
  if (constraints) spec.constraints = constraints;
  return { name: title, spec };
}

export function recipesFromList(data: unknown): BenchRecipe[] {
  const rows = (data as { recipes?: unknown } | null)?.recipes;
  if (!Array.isArray(rows)) return [];
  const out: BenchRecipe[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = (row as { id?: unknown }).id;
    const title = (row as { title?: unknown }).title;
    if (typeof id !== 'string' || !id) continue;
    if (typeof title !== 'string' || !title.trim()) continue;
    out.push({ id, title });
  }
  return out;
}

export function saveErrorFrom(err: unknown, fallback: string): string {
  const data = (err as { response?: { data?: { error?: unknown; errors?: unknown } } } | null)
    ?.response?.data;
  if (data && Array.isArray(data.errors)) {
    const lines = data.errors.filter((line): line is string => typeof line === 'string' && line.length > 0);
    if (lines.length) return lines.join(' ');
  }
  if (data && typeof data.error === 'string' && data.error) return data.error;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}
