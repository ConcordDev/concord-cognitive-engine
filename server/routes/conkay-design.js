// server/routes/conkay-design.js
// POST /api/conkay/design — free-text NLP → intent → runFEA + partMesh → mesh arrays.
// POST /api/conkay/design-glb — free-text → archetype keyword → evo-asset generate → resolve URL.
// Auth required. Deterministic; no LLM; no fake FEA / no fabricated GLB.

import { Router } from 'express';
import {
  solveDesignText,
  feaUtilToColor,
} from '../lib/conkay/nlp-design-intent.js';
import {
  generateValidatedAsset,
  registerGeneratedAsset,
} from '../lib/asset-gen/generate-asset.js';
import { resolveCurrentBest, promoteVersion } from '../lib/evo-asset/registry.js';
import { runAgentSolverTool, CONKAY_SOLVER_TOOL } from '../lib/conkay/nextgen/agent-tool.js';
import { saveMaterial, listMaterials, deleteMaterial } from '../lib/conkay/build/my-materials.js';
import { buildFromBrief, saveBuild, loadBuild, listBuilds, editBuild, openBuild, buildStepFile, sizeSavedBuild, uncertaintyForSavedBuild, makePackForBuild, measurementsForBuild, measureBuild, correctBuild } from '../lib/conkay/build/index.js';
import { recordKayTurn, receiptIdsFromReport } from '../lib/conkay/nextgen/kay-turn.js';
import { ensureConkayState, getGlb } from '../lib/conkay/durable/state-store.js';
import { dragEdit } from '../lib/conkay/build/drag.js';
import { ensureOvernightWorker } from '../lib/conkay/build/overnight.js';

const ARCHETYPES = Object.freeze(['sword', 'spear', 'staff', 'mace', 'shield']);
// Accept compound FE prompts like "longsword" / "warhammer→mace" without forcing
// users to type the bare archetype token (common ConKay cockpit asks).
const ARCHETYPE_RE = /\b(longsword|shortsword|greatsword|sword|spear|quarterstaff|staff|warhammer|mace|roundshield|shield)\b/i;
const ARCHETYPE_ALIAS = Object.freeze({
  longsword: 'sword', shortsword: 'sword', greatsword: 'sword',
  quarterstaff: 'staff', warhammer: 'mace', roundshield: 'shield',
});

/** Fail-closed archetype parse from free text (keywords only — not full CAD NLP). */
export function parseArchetypeFromText(text) {
  const raw = String(text || '').trim();
  if (!raw) return { ok: false, error: 'empty_text', code: 'EMPTY' };
  const m = raw.match(ARCHETYPE_RE);
  if (!m) {
    return {
      ok: false,
      error: `no_archetype_keyword — need one of: ${ARCHETYPES.join(', ')}`,
      code: 'NO_ARCHETYPE',
    };
  }
  const token = m[1].toLowerCase();
  const archetype = ARCHETYPE_ALIAS[token] || token;
  return { ok: true, archetype, text: raw };
}

/** Known-robust seed params so FEA converges quickly (mirrors e2e macro test). */
function seedParamsForArchetype(archetype) {
  if (archetype === 'sword' || archetype === 'spear') {
    return { bladeBaseThickness: 0.012 };
  }
  return {};
}

function absoluteGlbUrl(req, relativeUrl) {
  // Prefer same-origin absolute for Unity WebGL on :3000 (Next rewrites /api/*).
  const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const xfHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  if (xfProto && xfHost) return `${xfProto}://${xfHost}${relativeUrl}`;
  const host = String(req.headers.host || '127.0.0.1:5050');
  const proto = req.secure || xfProto === 'https' ? 'https' : 'http';
  // When called directly on :5050, still return a :3000 absolute if Referer/Origin is frontend —
  // Unity iframe lives on the frontend origin and same-origin fetch needs :3000.
  const originHdr = String(req.headers.origin || '');
  const referer = String(req.headers.referer || '');
  if (originHdr.startsWith('http://127.0.0.1:3000') || originHdr.startsWith('http://localhost:3000')) {
    return `${originHdr.replace(/\/$/, '')}${relativeUrl}`;
  }
  if (referer.includes('127.0.0.1:3000') || referer.includes('localhost:3000')) {
    const base = referer.includes('localhost:3000') ? 'http://localhost:3000' : 'http://127.0.0.1:3000';
    return `${base}${relativeUrl}`;
  }
  return `${proto}://${host}${relativeUrl}`;
}

export default function createConkayDesignRouter({ requireAuth, db, state = null }) {
  const router = Router();
  const auth = requireAuth;
  // Overnight invention runs resume from their saved cursor after a
  // restart; the worker yields between versions and respects
  // CONCORD_AI_INTENSITY=off. It never throws into boot.
  try { if (db) ensureOvernightWorker(db); } catch { /* runs resume on next start action */ }

  /**
   * POST /api/conkay/design
   * body: { text: string }
   * → { ok, intent, fea?, mesh:{positions,indices,...}, utilColor }
   */
  router.post('/design', auth, async (req, res) => {
    try {
      const text = req.body?.text ?? req.body?.prompt ?? '';
      const solved = solveDesignText(String(text));
      if (!solved.ok) {
        return res.status(400).json({
          ok: false,
          error: solved.error,
          code: solved.code,
          ...(solved.supportedParts ? { supportedParts: solved.supportedParts } : {}),
        });
      }
      const { intent, mesh, hand, fea: feaReport, safety } = solved;
      const maxUtilization = Number(feaReport?.maxUtilization);
      // Colour against the required safety factor when one was stated, so a
      // part that passes yield but misses SF 2 does not paint green.
      const bandUtil = Number(feaReport?.utilizationAtSF ?? maxUtilization);
      const utilColor = feaUtilToColor(Number.isFinite(bandUtil) ? bandUtil : 0);
      const fea = feaReport?.ok
        ? {
          ok: true,
          maxUtilization: Number.isFinite(maxUtilization) ? maxUtilization : null,
          maxStressPa: feaReport.maxStressPa,
          maxDeflectionM: feaReport.maxDeflectionM,
          utilizationAtSF: feaReport.utilizationAtSF ?? null,
          allPass: feaReport.allPass ?? null,
          jobId: feaReport.jobId ?? null,
          band: utilColor.band,
          summary: feaReport.summary ?? null,
          hand,
        }
        : { ok: false, error: feaReport?.error || 'runFEA failed', hand };

      return res.json({
        ok: true,
        intent,
        assumed: intent.assumed,
        assumptions: intent.assumptions,
        hand,
        fea,
        // Pass/fail against the stated safety factor (SF 1 = yield when none was stated).
        safety,
        pass: safety?.pass ?? null,
        mesh: {
          positions: mesh.positions,
          indices: mesh.indices,
          kind: mesh.kind,
          vertexCount: mesh.vertexCount,
          triangleCount: mesh.triangleCount,
        },
        utilColor,
        honesty: {
          path: 'nlp-intent→deterministic-FEA/partMesh→mesh-arrays',
          note: 'Not industrial CAD suite / GLB. apply_mesh expected client-side. Defaults are listed on assumed.',
          glb: false,
        },
      });
    } catch (e) {
      return res.status(500).json({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  });

  /**
   * POST /api/conkay/design-glb
   * body: { text: string, archetype?: string, maxIters?: number, promote?: boolean }
   * → { ok, archetype, assetId, sourceId, glbUrl, glbUrlAbsolute, promoted, fea?, massProps? }
   *
   * Honesty: archetype keyword → generateValidatedAsset (parametric FEA gate → pack GLB)
   * → register → resolve URL. NOT full free-text CAD / industrial suite.
   */
  router.post('/design-glb', auth, async (req, res) => {
    try {
      if (!db) {
        return res.status(503).json({ ok: false, error: 'no_db', code: 'NO_DB' });
      }

      const text = req.body?.text ?? req.body?.prompt ?? '';
      let archetype = typeof req.body?.archetype === 'string' ? req.body.archetype.toLowerCase().trim() : '';
      if (archetype && !ARCHETYPES.includes(archetype)) {
        return res.status(400).json({
          ok: false,
          error: `unknown_archetype — need one of: ${ARCHETYPES.join(', ')}`,
          code: 'UNKNOWN_ARCHETYPE',
        });
      }
      if (!archetype) {
        const parsed = parseArchetypeFromText(text);
        if (!parsed.ok) {
          return res.status(400).json({ ok: false, error: parsed.error, code: parsed.code });
        }
        archetype = parsed.archetype;
      }

      const paramsIn =
        req.body?.params && typeof req.body.params === 'object' && !Array.isArray(req.body.params)
          ? req.body.params
          : seedParamsForArchetype(archetype);

      const genOpts = { archetype, params: paramsIn };
      if (typeof req.body?.material === 'string' && req.body.material) genOpts.material = req.body.material;
      const maxIters = Number(req.body?.maxIters);
      if (Number.isFinite(maxIters) && maxIters > 0) {
        genOpts.maxIters = Math.max(1, Math.min(30, Math.floor(maxIters)));
      }

      let generated;
      try {
        generated = await generateValidatedAsset(genOpts);
      } catch (err) {
        return res.status(500).json({
          ok: false,
          error: err?.message || String(err),
          code: 'GENERATION_ERROR',
          archetype,
        });
      }

      if (!generated.ok) {
        return res.status(422).json({
          ok: false,
          archetype,
          reason: generated.reason,
          optimizeReason: generated.optimizeReason,
          error: generated.error,
          code: 'FEA_OR_GEN_FAILED',
          honesty: {
            path: 'archetype→generateValidatedAsset',
            note: 'Honest failure — nothing registered when FEA does not converge.',
            glb: false,
          },
        });
      }

      const reg = registerGeneratedAsset(db, {
        archetype,
        params: generated.params,
        glbPath: generated.glbPath,
        massProps: generated.massProps,
        feaResult: generated.feaResult,
      });

      // Best-effort promote so resolve prefers the new version; resolve also
      // falls back to evo_assets.local_path when unpromoted.
      let promoted = false;
      const wantPromote = req.body?.promote !== false;
      if (wantPromote && reg.versionId) {
        try {
          promoteVersion(db, reg.versionId);
          promoted = true;
        } catch {
          promoted = false;
        }
      }

      const resolved = resolveCurrentBest(db, { source: 'evolved', sourceId: reg.sourceId });
      if (!resolved?.assetId) {
        return res.status(500).json({
          ok: false,
          error: 'registered_but_unresolvable',
          code: 'RESOLVE_FAILED',
          assetId: reg.assetId,
          sourceId: reg.sourceId,
        });
      }

      const relativeUrl = `/api/evo-asset/file/${resolved.assetId}?v=${resolved.qualityLevel ?? 0}`;
      const glbUrlAbsolute = absoluteGlbUrl(req, relativeUrl);

      return res.json({
        ok: true,
        intent: { archetype, text: String(text || ''), mode: 'glb' },
        archetype,
        assetId: resolved.assetId,
        versionId: reg.versionId,
        sourceId: reg.sourceId,
        created: reg.created,
        promoted,
        glbUrl: relativeUrl,
        glbUrlAbsolute,
        massProps: generated.massProps,
        fea: generated.feaResult
          ? {
              ok: !!generated.feaResult.ok,
              maxUtilization: generated.feaResult.maxUtilization ?? null,
            }
          : null,
        honesty: {
          path: 'archetype-keyword→generateValidatedAsset→register→resolve→load_glb',
          note: 'Archetypes only (sword/spear/staff/mace/shield). Not full free-text CAD / industrial suite.',
          glb: true,
        },
      });
    } catch (e) {
      return res.status(500).json({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  });

  /**
   * POST /api/conkay/build — build anything: { brief, answers?: [{ ask, answer }], id? }
   * Kay plans the design graph (model), every applicable solver checks it,
   * → { ok, id, summary, report, artifact } or { ok:false, error, message }.
   */
  router.post('/build', auth, async (req, res) => {
    const userId = req.user?.id || req.user?.userId || null;
    if (!userId) return res.status(401).json({ ok: false, error: 'auth_required' });
    const brief = String(req.body?.brief ?? req.body?.text ?? '').slice(0, 4000);
    if (!brief.trim()) return res.status(400).json({ ok: false, error: 'brief_required', message: 'Tell Kay what to build.' });
    const answers = (Array.isArray(req.body?.answers) ? req.body.answers : [])
      .filter((a) => a && String(a.answer ?? '').trim()).slice(0, 12)
      .map((a) => ({ ask: String(a.ask ?? '').slice(0, 400), answer: String(a.answer).slice(0, 1000) }));
    const prior = req.body?.id ? loadBuild(db, req.body.id, userId) : null;
    if (req.body?.id && !prior) return res.status(404).json({ ok: false, error: 'not_found' });
    try {
      const result = await buildFromBrief({ brief: prior?.brief || brief, answers, previous: prior?.plan?.ir || null, db, userId,
        deadlineMs: Date.now() + 85_000 }); // one plain reply: inside the proxy's ~100 s limit
      const id = saveBuild(db, { id: prior?.id || null, userId, brief: prior?.brief || brief, answers, result });
      // Per-turn ledger: prompt hashed, never stored; failure labelled,
      // never breaks the build.
      const ledger = recordKayTurn(db, { userId, designId: id,
        prompt: [prior?.brief || brief, ...answers.map((a) => a.answer)].join('\n'),
        brain: result.route?.brain ?? (result.ok ? null : 'conscious'),
        toolCalls: [{ tool: 'conkay.build', route: result.route?.kind ?? 'failed', ok: !!result.ok }],
        receiptIds: result.ok ? receiptIdsFromReport(result.report) : [] });
      const turn = ledger.recorded
        ? { recorded: true, turnId: ledger.turnId, signed: ledger.turn.signed }
        : { recorded: false, error: ledger.error, label: ledger.label };
      if (!result.ok) return res.status(result.error === 'no_model' ? 503 : 422).json({ ok: false, id, error: result.error, message: result.message, errors: result.errors, turn });
      res.json({ ok: true, id, summary: result.summary, report: result.report, ir: result.ir, artifact: result.artifact, route: result.route, turn });
    } catch (e) {
      res.status(500).json({ ok: false, error: 'build_failed', message: String(e?.message || e) });
    }
  });

  /**
   * POST /api/conkay/build/:id/edit — { edits: [{ id, value }] } (ids from report.parameters;
   * values in any unit). Every solver re-runs; no model. → { ok, report, artifact, applied }.
   */
  router.post('/build/:id/edit', auth, async (req, res) => {
    const userId = req.user?.id || req.user?.userId || null;
    if (!userId) return res.status(401).json({ ok: false, error: 'auth_required' });
    const edits = Array.isArray(req.body?.edits) ? req.body.edits.slice(0, 50) : [];
    if (!edits.length) return res.status(400).json({ ok: false, error: 'edits_required' });
    try {
      const r = await editBuild(db, { id: req.params.id, userId, edits });
      if (!r.ok) return res.status(r.error === 'not_found' ? 404 : 422).json(r);
      const ledger = recordKayTurn(db, { userId, designId: r.id,
        prompt: `edit ${edits.map((e) => `${e.id}=${e.value}`).join(', ')}`,
        brain: null, toolCalls: [{ tool: 'conkay.build.edit', edits: edits.map((e) => e.id) }],
        receiptIds: receiptIdsFromReport(r.report) });
      res.json({ ok: true, id: r.id, report: r.report, artifact: r.artifact, applied: r.applied, ir: r.ir,
        turn: ledger.recorded ? { recorded: true, turnId: ledger.turnId, signed: ledger.turn.signed }
          : { recorded: false, error: ledger.error, label: ledger.label } });
    } catch (e) {
      res.status(500).json({ ok: false, error: 'edit_failed', message: String(e?.message || e) });
    }
  });

  /**
   * POST /api/conkay/build/:id/size — { variables: [{ id, min, max } | { id, stock: [...] }] }:
   * the lightest design in those bounds on which every check passes (no model; every number
   * from a solver run). → { ok, feasible, sizing, report?, artifact? }.
   */
  router.post('/build/:id/size', auth, async (req, res) => {
    const userId = req.user?.id || req.user?.userId || null;
    if (!userId) return res.status(401).json({ ok: false, error: 'auth_required' });
    const variables = Array.isArray(req.body?.variables) ? req.body.variables.slice(0, 12) : [];
    if (!variables.length) return res.status(400).json({ ok: false, error: 'variables_required', message: 'Say which sizes may change, with their bounds or stock sizes.' });
    try {
      const r = await sizeSavedBuild(db, { id: req.params.id, userId, variables });
      if (!r.ok) return res.status(r.error === 'not_found' ? 404 : 422).json(r);
      res.json(r);
    } catch (e) {
      res.status(500).json({ ok: false, error: 'size_failed', message: String(e?.message || e) });
    }
  });

  /**
   * POST /api/conkay/build/:id/uncertainty — { samples?, seed?, loadCoV?, dimensionCoV?, scatter? }:
   * how sure every check is (Monte Carlo over material, load and size scatter; read-only).
   */
  router.post('/build/:id/uncertainty', auth, async (req, res) => {
    const userId = req.user?.id || req.user?.userId || null;
    if (!userId) return res.status(401).json({ ok: false, error: 'auth_required' });
    const b = req.body || {};
    const num = (v) => (v == null || v === '' ? undefined : Number(v));
    try {
      const r = await uncertaintyForSavedBuild(db, { id: req.params.id, userId, samples: num(b.samples), seed: num(b.seed), loadCoV: num(b.loadCoV), dimensionCoV: num(b.dimensionCoV), scatter: b.scatter && typeof b.scatter === 'object' ? b.scatter : undefined });
      if (!r.ok) return res.status(r.error === 'not_found' ? 404 : 422).json(r);
      res.json(r);
    } catch (e) {
      res.status(500).json({ ok: false, error: 'uncertainty_failed', message: String(e?.message || e) });
    }
  });

  /** GET /api/conkay/build/:id/step — the build as real B-rep solids (STEP AP214), from OpenCascade. */
  router.get('/build/:id/step', auth, async (req, res) => {
    const userId = req.user?.id || req.user?.userId || null;
    if (!userId) return res.status(401).json({ ok: false, error: 'auth_required' });
    try {
      const r = await buildStepFile(db, req.params.id, userId);
      if (!r.ok) {
        const code = r.error === 'not_found' ? 404 : r.error === 'kernel' ? 503 : 422;
        return res.status(code).json({ ok: false, error: r.error, message: r.message || (r.error === 'kernel' ? 'The CAD kernel is not available here, so a solid STEP file cannot be made.' : undefined), errors: r.errors });
      }
      res.setHeader('Content-Type', 'application/step');
      res.setHeader('Content-Disposition', `attachment; filename="${r.name}.step"`);
      res.send(r.step);
    } catch (e) {
      res.status(500).json({ ok: false, error: 'step_failed', message: String(e?.message || e) });
    }
  });

  const userOf = (req) => req.user?.id || req.user?.userId || null;
  const failed = (res, r) => res.status(r.error === 'not_found' ? 404 : r.error === 'already_applied' ? 409 : 422).json(r);
  /** One handler shape for the make and measure routes: signed in, answered in words, never a stack trace. */
  const own = (name, run) => async (req, res) => {
    const userId = userOf(req);
    if (!userId) return res.status(401).json({ ok: false, error: 'auth_required' });
    try { await run(req, res, userId); } catch (e) {
      console.warn(`[conkay] ${name} failed:`, e?.message || e);
      if (!res.headersSent) res.status(500).json({ ok: false, error: `${name}_failed`, message: 'That did not work on our side. Nothing was changed.' });
    }
  };

  /** GET /api/conkay/build/:id/make — how to make it: parts, bars and cuts, order, cost, load test. */
  router.get('/build/:id/make', auth, own('make', async (req, res, userId) => {
    const r = await makePackForBuild(db, { id: req.params.id, userId });
    if (!r.ok) return failed(res, r);
    res.json({ ok: true, id: r.id, pack: r.pack, files: r.files.map((f) => ({ name: f.name, bytes: Buffer.byteLength(f.data) })) });
  }));

  /** GET /api/conkay/build/:id/make.zip — the same with every file: build sheet, parts list, STL, DXF, STEP. */
  router.get('/build/:id/make.zip', auth, own('make', async (req, res, userId) => {
    const r = await makePackForBuild(db, { id: req.params.id, userId, step: true });
    if (!r.ok) return failed(res, r);
    const { zipPack } = await import('../lib/conkay/build/make.js');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${r.name}-make-it.zip"`);
    res.send(zipPack(r.files));
  }));

  /** GET /api/conkay/build/:id/measurements — what can be measured on the real thing, and what was. */
  router.get('/build/:id/measurements', auth, own('measurements', async (req, res, userId) => {
    const r = await measurementsForBuild(db, { id: req.params.id, userId });
    return r.ok ? res.json(r) : failed(res, r);
  }));

  /** POST /api/conkay/build/:id/measurements — { quantity, value: "4 mm", share?, note? } */
  router.post('/build/:id/measurements', auth, own('measure', async (req, res, userId) => {
    const b = req.body || {};
    const r = await measureBuild(db, { id: req.params.id, userId, quantity: b.quantity, value: b.value, share: b.share == null ? 1 : Number(b.share), note: b.note });
    return r.ok ? res.json(r) : failed(res, r);
  }));

  /** POST /api/conkay/build/:id/correct — { measurementId, cause } (its place in the list): fix that input and re-check. */
  router.post('/build/:id/correct', auth, own('correct', async (req, res, userId) => {
    const r = await correctBuild(db, { id: req.params.id, userId, measurementId: req.body?.measurementId, cause: req.body?.cause });
    return r.ok ? res.json({ ok: true, id: r.id, report: r.report, artifact: r.artifact, applied: r.applied, cause: r.cause }) : failed(res, r);
  }));

  router.get('/build/:id', auth, (req, res) => {
    const userId = req.user?.id || req.user?.userId || null;
    const o = userId ? openBuild(db, req.params.id, userId) : null;
    if (!o) return res.status(404).json({ ok: false, error: 'not_found' });
    res.json({ ok: true, build: o.build, artifact: o.artifact });
  });

  router.get('/builds', auth, (req, res) => {
    const userId = req.user?.id || req.user?.userId || null;
    res.json({ ok: true, builds: userId ? listBuilds(db, userId, Number(req.query.limit) || 20) : [] });
  });

  /** GET /api/conkay/materials — the person's own saved materials, each value with its source. */
  router.get('/materials', auth, (req, res) => {
    const userId = req.user?.id || req.user?.userId || null;
    if (!userId) return res.status(401).json({ ok: false, error: 'auth_required' });
    res.json({ ok: true, materials: listMaterials(db, userId) });
  });

  /** PUT /api/conkay/materials/:id — save or replace one: { label?, category, source?, density: "1240 kg/m3" | { value, source }, ... }. */
  router.put('/materials/:id', auth, (req, res) => {
    const userId = req.user?.id || req.user?.userId || null;
    if (!userId) return res.status(401).json({ ok: false, error: 'auth_required' });
    const r = saveMaterial(db, { userId, id: req.params.id, spec: req.body || {} });
    return r.ok ? res.json(r) : res.status(422).json(r);
  });

  /** DELETE /api/conkay/materials/:id — builds already saved keep the values they were checked with. */
  router.delete('/materials/:id', auth, (req, res) => {
    const userId = req.user?.id || req.user?.userId || null;
    if (!userId) return res.status(401).json({ ok: false, error: 'auth_required' });
    const r = deleteMaterial(db, { userId, id: req.params.id });
    return r.ok ? res.json(r) : res.status(404).json(r);
  });

  /**
   * POST /api/conkay/build/:id/drag — in-scene drag edit:
   * { parameterId, delta: "12 mm", snap?, min?, max? } → typed edit
   * through editBuild (solvers re-run). Bounds refuse, never clamp.
   */
  router.post('/build/:id/drag', auth, async (req, res) => {
    const userId = req.user?.id || req.user?.userId || null;
    if (!userId) return res.status(401).json({ ok: false, error: 'auth_required' });
    const prior = loadBuild(db, req.params.id, userId);
    if (!prior?.plan?.ir) return res.status(404).json({ ok: false, error: 'not_found' });
    const drag = dragEdit(prior.plan.ir, req.body || {});
    if (!drag.ok) return res.status(422).json(drag);
    try {
      const r = await editBuild(db, { id: req.params.id, userId,
        edits: [{ id: drag.drag.parameterId, value: drag.drag.to }] });
      if (!r.ok) return res.status(422).json(r);
      const ledger = recordKayTurn(db, { userId, designId: r.id,
        prompt: `drag ${drag.drag.parameterId} ${drag.drag.from} -> ${drag.drag.to}`,
        brain: null, toolCalls: [{ tool: 'conkay.build.drag', parameterId: drag.drag.parameterId }],
        receiptIds: receiptIdsFromReport(r.report) });
      res.json({ ok: true, id: r.id, drag: drag.drag, report: r.report, artifact: r.artifact, applied: r.applied, ir: r.ir,
        turn: ledger.recorded ? { recorded: true, turnId: ledger.turnId }
          : { recorded: false, error: ledger.error, label: ledger.label } });
    } catch (e) {
      res.status(500).json({ ok: false, error: 'drag_failed', message: String(e?.message || e) });
    }
  });

  /**
   * GET /api/conkay/inhabit/glb/:sha256 — per-design GLB bytes from
   * the durable store, content-hash verified on serve. Auth required;
   * a tampered entry refuses, never serves.
   */
  router.get('/inhabit/glb/:sha256', auth, (req, res) => {
    const userId = req.user?.id || req.user?.userId || null;
    if (!userId) return res.status(401).json({ ok: false, error: 'auth_required' });
    const sha = String(req.params.sha256 || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha)) return res.status(400).json({ ok: false, error: 'invalid_sha256' });
    const STATE = state || globalThis._concordSTATE;
    if (!STATE) return res.status(503).json({ ok: false, error: 'no_state', message: 'durable store unavailable' });
    const got = getGlb(ensureConkayState(STATE), sha);
    if (!got) return res.status(404).json({ ok: false, error: 'glb_not_found' });
    if (!got.ok) return res.status(422).json({ ok: false, error: got.error, message: got.message });
    res.setHeader('Content-Type', 'model/gltf-binary');
    res.setHeader('Content-Length', String(got.bytes.length));
    res.setHeader('X-ConKay-GLB-Sha256', sha);
    res.setHeader('X-ConKay-GLB-Units', 'mm (1 unit = 1 mm; scale 0.001 to metres)');
    res.send(got.bytes);
  });

  /** POST /api/conkay/solver — headless agent solver tool (compose|direct|catalogue), receipt per call. */
  router.post('/solver', auth, async (req, res) => {
    const r = await runAgentSolverTool(req.body || {});
    res.status(r.ok ? 200 : 422).json(r);
  });
  router.get('/solver/tool', auth, (_req, res) => res.json({ ok: true, tool: CONKAY_SOLVER_TOOL }));

  return router;
}
