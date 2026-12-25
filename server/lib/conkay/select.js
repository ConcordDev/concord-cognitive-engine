// server/lib/conkay/select.js
//
// solver.select — the fidelity router (SX-XC-01, ConKay solver catalogue).
//
// A catalogue solver is one id with several fidelity tiers: an in-process
// fast path at a low tier, the full numerical tier above it, an
// engine-backed tier (SXE-00) at the top. The registry holds one entry
// per (solver, tier); this router decides which tier serves a request:
//
//   - The highest AVAILABLE tier at or below the requested tier serves.
//     A tier is available when it needs no engine, or its engine is
//     present on this host (SXE-00 manifest + binary resolution).
//   - Serving below the requested tier is always labelled: the envelope
//     carries the tier actually used and screening: true. There is no
//     quiet downgrade.
//   - When the requested (top) tier is engine-blocked but a lower tier
//     can serve, the result follows the registry's own convention: the
//     status stays NOT_COMPUTED with reason engine_unavailable:<id>,
//     and the labelled fast path's outputs ride beside it.
//   - When every tier in range needs an absent engine, the answer is
//     NOT_COMPUTED engine_unavailable:<id> with no outputs — never a
//     fallback number labelled as the engine tier's result.
//   - Nothing serves above the requested tier, and an unknown solver
//     is NOT_COMPUTED solver_unknown:<id>.
//
// Every pre-existing registry solver is implicitly a tier at its
// declared fidelity with no engine, so the router covers the whole
// registry from day one; catalogue solvers register their extra tiers
// explicitly with registerTier.

import { getSolver, listSolvers, envelope } from "./physics/registry.js";
import { getEngine, listEngines, remoteEngines, resolveEngineBinary, runEngine } from "./engines/index.js";

const TIERS = new Map(); // solverId -> Map(tier -> entry)

export function registerTier(entry) {
  for (const k of ["solverId", "tier", "run"]) {
    if (entry[k] == null) throw new Error(`tier ${entry.solverId || "?"}: ${k} required`);
  }
  if (![0, 1, 2, 3, 4].includes(entry.tier)) {
    throw new Error(`tier ${entry.solverId}: tier must be 0-4`);
  }
  if (!TIERS.has(entry.solverId)) TIERS.set(entry.solverId, new Map());
  TIERS.get(entry.solverId).set(entry.tier, Object.freeze({ ...entry }));
  return entry.solverId;
}

export function _clearTiers() {
  TIERS.clear();
  engineTiersDeclared = false; // declared engine tiers re-register on next read
}

function engineAvailable(engineId, env, tierEntry) {
  if (!engineId) return true;
  // A declared-but-unwired tier is unavailable even on a host where the
  // binary exists: availability means "can actually serve", and a
  // tier with no runEngine binding cannot. It stays NOT_COMPUTED
  // engine_unavailable:<id> until the binding is wired.
  if (tierEntry && tierEntry.wired === false) return false;
  const entry = getEngine(engineId);
  if (!entry) return false; // unmanifested kernel: presence is not probed, never claimed
  return resolveEngineBinary(entry, env) != null;
}

/** Manifest engine availability on this host, counted at source. */
export function engineAvailability(env = process.env) {
  const engines = listEngines();
  const present = engines.filter((e) => resolveEngineBinary(e, env) != null);
  return {
    total: engines.length,
    present: present.length,
    absent: engines.length - present.length,
    presentIds: present.map((e) => e.id),
    note: present.length === 0
      ? `0/${engines.length} manifest engine binaries present on this host: every engine tier is NOT_COMPUTED engine_unavailable:<id>; route around it with the in-process/screening tier or a chain check, and label the engine result not computed — never claim it.`
      : `${present.length}/${engines.length} manifest engine binaries present (${present.map((e) => e.id).join(", ")}); absent engines' tiers are NOT_COMPUTED engine_unavailable:<id> — route around them, never claim their results.`,
  };
}

/** Of these engines, the ones that could run now: installed here, or on the compute machine set up for them. */
export async function reachableEngines(ids, { env = process.env, remote = remoteEngines } = {}) {
  const here = (id) => { const e = getEngine(id); return Boolean(e && resolveEngineBinary(e, env)); };
  const away = ids.every(here) ? new Set() : (await remote(env)).engines;
  return ids.filter((id) => here(id) || away.has(id));
}

/** Does this engine pass its own reference case right now, wherever it runs? */
export async function engineIsWell(id, { run = runEngine, env = process.env } = {}) {
  const e = getEngine(id);
  if (!e) return { ok: false, reason: `engine_unavailable:${id}` };
  const r = await run(id, e.healthOp, {}, { env });
  return r.status === "PASS" ? { ok: true } : { ok: false, reason: r.reason || `engine_failed:${id}` };
}

/** All tiers known for a solver: explicit tiers + its registry entry. */
export function tiersFor(solverId) {
  declareEngineTiers();
  const tiers = new Map();
  const reg = getSolver(solverId);
  if (reg) {
    tiers.set(reg.fidelity, {
      solverId,
      tier: reg.fidelity,
      engineId: null,
      run: reg.run,
      version: reg.version,
      domain: reg.domain,
      domains: reg.domains,
      method: reg.method,
      reference: reg.reference || null,
      screening: reg.screening != null ? Boolean(reg.screening) : reg.fidelity <= 1,
      source: "registry",
    });
  }
  for (const [tier, entry] of TIERS.get(solverId) || []) {
    tiers.set(tier, { ...entry, source: "tier" });
  }
  return [...tiers.values()].sort((a, b) => a.tier - b.tier);
}

export function listTieredSolvers(env = process.env) {
  const ids = new Set([...listSolvers().map((s) => s.id), ...TIERS.keys()]);
  return [...ids].map((id) => {
    const tiers = tiersFor(id).map((t) => ({
      tier: t.tier,
      engineId: t.engineId || null,
      engineDependent: Boolean(t.engineId),
      available: engineAvailable(t.engineId, env, t),
      ...(t.engineId ? {
        wired: t.wired !== false,
        manifested: Boolean(getEngine(t.engineId)),
        ...(t.basis ? { basis: t.basis } : {}),
        ...(!engineAvailable(t.engineId, env, t) ? { reason: `engine_unavailable:${t.engineId}` } : {}),
      } : {}),
    }));
    return { id, tiers, engineDependent: tiers.some((t) => t.engineDependent) };
  });
}

/**
 * Resolve which tier serves (solverId, wantedTier). Pure decision, no
 * run — the shape the walker and the list surfaces inspect.
 */
export function selectTier(solverId, wantedTier, env = process.env) {
  const tiers = tiersFor(solverId);
  if (tiers.length === 0) {
    return { status: "NOT_COMPUTED", reason: `solver_unknown:${solverId}` };
  }
  const inRange = tiers.filter((t) => t.tier <= wantedTier);
  if (inRange.length === 0) {
    return { status: "NOT_COMPUTED", reason: `tier_unavailable:${solverId}:L${wantedTier}` };
  }
  const available = inRange.filter((t) => engineAvailable(t.engineId, env, t));
  const top = inRange[inRange.length - 1];
  if (available.length === 0) {
    return { status: "NOT_COMPUTED", reason: `engine_unavailable:${top.engineId}`, blockedTier: top.tier };
  }
  const served = available[available.length - 1];
  const topBlocked = top.tier !== served.tier && !engineAvailable(top.engineId, env, top);
  return {
    status: "OK",
    served,
    requestedTier: wantedTier,
    screening: served.tier < wantedTier ? true : Boolean(served.screening),
    ...(topBlocked
      ? { topTierBlocked: { tier: top.tier, reason: `engine_unavailable:${top.engineId}` } }
      : {}),
  };
}

/**
 * Select and run. Returns the registry envelope for the served tier.
 * When the requested tier is engine-blocked and a fast path served,
 * the envelope's status stays NOT_COMPUTED (engine_unavailable:<id>)
 * with the fast path's labelled outputs beside it — the catalogue's
 * reference case, in the registry's own convention.
 */
export async function runSelected(solverId, ctx, target, opts = {}) {
  const wantedTier = opts.tier ?? 4;
  const sel = selectTier(solverId, wantedTier, opts.env ?? process.env);
  const started = Date.now();
  const solverView = (t) => ({
    id: solverId,
    version: t?.version || "0",
    domain: t?.domain || "unknown",
    domains: t?.domains,
    fidelity: t ? t.tier : wantedTier,
    method: t?.method || "solver.select",
    reference: t?.reference || null,
    screening: sel.screening ?? (t ? Boolean(t.screening) : undefined),
  });
  if (sel.status !== "OK") {
    const raw = { notComputed: sel.reason, inputs: ctx?.inputs || {} };
    return envelope(solverView(null), target, raw, {
      runtimeMs: Date.now() - started,
      revision: opts.revision,
      supplied: opts.supplied,
      ignored: opts.ignored,
    });
  }
  let raw;
  try { raw = await sel.served.run(ctx, target); }
  catch (e) { raw = { notComputed: `solver_error:${e.message}`, inputs: ctx?.inputs || {} }; }
  const runtimeMs = Date.now() - started;
  if (sel.topTierBlocked) {
    const blockedRaw = {
      ...raw,
      notComputed: sel.topTierBlocked.reason,
      warnings: [
        ...(raw.warnings || []),
        `top tier L${sel.topTierBlocked.tier} unavailable (${sel.topTierBlocked.reason}); ` +
          `served L${sel.served.tier} as a labelled screening fast path`,
      ],
    };
    return envelope(solverView(sel.served), target, blockedRaw, {
      runtimeMs, revision: opts.revision, supplied: opts.supplied, ignored: opts.ignored,
    });
  }
  return envelope(solverView(sel.served), target, raw, {
    runtimeMs, revision: opts.revision, supplied: opts.supplied, ignored: opts.ignored,
  });
}

// ── declared engine tiers ────────────────────────────────────────────
//
// The inventory found 79 manifest engines, 0 binaries on this host, and
// 0 formally engine-dependent solver tiers: the catalogue could not
// tell the planner which solvers ride an engine, so an engine result
// could be planned as if it were in-process. The tiers below are
// declared from the solvers' own descriptors (method/regime naming
// the engine), in two relations:
//
//   registry-tier: the registry run IS the engine/kernel run (graph
//     kernel queue or recorded engine run). Declaring the tier at the
//     registry fidelity makes select/catalogue availability honest:
//     absent binary (or unmanifested kernel) => NOT_COMPUTED
//     engine_unavailable:<id>, no outputs. The graph path is
//     unchanged — DesignEngine calls the registry run directly and
//     the solver's own kernel-pending/not-computed reasons stand.
//   above-js-tier: an in-process tier serves below, and the engine
//     class above it is refused by name in run() today. Declared at
//     L4, wired: false (no runEngine binding yet), so asking for the
//     top tier returns NOT_COMPUTED engine_unavailable:<id> with the
//     labelled screening fast path beside it — the planner routes
//     around it instead of claiming the engine result.
//
// Per-target engine classes (a target/method inside an otherwise
// in-process solver) are NOT whole-solver tiers; they already refuse
// in run() as requires_engine_tier:* and are listed as named
// exceptions in ENGINE_TIER_EXCEPTIONS so the catalogue can surface
// them without inventing a fidelity for them.

export const ENGINE_TIERS = Object.freeze([
  // registry-tier, manifest engines
  { solverId: "fea.solid3d", tier: 3, engineId: "calculix", relation: "registry-tier", wired: true,
    basis: "method: gmsh tet mesh + CalculiX ccx C3D10 linear static solve" },
  { solverId: "aero.cfd", tier: 4, engineId: "openfoam", relation: "registry-tier", wired: true,
    basis: "method: recorded OpenFOAM run (foamRun incompressibleFluid, k-omega SST)" },
  { solverId: "em.fdtd", tier: 3, engineId: "meep", relation: "registry-tier", wired: true,
    basis: "method: MIT Meep FDTD layer stack" },
  { solverId: "em.magnetostatic", tier: 3, engineId: "fenicsx", relation: "registry-tier", wired: true,
    basis: "method: FEniCSx (dolfinx) finite elements + gmsh" },
  // registry-tier, unmanifested kernels (no SXE-00 manifest entry:
  // presence is not probed and never claimed in the select view; the
  // graph kernel-queue path may still compute where the kernel is
  // installed, under the solver's own reasons)
  { solverId: "chem.equilibrium", tier: 3, engineId: "cantera", relation: "registry-tier", wired: true,
    basis: "method: Cantera chemical equilibrium (Gibbs minimization); cantera manifested (engines/entries/cantera.js); availability probed per host" },
  { solverId: "chem.ignition", tier: 3, engineId: "cantera", relation: "registry-tier", wired: true,
    basis: "method: Cantera homogeneous ignition reactor; cantera manifested (engines/entries/cantera.js); availability probed per host" },
  { solverId: "chem.flameSpeed", tier: 3, engineId: "cantera", relation: "registry-tier", wired: true,
    basis: "method: Cantera FreeFlame laminar flame speed; cantera manifested (engines/entries/cantera.js); availability probed per host" },
  { solverId: "aero.lbm", tier: 4, engineId: "openlb", relation: "registry-tier", wired: true,
    basis: "method: recorded OpenLB run (D3Q19); openlb has no manifest entry" },
  { solverId: "cad.solid-check", tier: 3, engineId: "occ", relation: "registry-tier", wired: true,
    basis: "method: OpenCascade B-rep solid measurement; occ manifested (engines/entries/opencascade.js); availability probed per host" },
  { solverId: "cad.body", tier: 2, engineId: "occ", relation: "registry-tier", wired: true,
    basis: "method: OpenCascade (OCP) B-spline loft body; occ manifested (engines/entries/opencascade.js); availability probed per host" },
  { solverId: "cad.show-solid", tier: 1, engineId: "occ", relation: "registry-tier", wired: true,
    basis: "method: OpenCascade booleans on the cad.body STEP; occ manifested (engines/entries/opencascade.js); availability probed per host" },
  { solverId: "package.tub-fit", tier: 2, engineId: "occ", relation: "registry-tier", wired: true,
    basis: "method: OpenCascade classification + BRepExtrema distance; occ manifested (engines/entries/opencascade.js); availability probed per host" },
  { solverId: "drawing.ga", tier: 1, engineId: "occ", relation: "registry-tier", wired: true,
    basis: "method: OpenCascade HLR hidden-line projection; occ manifested (engines/entries/opencascade.js); availability probed per host" },
  // above-js-tier, declared unwired: asking for L4 is NOT_COMPUTED
  // engine_unavailable:petsc with the JS tier labelled beside it
  { solverId: "math.linsolve", tier: 4, engineId: "petsc", relation: "above-js-tier", wired: false,
    basis: "method/regime: QR / sparse direct / Krylov via the LAPACK-PETSc engine; JS tier is dense LU/Cholesky (n <= 128)" },
  { solverId: "math.eigen", tier: 4, engineId: "petsc", relation: "above-js-tier", wired: false,
    basis: "method: non-symmetric full spectrum is LAPACK DGEEV (petsc/SLEPc eigen op); JS tier is symmetric Jacobi + dominant pair" },
]);

/** Per-target engine classes: refused in run(), not whole-solver tiers. */
export const ENGINE_TIER_EXCEPTIONS = Object.freeze([
  { solverId: "math.symbolic", engine: "sympy", scope: "solve/limit/series/dsolve/laplace/fourier/matrices targets" },
  { solverId: "math.roots", engine: "minpack", scope: "Newton-Krylov / trust-region general systems" },
  { solverId: "math.quadrature", engine: "gsl", scope: "QUADPACK cubature/QMC class" },
  { solverId: "math.dae", engine: "sundials", scope: "general index reduction / IDA" },
  { solverId: "math.logic-sat", engine: "z3", scope: "smt target (theories beyond propositional)" },
  { solverId: "math.transforms", engine: "fftw/pywavelets", scope: "arbitrary-length FFT / wavelet families beyond Haar" },
  { solverId: "math.special", engine: "gsl", scope: "Bessel Y/K and out-of-envelope arguments" },
  { solverId: "math.geometry-comp", engine: "occ", scope: "boolean target (polygon booleans)" },
  { solverId: "math.pde-fem", engine: "fenicsx", scope: "general weak forms / adaptivity / MPI (registry L4 JS Poisson tier serves below; no tier above L4 to declare)" },
  { solverId: "cosim.fmi", engine: "sxe-15", scope: "fmu target (real FMU import/coupling)" },
  { solverId: "surrogate.build", engine: "sxe-01", scope: "engine target / engine-scale GP-DMD" },
  { solverId: "uq.propagate", engine: "sxe-22", scope: "engine target (propagation around an arbitrary solver)" },
  { solverId: "design.optimize-loop", engine: "sxe-21", scope: "engine target / adjoint + arbitrary chain objectives" },
  { solverId: "multiphysics.couple", engine: "sxe-11", scope: "precice/engine targets (full preCICE coupling)" },
  { solverId: "verify.mms", engine: "sxe-02", scope: "symbolic-source/engine targets" },
  { solverId: "math.tensor-continuum", engine: "sxe-02", scope: "symbolic target" },
]);

let engineTiersDeclared = false;

/** Register the declared engine tiers (idempotent). */
export function declareEngineTiers() {
  if (engineTiersDeclared) return ENGINE_TIERS.length;
  engineTiersDeclared = true;
  for (const t of ENGINE_TIERS) {
    registerTier({
      solverId: t.solverId, tier: t.tier, engineId: t.engineId,
      wired: t.wired, basis: t.basis, relation: t.relation,
      version: "declared", domain: getSolver(t.solverId)?.domain || "engine",
      method: t.basis, screening: false,
      run: t.relation === "registry-tier"
        ? (ctx, target) => {
            const reg = getSolver(t.solverId);
            if (!reg) return { notComputed: `solver_unknown:${t.solverId}`, inputs: ctx?.inputs || {} };
            return reg.run(ctx, target);
          }
        : () => ({ notComputed: `engine_unavailable:${t.engineId} (declared tier, no runEngine binding wired yet)`, inputs: {} }),
    });
  }
  return ENGINE_TIERS.length;
}

declareEngineTiers();
