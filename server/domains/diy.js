import { guardAnonWrites } from "../lib/lens-authz.js";
import { needNums, notComputed, requireList } from "../lib/lens-inputs.js";
import { handlerFailure } from "../lib/lens-action-dispatch.js";
import { registerLensExportProvider } from "../lib/lens-export.js";
// server/domains/diy.js
// Domain actions for DIY/maker: project cost estimation, material calculation,
// tool inventory management, build time estimation, safety assessment.

export default function registerDIYActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  /**
   * estimateProject
   * Calculate total project cost, time, and material needs.
   * artifact.data: { name, category, materials: [{ name, quantity, unit, unitPrice }], laborHours, hourlyRate }
   */
  registerLensAction("diy", "estimateProject", (ctx, artifact, _params) => {
  try {
    const data = artifact.data || {};
    const materials = requireList(data.materials, "materials");
    if (!Array.isArray(materials)) return materials;
    const laborHours = parseFloat(data.estimatedHours || data.laborHours) || 0;
    // No assumed $25/h labour rate.
    const hourlyRate = parseFloat(data.hourlyRate) >= 0 ? parseFloat(data.hourlyRate) : null;
    if (laborHours > 0 && hourlyRate === null) return notComputed(["hourlyRate"], "Labour hours were given but no hourlyRate.");

    const materialCosts = materials.map(m => {
      const qty = parseFloat(m.quantity) || 0;
      const price = parseFloat(m.unitPrice || m.price) || 0;
      const total = Math.round(qty * price * 100) / 100;
      return { name: m.name, quantity: qty, unit: m.unit || "pcs", unitPrice: price, total };
    });

    const totalMaterials = materialCosts.reduce((s, m) => s + m.total, 0);
    const laborCost = laborHours > 0 ? Math.round(laborHours * hourlyRate * 100) / 100 : 0;
    const wasteFactor = 1.1; // 10% waste allowance
    const adjustedMaterials = Math.round(totalMaterials * wasteFactor * 100) / 100;

    // Contingency: 15% for beginner, 10% intermediate, 5% advanced
    const difficulty = (data.difficulty || "intermediate").toLowerCase();
    const contingencyRates = { beginner: 0.15, intermediate: 0.10, advanced: 0.05, expert: 0.03 };
    const contingencyRate = contingencyRates[difficulty] || 0.10;
    const contingency = Math.round((adjustedMaterials + laborCost) * contingencyRate * 100) / 100;

    const totalEstimate = Math.round((adjustedMaterials + laborCost + contingency) * 100) / 100;

    return {
      ok: true,
      result: {
        projectName: data.name || artifact.title,
        category: data.category,
        difficulty,
        breakdown: {
          materialsCost: totalMaterials,
          wasteAllowance: Math.round((adjustedMaterials - totalMaterials) * 100) / 100,
          adjustedMaterials,
          laborCost,
          laborHours,
          hourlyRate,
          contingency,
          contingencyRate: `${Math.round(contingencyRate * 100)}%`,
        },
        totalEstimate,
        materialItems: materialCosts,
        perUnit: materials.length > 0 ? Math.round(totalEstimate / materials.length * 100) / 100 : 0,
        budgetTip: totalEstimate > 500 ? "Consider phasing the project — buy materials in stages" : "Project is within a reasonable single-purchase budget",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * cutList
   * Generate an optimized cut list to minimize material waste.
   * artifact.data: { stockLength, cuts: [{ length, quantity, label }] }
   */
  registerLensAction("diy", "cutList", (ctx, artifact, _params) => {
  try {
    const data = artifact.data || {};
    const stockLength = parseFloat(data.stockLength) || 96; // default 8ft board in inches
    const cuts = data.cuts || [];

    if (cuts.length === 0) {
      return { ok: true, result: { message: "Add cuts with length and quantity to generate an optimized cut list." } };
    }

    // Expand cuts by quantity
    const expandedCuts = [];
    for (const cut of cuts) {
      const qty = parseInt(cut.quantity) || 1;
      for (let i = 0; i < qty; i++) {
        expandedCuts.push({ length: parseFloat(cut.length) || 0, label: cut.label || `Cut ${expandedCuts.length + 1}` });
      }
    }

    // Sort cuts by length descending (first-fit decreasing bin packing)
    expandedCuts.sort((a, b) => b.length - a.length);

    const boards = [];
    const kerfWidth = 0.125; // 1/8" saw kerf

    for (const cut of expandedCuts) {
      let placed = false;
      for (const board of boards) {
        if (board.remaining >= cut.length + kerfWidth) {
          board.cuts.push(cut);
          board.remaining -= cut.length + kerfWidth;
          board.used += cut.length + kerfWidth;
          placed = true;
          break;
        }
      }
      if (!placed) {
        boards.push({
          id: boards.length + 1,
          stockLength,
          cuts: [cut],
          remaining: stockLength - cut.length - kerfWidth,
          used: cut.length + kerfWidth,
        });
      }
    }

    // Calculate efficiency
    const totalUsed = boards.reduce((s, b) => s + b.used, 0);
    const totalStock = boards.length * stockLength;
    const efficiency = Math.round((totalUsed / totalStock) * 100);
    const totalWaste = Math.round((totalStock - totalUsed) * 100) / 100;

    return {
      ok: true,
      result: {
        stockLength,
        kerfWidth,
        totalCuts: expandedCuts.length,
        boardsNeeded: boards.length,
        boards: boards.map(b => ({
          board: b.id,
          cuts: b.cuts.map(c => `${c.label}: ${c.length}"`),
          remaining: Math.round(b.remaining * 100) / 100,
          utilization: Math.round(((stockLength - b.remaining) / stockLength) * 100),
        })),
        efficiency,
        totalWaste,
        wasteTip: efficiency < 70 ? "Low efficiency — try adjusting cut sizes or using different stock lengths" : "Good material utilization",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * toolCheck
   * Analyze required tools for a project and flag what's missing.
   * artifact.data: { requiredTools: [string], ownedTools: [{ name, condition }] }
   */
  registerLensAction("diy", "toolCheck", (ctx, artifact, _params) => {
  try {
    const data = artifact.data || {};
    const required = requireList(data.requiredTools, "requiredTools");
    if (!Array.isArray(required)) return required;
    const owned = requireList(data.ownedTools, "ownedTools");
    if (!Array.isArray(owned)) return owned;

    if (required.length === 0) {
      return { ok: true, result: { message: "List required tools for the project to check availability." } };
    }

    const ownedNames = owned.map(t => (t.name || t).toLowerCase());
    const analysis = required.map(tool => {
      const toolLower = tool.toLowerCase();
      const match = owned.find(o => (o.name || o).toLowerCase().includes(toolLower) || toolLower.includes((o.name || o).toLowerCase()));
      return {
        tool,
        owned: !!match,
        condition: match ? (match.condition || "good") : null,
        needsRepair: match && (match.condition || "").toLowerCase() === "needs repair",
      };
    });

    const missing = analysis.filter(a => !a.owned);
    const needsRepair = analysis.filter(a => a.needsRepair);

    // Rough rental vs buy estimates
    const rentalEstimates = {
      "table saw": { buy: 400, rent: 50 },
      "drill press": { buy: 300, rent: 40 },
      "router": { buy: 150, rent: 30 },
      "sander": { buy: 80, rent: 25 },
      "jigsaw": { buy: 100, rent: 25 },
      "circular saw": { buy: 120, rent: 30 },
      "miter saw": { buy: 250, rent: 45 },
      "welder": { buy: 500, rent: 60 },
      "soldering iron": { buy: 30, rent: 10 },
    };

    const missingCosts = missing.map(m => {
      const estimate = Object.entries(rentalEstimates).find(([k]) => m.tool.toLowerCase().includes(k));
      return {
        tool: m.tool,
        buyEstimate: estimate ? estimate[1].buy : null,
        rentEstimate: estimate ? estimate[1].rent : null,
      };
    });

    return {
      ok: true,
      result: {
        totalRequired: required.length,
        owned: analysis.filter(a => a.owned && !a.needsRepair).length,
        missing: missing.length,
        needsRepair: needsRepair.length,
        readyToStart: missing.length === 0 && needsRepair.length === 0,
        tools: analysis,
        missingCosts,
        totalBuyCost: missingCosts.reduce((s, m) => s + (m.buyEstimate || 0), 0),
        totalRentCost: missingCosts.reduce((s, m) => s + (m.rentEstimate || 0), 0),
        recommendation: missing.length > 3 ? "Consider renting — multiple tools needed" : missing.length > 0 ? "Buy if you'll reuse, rent for one-time projects" : "All tools available — ready to build",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * safetyCheck
   * Assess safety requirements for a DIY project.
   * artifact.data: { category, tools: [string], materials: [string], experience }
   */
  registerLensAction("diy", "safetyCheck", (ctx, artifact, _params) => {
  try {
    const data = artifact.data || {};
    const category = (data.category || "general").toLowerCase();
    const toolList = requireList(data.tools, "tools");
    if (!Array.isArray(toolList)) return toolList;
    const materialList = requireList(data.materials, "materials");
    if (!Array.isArray(materialList)) return materialList;
    const tools = toolList.map(t => typeof t === "string" ? t.toLowerCase() : (t.name || "").toLowerCase());
    const materials = materialList.map(m => typeof m === "string" ? m.toLowerCase() : (m.name || "").toLowerCase());
    const experience = (data.difficulty || data.experience || "intermediate").toLowerCase();

    const ppe = new Set(["safety glasses"]);
    const hazards = [];
    const precautions = [];

    // Tool-based hazards
    const hazardousTools = {
      "saw": { ppe: ["safety glasses", "hearing protection"], hazard: "Kickback and blade contact", precaution: "Use push sticks, never reach over blade" },
      "router": { ppe: ["safety glasses", "hearing protection", "dust mask"], hazard: "Flying debris", precaution: "Secure workpiece with clamps" },
      "welder": { ppe: ["welding helmet", "leather gloves", "fire-resistant clothing"], hazard: "Burns, UV exposure, fumes", precaution: "Ensure ventilation, keep fire extinguisher nearby" },
      "drill": { ppe: ["safety glasses"], hazard: "Bit breakage, entanglement", precaution: "Secure loose clothing, clamp workpiece" },
      "solder": { ppe: ["safety glasses", "fume extractor"], hazard: "Burns, flux fumes", precaution: "Work in ventilated area, use solder stand" },
      "grinder": { ppe: ["safety glasses", "face shield", "hearing protection"], hazard: "Flying sparks and fragments", precaution: "Check wheel for cracks before use" },
    };

    for (const tool of tools) {
      for (const [keyword, info] of Object.entries(hazardousTools)) {
        if (tool.includes(keyword)) {
          info.ppe.forEach(p => ppe.add(p));
          hazards.push(`${tool}: ${info.hazard}`);
          precautions.push(info.precaution);
        }
      }
    }

    // Material-based hazards
    if (materials.some(m => m.includes("epoxy") || m.includes("resin"))) {
      ppe.add("nitrile gloves"); ppe.add("respirator");
      hazards.push("Chemical exposure from epoxy/resin");
    }
    if (materials.some(m => m.includes("wood") || m.includes("mdf"))) {
      ppe.add("dust mask");
      hazards.push("Wood dust inhalation");
    }
    if (materials.some(m => m.includes("paint") || m.includes("stain") || m.includes("varnish"))) {
      ppe.add("respirator"); ppe.add("nitrile gloves");
      hazards.push("VOC exposure from finishes");
      precautions.push("Work outdoors or with exhaust ventilation");
    }

    const riskLevel = hazards.length >= 4 ? "high" : hazards.length >= 2 ? "moderate" : "low";

    return {
      ok: true,
      result: {
        riskLevel,
        requiredPPE: [...ppe],
        hazards,
        precautions,
        experienceLevel: experience,
        firstAid: ["Keep first aid kit accessible", "Know location of nearest fire extinguisher", "Have phone nearby for emergencies"],
        safetyScore: Math.max(0, 100 - hazards.length * 15),
        clearToStart: riskLevel !== "high" || experience === "advanced" || experience === "expert",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * buildTimeEstimate
   * Estimate total build time based on project complexity and experience.
   * artifact.data: { steps: [{ name, estimatedMinutes }], difficulty, experience }
   */
  registerLensAction("diy", "buildTimeEstimate", (ctx, artifact, _params) => {
  try {
    const data = artifact.data || {};
    const steps = requireList(data.steps, "steps");
    if (!Array.isArray(steps)) return steps;
    const difficulty = (data.difficulty || "intermediate").toLowerCase();

    if (steps.length === 0) {
      const baseHours = parseFloat(data.estimatedHours) || 0;
      if (baseHours <= 0) return { ok: true, result: { message: "Add project steps or estimated hours to calculate build time." } };

      // Apply experience multiplier to flat estimate
      const multipliers = { beginner: 1.8, intermediate: 1.2, advanced: 1.0, expert: 0.85 };
      const mult = multipliers[difficulty] || 1.2;
      return {
        ok: true,
        result: {
          baseHours,
          adjustedHours: Math.round(baseHours * mult * 10) / 10,
          multiplier: mult,
          difficulty,
        },
      };
    }

    // Per-step estimation
    const experienceMultipliers = { beginner: 1.8, intermediate: 1.2, advanced: 1.0, expert: 0.85 };
    const mult = experienceMultipliers[difficulty] || 1.2;

    const stepEstimates = steps.map(step => {
      const baseMinutes = parseFloat(step.estimatedMinutes || step.duration) || 30;
      const adjusted = Math.round(baseMinutes * mult);
      return {
        step: step.name || step.instruction || "Unnamed step",
        baseMinutes,
        adjustedMinutes: adjusted,
      };
    });

    const totalBaseMinutes = stepEstimates.reduce((s, st) => s + st.baseMinutes, 0);
    const totalAdjustedMinutes = stepEstimates.reduce((s, st) => s + st.adjustedMinutes, 0);

    // Add setup/cleanup time (15% of total)
    const setupMinutes = Math.round(totalAdjustedMinutes * 0.15);
    const grandTotal = totalAdjustedMinutes + setupMinutes;

    return {
      ok: true,
      result: {
        steps: stepEstimates,
        totalBaseMinutes,
        totalAdjustedMinutes,
        setupCleanupMinutes: setupMinutes,
        grandTotalMinutes: grandTotal,
        grandTotalHours: Math.round(grandTotal / 60 * 10) / 10,
        difficulty,
        experienceMultiplier: mult,
        weekends: Math.ceil(grandTotal / (6 * 60)), // ~6 productive hours per weekend day
        tip: grandTotal > 480 ? "Multi-day project — plan stopping points between steps" : "Should be completable in a single session",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ─── Project workshop substrate (per-user, STATE-backed) ────────────
  // Powers: illustrated step-builder, BOM cost rollup, progress tracking,
  // tool-availability gate, gallery browse facets, project forking/remix.

  function getDIYState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.diyLens) STATE.diyLens = {};
    if (!(STATE.diyLens.projects instanceof Map)) STATE.diyLens.projects = new Map(); // userId -> Array<project>
    if (!(STATE.diyLens.published instanceof Map)) STATE.diyLens.published = new Map(); // projectId -> {project, owner}
    return STATE.diyLens;
  }
  function saveDIY() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const diyId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const diyActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const diyClean = (v, max = 400) => String(v == null ? "" : v).trim().slice(0, max);
  const diyNum = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const diyProjects = (s, userId) => { if (!s.projects.has(userId)) s.projects.set(userId, []); return s.projects.get(userId); };
  // Standing strict validation (checkpoint10): non-string / over-long /
  // boolean-number inputs refuse in words; callers validate EVERY field
  // before mutating, so a refusal changes nothing (no "[object Object]",
  // no silent truncation).
  const diyStrictStr = (v, max, field) => {
    if (v === undefined) return { value: undefined };
    if (typeof v !== "string") return { error: `${field} must be text — nothing was changed.` };
    const t = v.trim();
    if (t.length > max) return { error: `${field} is too long (max ${max} characters) — nothing was changed.` };
    return { value: t };
  };
  const diyStrictNum = (v, field, min = 0) => {
    if (v === undefined) return { value: undefined };
    // Numbers only: string coercion accepted hex ("0x10" -> 16) as a
    // price (audit 7-10). The UI sends real numbers.
    if (typeof v !== "number" || !Number.isFinite(v) || v < min) return { error: `${field} must be a number${min ? ` of at least ${min}` : ""} — nothing was changed.` };
    return { value: v };
  };
  const diyStrictBool = (v, field) => {
    if (v === undefined) return { value: undefined };
    if (typeof v !== "boolean") return { error: `${field} must be true or false — nothing was changed.` };
    return { value: v };
  };
  const diyStrictList = (v, maxItems, itemMax, field) => {
    if (v === undefined) return { value: undefined };
    if (!Array.isArray(v)) return { error: `${field} must be a list of text — nothing was changed.` };
    if (v.length > maxItems) return { error: `${field} holds at most ${maxItems} entries — nothing was changed.` };
    const out = [];
    for (const item of v) {
      const r = diyStrictStr(item, itemMax, field);
      if (r.error) return r;
      if (r.value) out.push(r.value);
    }
    return { value: out };
  };
  const diyFirstError = (...rs) => rs.find((r) => r.error)?.error || null;
  const DIFFICULTIES = ["beginner", "intermediate", "advanced", "expert"];

  // A published entry whose owner project is gone is stale (deleted
  // before cleanup existed, or state drift): prune + never serve it.
  function livePublished(s) {
    for (const [id, entry] of [...s.published.entries()]) {
      const ownerProjects = s.projects.get(entry.owner) || [];
      if (!ownerProjects.some((p) => p.id === id)) s.published.delete(id);
    }
    return [...s.published.values()];
  }
  function findProject(s, userId, projectId) {
    return diyProjects(s, userId).find((p) => p.id === projectId) || null;
  }
  // Derived rollup so the UI never re-implements project math.
  function projectSummary(p) {
    const bom = p.bom || [];
    const steps = p.steps || [];
    const materialsCost = bom.reduce((sum, b) => sum + (diyNum(b.quantity) * diyNum(b.unitPrice)), 0);
    const ownedCount = bom.filter((b) => b.owned).length;
    const toBuyCost = bom.filter((b) => !b.owned).reduce((sum, b) => sum + (diyNum(b.quantity) * diyNum(b.unitPrice)), 0);
    const doneSteps = steps.filter((st) => st.complete).length;
    return {
      ...p,
      stepCount: steps.length,
      completeSteps: doneSteps,
      progressPct: steps.length > 0 ? Math.round((doneSteps / steps.length) * 100) : 0,
      bomLineCount: bom.length,
      bomOwnedCount: ownedCount,
      materialsCost: Math.round(materialsCost * 100) / 100,
      toBuyCost: Math.round(toBuyCost * 100) / 100,
    };
  }

  // project-create — start a workshop project (optionally a remix of a published one)
  registerLensAction("diy", "project-create", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const fName = diyStrictStr(params.name, 200, "Project name");
    const fCat = diyStrictStr(params.category, 60, "Category");
    const fDesc = diyStrictStr(params.description, 2000, "Description");
    const fHours = diyStrictNum(params.estimatedHours, "Estimated hours");
    const fTags = diyStrictList(params.tags, 12, 40, "Tags");
    const fDiff = diyStrictStr(params.difficulty, 20, "Difficulty");
    const createErr = diyFirstError(fName, fCat, fDesc, fHours, fTags, fDiff);
    if (createErr) return { ok: false, error: createErr };
    if (fDiff.value && !DIFFICULTIES.includes(fDiff.value.toLowerCase()))
      {return { ok: false, error: `Difficulty must be one of ${DIFFICULTIES.join(", ")} — nothing was changed.` };}
    const name = fName.value || "";
    if (!name) return { ok: false, error: "project name required" };
    const project = {
      id: diyId("proj"),
      name,
      category: fCat.value || "Other",
      difficulty: DIFFICULTIES.includes((fDiff.value || "").toLowerCase()) ? fDiff.value.toLowerCase() : "intermediate",
      description: fDesc.value || "",
      estimatedHours: fHours.value || 0,
      tags: fTags.value || [],
      steps: [],
      bom: [],
      cutList: null,
      status: "planning",
      forkedFrom: null,
      createdAt: new Date().toISOString(),
    };
    diyProjects(s, diyActor(ctx)).push(project);
    saveDIY();
    return { ok: true, result: { project: projectSummary(project) } };
  });

  // project-list — all projects for the user, with derived rollups
  registerLensAction("diy", "project-list", (ctx, _a, _params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projects = diyProjects(s, diyActor(ctx)).map(projectSummary);
    return {
      ok: true,
      result: {
        projects,
        count: projects.length,
        totalToBuyCost: Math.round(projects.reduce((n, p) => n + p.toBuyCost, 0) * 100) / 100,
      },
    };
  });

  // project-get — full project detail
  registerLensAction("diy", "project-get", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = findProject(s, diyActor(ctx), params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    return { ok: true, result: { project: projectSummary(p) } };
  });

  // cutlist-save — persist the workshop Cut List tab's working inputs on the
  // project (FIX-diy-003: the panel kept stock + cuts in component state, so
  // the cut list and its estimate vanished on reload). The optimizer itself
  // stays a pure compute macro; what persists is the user's work product.
  registerLensAction("diy", "cutlist-save", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = findProject(s, diyActor(ctx), params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    // Legacy path shares drawer guards (audit 7-10): strict, atomic —
    // every cut validated before anything is stored.
    const fStock = diyStrictNum(params.stockLength, "Stock length");
    if (fStock.error) return { ok: false, error: fStock.error };
    if (fStock.value !== undefined && fStock.value <= 0) return { ok: false, error: "Stock length must be more than 0 — nothing was changed." };
    if (!Array.isArray(params.cuts)) return { ok: false, error: "Cuts must be a list — nothing was changed." };
    if (params.cuts.length > 200) return { ok: false, error: "Cut list holds at most 200 cuts — nothing was changed." };
    const cuts = [];
    for (let i = 0; i < params.cuts.length; i++) {
      const c = params.cuts[i];
      if (!c || typeof c !== "object" || Array.isArray(c)) return { ok: false, error: `Cut ${i + 1} is not a cut record — nothing was changed.` };
      const cLabel = diyStrictStr(c.label, 80, "Cut label");
      const cLen = diyStrictNum(c.length, "Cut length");
      const cQty = diyStrictNum(c.quantity, "Cut quantity");
      const cErr = diyFirstError(cLabel, cLen, cQty);
      if (cErr) return { ok: false, error: cErr };
      if (cLen.value === undefined || cLen.value <= 0) return { ok: false, error: `Cut ${i + 1} needs a length more than 0 — nothing was changed.` };
      if (cQty.value !== undefined && (!Number.isInteger(cQty.value) || cQty.value < 1 || cQty.value > 999))
        {return { ok: false, error: `Cut ${i + 1} quantity must be a whole number 1-999 — nothing was changed.` };}
      cuts.push({ label: cLabel.value || `Cut ${i + 1}`, length: cLen.value, quantity: cQty.value === undefined ? 1 : cQty.value });
    }
    p.cutList = {
      stockLength: fStock.value === undefined ? 96 : fStock.value,
      cuts,
      updatedAt: new Date().toISOString(),
    };
    saveDIY();
    return { ok: true, result: { cutList: p.cutList } };
  });

  // project-delete
  registerLensAction("diy", "project-delete", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = diyProjects(s, diyActor(ctx));
    const i = arr.findIndex((p) => p.id === params.projectId);
    if (i < 0) return { ok: false, error: "project not found" };
    arr.splice(i, 1);
    // Deleting a published project withdraws it from the catalog in
    // the same act (audit 7-10 P1) — it must not stay forkable.
    const pub = s.published.get(params.projectId);
    if (pub && pub.owner === diyActor(ctx)) s.published.delete(params.projectId);
    if (s.drawerReceipts instanceof Map) {
      for (const k of [...s.drawerReceipts.keys()])
        {if (k.includes(`:${params.projectId}`) || k.includes(`:${params.projectId}:`)) s.drawerReceipts.delete(k);}
    }
    saveDIY();
    return { ok: true, result: { deleted: params.projectId } };
  });

  // Feature: Step-by-step illustrated guide builder ───────────────────
  // step-add — append an ordered step with optional photo
  registerLensAction("diy", "step-add", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = findProject(s, diyActor(ctx), params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    const fText = diyStrictStr(params.text, 2000, "Step text");
    const fTitle = diyStrictStr(params.title, 160, "Step title");
    const fPhoto = diyStrictStr(params.photoUrl, 600, "Photo URL");
    const fMins = diyStrictNum(params.estimatedMinutes, "Estimated minutes");
    const stepErr = diyFirstError(fText, fTitle, fPhoto, fMins);
    if (stepErr) return { ok: false, error: stepErr };
    const text = fText.value || "";
    if (!text) return { ok: false, error: "step text required" };
    const step = {
      id: diyId("step"),
      order: p.steps.length + 1,
      title: fTitle.value || `Step ${p.steps.length + 1}`,
      text,
      photoUrl: fPhoto.value || "",
      resultPhotoUrl: "",
      estimatedMinutes: Math.round(fMins.value || 0),
      complete: false,
      completedAt: null,
    };
    p.steps.push(step);
    saveDIY();
    return { ok: true, result: { project: projectSummary(p), step } };
  });

  // step-update — edit step text / title / photo / time
  registerLensAction("diy", "step-update", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = findProject(s, diyActor(ctx), params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    const step = (p.steps || []).find((st) => st.id === params.stepId);
    if (!step) return { ok: false, error: "step not found" };
    const uTitle = diyStrictStr(params.title, 160, "Step title");
    const uText = diyStrictStr(params.text, 2000, "Step text");
    const uPhoto = diyStrictStr(params.photoUrl, 600, "Photo URL");
    const uMins = diyStrictNum(params.estimatedMinutes, "Estimated minutes");
    const uErr = diyFirstError(uTitle, uText, uPhoto, uMins);
    if (uErr) return { ok: false, error: uErr };
    if (uTitle.value !== undefined) step.title = uTitle.value;
    if (uText.value !== undefined) step.text = uText.value;
    if (uPhoto.value !== undefined) step.photoUrl = uPhoto.value;
    if (uMins.value !== undefined) step.estimatedMinutes = Math.round(uMins.value);
    saveDIY();
    return { ok: true, result: { project: projectSummary(p), step } };
  });

  // step-delete — remove a step and re-number the rest
  registerLensAction("diy", "step-delete", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = findProject(s, diyActor(ctx), params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    const i = (p.steps || []).findIndex((st) => st.id === params.stepId);
    if (i < 0) return { ok: false, error: "step not found" };
    p.steps.splice(i, 1);
    p.steps.forEach((st, idx) => { st.order = idx + 1; });
    saveDIY();
    return { ok: true, result: { project: projectSummary(p) } };
  });

  // step-reorder — move a step to a new position
  registerLensAction("diy", "step-reorder", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = findProject(s, diyActor(ctx), params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    const from = (p.steps || []).findIndex((st) => st.id === params.stepId);
    if (from < 0) return { ok: false, error: "step not found" };
    if (typeof params.toIndex !== "number" || !Number.isInteger(params.toIndex) || params.toIndex < 0 || params.toIndex >= p.steps.length)
      {return { ok: false, error: "New position must be a whole step position in this project — nothing was changed." };}
    const to = params.toIndex;
    const [moved] = p.steps.splice(from, 1);
    p.steps.splice(to, 0, moved);
    p.steps.forEach((st, idx) => { st.order = idx + 1; });
    saveDIY();
    return { ok: true, result: { project: projectSummary(p) } };
  });

  // Feature: Project progress tracking ────────────────────────────────
  // step-progress — mark a step complete/incomplete, attach a result photo
  registerLensAction("diy", "step-progress", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = findProject(s, diyActor(ctx), params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    const step = (p.steps || []).find((st) => st.id === params.stepId);
    if (!step) return { ok: false, error: "step not found" };
    const fComplete = diyStrictBool(params.complete, "Complete");
    const fPhoto = diyStrictStr(params.resultPhotoUrl, 600, "Result photo URL");
    const progErr = diyFirstError(fComplete, fPhoto);
    if (progErr) return { ok: false, error: progErr };
    step.complete = fComplete.value === undefined ? !step.complete : fComplete.value;
    step.completedAt = step.complete ? new Date().toISOString() : null;
    if (fPhoto.value !== undefined) step.resultPhotoUrl = fPhoto.value;
    // Auto-advance project status from the progress signal.
    const done = p.steps.filter((st) => st.complete).length;
    if (done === 0) p.status = "planning";
    else if (done >= p.steps.length && p.steps.length > 0) p.status = "completed";
    else p.status = "in_progress";
    saveDIY();
    const summary = projectSummary(p);
    return { ok: true, result: { project: summary, step, progressPct: summary.progressPct } };
  });

  // Feature: Bill of materials with cost rollup + shopping links ───────
  // Shopping links are generated as real, deterministic search URLs (no
  // affiliate fakery) — a search query against the named retailer.
  function shoppingLinks(itemName) {
    const q = encodeURIComponent(String(itemName || "").trim());
    if (!q) return [];
    return [
      { retailer: "Home Depot", url: `https://www.homedepot.com/s/${q}` },
      { retailer: "Lowe's", url: `https://www.lowes.com/search?searchTerm=${q}` },
      { retailer: "Amazon", url: `https://www.amazon.com/s?k=${q}` },
    ];
  }

  // bom-add — add a material line to a project's bill of materials
  registerLensAction("diy", "bom-add", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = findProject(s, diyActor(ctx), params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    const bItem = diyStrictStr(params.item, 200, "Material name");
    const bQty = diyStrictNum(params.quantity, "Quantity");
    const bUnit = diyStrictStr(params.unit, 20, "Unit");
    const bPrice = diyStrictNum(params.unitPrice, "Unit price");
    const bSup = diyStrictStr(params.supplier, 120, "Supplier/source");
    const bOwned = diyStrictBool(params.owned, "Owned");
    const bErr = diyFirstError(bItem, bQty, bUnit, bPrice, bSup, bOwned);
    if (bErr) return { ok: false, error: bErr };
    const item = bItem.value || "";
    if (!item) return { ok: false, error: "material name required" };
    const line = {
      id: diyId("bom"),
      item,
      quantity: bQty.value === undefined ? 1 : bQty.value,
      unit: bUnit.value || "pcs",
      unitPrice: bPrice.value || 0,
      supplier: bSup.value || "",
      owned: bOwned.value === true,
      links: shoppingLinks(item),
    };
    p.bom.push(line);
    saveDIY();
    return { ok: true, result: { project: projectSummary(p), line } };
  });

  // bom-update — edit a BOM line (qty, price, owned flag)
  registerLensAction("diy", "bom-update", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = findProject(s, diyActor(ctx), params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    const line = (p.bom || []).find((b) => b.id === params.lineId);
    if (!line) return { ok: false, error: "BOM line not found" };
    const vItem = diyStrictStr(params.item, 200, "Material name");
    const vQty = diyStrictNum(params.quantity, "Quantity");
    const vUnit = diyStrictStr(params.unit, 20, "Unit");
    const vPrice = diyStrictNum(params.unitPrice, "Unit price");
    const vSup = diyStrictStr(params.supplier, 120, "Supplier/source");
    const vOwned = diyStrictBool(params.owned, "Owned");
    const vErr = diyFirstError(vItem, vQty, vUnit, vPrice, vSup, vOwned);
    if (vErr) return { ok: false, error: vErr };
    if (vItem.value !== undefined) { line.item = vItem.value; line.links = shoppingLinks(line.item); }
    if (vQty.value !== undefined) line.quantity = vQty.value;
    if (vUnit.value !== undefined) line.unit = vUnit.value;
    if (vPrice.value !== undefined) line.unitPrice = vPrice.value;
    if (vSup.value !== undefined) line.supplier = vSup.value;
    if (vOwned.value !== undefined) line.owned = vOwned.value;
    saveDIY();
    return { ok: true, result: { project: projectSummary(p), line } };
  });

  // bom-delete — remove a BOM line
  registerLensAction("diy", "bom-delete", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = findProject(s, diyActor(ctx), params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    const i = (p.bom || []).findIndex((b) => b.id === params.lineId);
    if (i < 0) return { ok: false, error: "BOM line not found" };
    p.bom.splice(i, 1);
    saveDIY();
    return { ok: true, result: { project: projectSummary(p) } };
  });

  // bom-rollup — full cost rollup: per-line totals, owned vs to-buy, links
  registerLensAction("diy", "bom-rollup", (ctx, _a, params = {}) => {
  try {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = findProject(s, diyActor(ctx), params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    const lines = (p.bom || []).map((b) => ({
      ...b,
      lineTotal: Math.round(diyNum(b.quantity) * diyNum(b.unitPrice) * 100) / 100,
    }));
    const totalCost = Math.round(lines.reduce((n, l) => n + l.lineTotal, 0) * 100) / 100;
    const toBuy = lines.filter((l) => !l.owned);
    const toBuyCost = Math.round(toBuy.reduce((n, l) => n + l.lineTotal, 0) * 100) / 100;
    const bySupplier = {};
    for (const l of toBuy) {
      const k = l.supplier || "Unassigned";
      bySupplier[k] = Math.round(((bySupplier[k] || 0) + l.lineTotal) * 100) / 100;
    }
    return {
      ok: true,
      result: {
        projectName: p.name,
        lines,
        lineCount: lines.length,
        totalCost,
        ownedValue: Math.round((totalCost - toBuyCost) * 100) / 100,
        toBuyCost,
        toBuyCount: toBuy.length,
        bySupplier,
        budgetTip: toBuyCost > p.estimatedHours * 25
          ? "Materials outweigh labor — shop around or buy in stages"
          : "Material spend is reasonable for the project size",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // Feature: Tool-availability check against inventory ─────────────────
  // project-tool-gate — given the project's required tools and a live
  // tool inventory snapshot, decide whether the build can start.
  registerLensAction("diy", "project-tool-gate", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = findProject(s, diyActor(ctx), params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    const fReq = diyStrictList(params.requiredTools, 60, 80, "Required tools");
    if (fReq.error) return { ok: false, error: fReq.error };
    const required = fReq.value || [];
    if (required.length === 0) return { ok: false, error: "list requiredTools to gate the project" };
    if (params.inventory !== undefined && !Array.isArray(params.inventory))
      {return { ok: false, error: "Inventory must be a list — nothing was changed." };}
    const inventory = params.inventory || [];
    const owned = [];
    for (const t of inventory) {
      if (typeof t === "string") { owned.push({ name: t.toLowerCase(), condition: "good" }); continue; }
      if (!t || typeof t !== "object" || typeof t.name !== "string" || (t.condition !== undefined && typeof t.condition !== "string"))
        {return { ok: false, error: "Inventory entries must be tool names or {name, condition} text — nothing was changed." };}
      owned.push({ name: t.name.toLowerCase(), condition: (t.condition || "good").toLowerCase() });
    }
    const checks = required.map((tool) => {
      const tl = tool.toLowerCase();
      const match = owned.find((o) => o.name && (o.name.includes(tl) || tl.includes(o.name)));
      const blocked = match && ["needs repair", "out of service"].includes(match.condition);
      return {
        tool,
        owned: !!match,
        condition: match ? match.condition : null,
        usable: !!match && !blocked,
      };
    });
    const missing = checks.filter((c) => !c.owned).map((c) => c.tool);
    const unusable = checks.filter((c) => c.owned && !c.usable).map((c) => c.tool);
    const cleared = missing.length === 0 && unusable.length === 0;
    const fPersist = diyStrictBool(params.persist, "Persist");
    if (fPersist.error) return { ok: false, error: fPersist.error };
    if (fPersist.value) { p.toolGateClear = cleared; saveDIY(); }
    return {
      ok: true,
      result: {
        projectName: p.name,
        checks,
        readyToStart: cleared,
        missing,
        unusable,
        verdict: cleared
          ? "All required tools are on hand and usable — clear to start"
          : `Blocked: ${missing.length} missing, ${unusable.length} need repair`,
      },
    };
  });

  // Feature: Difficulty/time/cost browse facets ───────────────────────
  // project-facets — aggregate counts for browse-by-filter chips
  registerLensAction("diy", "project-facets", (ctx, _a, _params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const projects = diyProjects(s, diyActor(ctx)).map(projectSummary);
    const byDifficulty = {};
    const byCategory = {};
    const byStatus = {};
    const costBands = { "under $50": 0, "$50–200": 0, "$200–500": 0, "over $500": 0 };
    const timeBands = { "under 2h": 0, "2–8h": 0, "8–24h": 0, "over 24h": 0 };
    for (const p of projects) {
      byDifficulty[p.difficulty] = (byDifficulty[p.difficulty] || 0) + 1;
      byCategory[p.category] = (byCategory[p.category] || 0) + 1;
      byStatus[p.status] = (byStatus[p.status] || 0) + 1;
      const c = p.materialsCost;
      if (c < 50) costBands["under $50"]++;
      else if (c < 200) costBands["$50–200"]++;
      else if (c < 500) costBands["$200–500"]++;
      else costBands["over $500"]++;
      const h = p.estimatedHours;
      if (h < 2) timeBands["under 2h"]++;
      else if (h < 8) timeBands["2–8h"]++;
      else if (h < 24) timeBands["8–24h"]++;
      else timeBands["over 24h"]++;
    }
    return { ok: true, result: { total: projects.length, byDifficulty, byCategory, byStatus, costBands, timeBands } };
  });

  // Feature: Project forking / remix ──────────────────────────────────
  // project-publish — make a finished project remixable by others
  registerLensAction("diy", "project-publish", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const owner = diyActor(ctx);
    const p = findProject(s, owner, params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    p.published = true;
    s.published.set(p.id, { project: JSON.parse(JSON.stringify(p)), owner, publishedAt: new Date().toISOString() });
    saveDIY();
    return { ok: true, result: { projectId: p.id, published: true } };
  });

  // project-unpublish — withdraw from the remixable catalog
  registerLensAction("diy", "project-unpublish", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const owner = diyActor(ctx);
    const p = findProject(s, owner, params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    p.published = false;
    s.published.delete(p.id);
    saveDIY();
    return { ok: true, result: { projectId: p.id, published: false } };
  });

  // project-browse-published — the remixable catalog (own + others')
  registerLensAction("diy", "project-browse-published", (ctx, _a, _params = {}) => {
  try {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const me = diyActor(ctx);
    const catalog = livePublished(s).map((entry) => {
      const sum = projectSummary(entry.project);
      return {
        projectId: entry.project.id,
        name: sum.name,
        category: sum.category,
        difficulty: sum.difficulty,
        estimatedHours: sum.estimatedHours,
        stepCount: sum.stepCount,
        bomLineCount: sum.bomLineCount,
        materialsCost: sum.materialsCost,
        publishedAt: entry.publishedAt,
        isMine: entry.owner === me,
      };
    });
    return { ok: true, result: { catalog, count: catalog.length } };
    } catch (e) { return handlerFailure(e); }
});

  // project-fork — clone a published project into the caller's workshop
  registerLensAction("diy", "project-fork", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    livePublished(s);
    const entry = s.published.get(params.projectId);
    if (!entry) return { ok: false, error: "published project not found — it may have been deleted or unpublished by its owner" };
    const src = entry.project;
    const fork = {
      id: diyId("proj"),
      name: `${src.name} (remix)`,
      category: src.category,
      difficulty: src.difficulty,
      description: src.description,
      estimatedHours: src.estimatedHours,
      tags: [...(src.tags || [])],
      steps: (src.steps || []).map((st, idx) => ({
        id: diyId("step"),
        order: idx + 1,
        title: st.title,
        text: st.text,
        photoUrl: st.photoUrl || "",
        resultPhotoUrl: "",
        estimatedMinutes: st.estimatedMinutes || 0,
        complete: false,
        completedAt: null,
      })),
      bom: (src.bom || []).map((b) => ({
        id: diyId("bom"),
        item: b.item,
        quantity: b.quantity,
        unit: b.unit,
        unitPrice: b.unitPrice,
        supplier: b.supplier || "",
        owned: false,
        links: shoppingLinks(b.item),
      })),
      status: "planning",
      forkedFrom: { projectId: src.id, name: src.name },
      createdAt: new Date().toISOString(),
    };
    diyProjects(s, diyActor(ctx)).push(fork);
    saveDIY();
    return { ok: true, result: { project: projectSummary(fork), forkedFrom: fork.forkedFrom } };
  });
  // ─── The Workbench Drawer (approved look 2026-12-22) ──────────────
  // Drawer board/settings/step-meta/measurements/export/import plus
  // Trades escape hatch and Calendar session transfers. Progress is
  // confirmed ticks only (projectSummary); currency operator-chosen
  // or absent; measurements user-stated with unit; transfers are
  // server-confirmed + deduped or plainly record-only.
  function drawerSettings(s, userId) {
    if (!(s.drawerSettings instanceof Map)) s.drawerSettings = new Map();
    if (!s.drawerSettings.has(userId)) s.drawerSettings.set(userId, { currency: "", ownedTools: [] });
    return s.drawerSettings.get(userId);
  }
  function drawerReceipts(s) {
    if (!(s.drawerReceipts instanceof Map)) s.drawerReceipts = new Map();
    return s.drawerReceipts;
  }
  function drawerCall(ctx, key, params) {
    const fn = globalThis.__concordLensActions?.get?.(key);
    return typeof fn === "function" ? fn(ctx, { id: null, data: params, meta: {} }, params) : null;
  }
  function drawerProjectView(p) {
    const sum = projectSummary(p);
    return { ...sum, measurements: p.measurements || [], tradesJob: p.tradesJob || null };
  }

  registerLensAction("diy", "drawer-board", (ctx, _a, _params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = diyActor(ctx);
    const projects = diyProjects(s, userId).map(drawerProjectView);
    const catalog = livePublished(s).map((entry) => ({
      projectId: entry.project.id, name: entry.project.name, category: entry.project.category,
      difficulty: entry.project.difficulty, estimatedHours: entry.project.estimatedHours,
      stepCount: (entry.project.steps || []).length, publishedAt: entry.publishedAt,
      isMine: entry.owner === userId,
    }));
    return { ok: true, result: {
      projects, catalog, settings: drawerSettings(s, userId),
      aggregate: {
        projects: projects.length,
        inProgress: projects.filter((p) => p.status === "in_progress").length,
        planning: projects.filter((p) => p.status === "planning").length,
        completed: projects.filter((p) => p.status === "completed").length,
        stepsDone: projects.reduce((n, p) => n + p.completeSteps, 0),
        stepsTotal: projects.reduce((n, p) => n + p.stepCount, 0),
        materialsHave: projects.reduce((n, p) => n + p.bomOwnedCount, 0),
        materialsNeed: projects.reduce((n, p) => n + (p.bomLineCount - p.bomOwnedCount), 0),
      },
      note: "Progress counts server-confirmed step ticks only. Materials have/need follow the owned flag on each line.",
    } };
  });

  registerLensAction("diy", "drawer-settings", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const settings = drawerSettings(s, diyActor(ctx));
    const sCur = diyStrictStr(params.currency, 8, "Currency");
    const sTools = diyStrictList(params.ownedTools, 60, 80, "Owned tools");
    const sErr = diyFirstError(sCur, sTools);
    if (sErr) return { ok: false, error: sErr };
    let cur;
    if (sCur.value !== undefined) {
      cur = sCur.value.toUpperCase();
      if (cur && !/^[A-Z]{3}$/.test(cur)) return { ok: false, error: "Currency must be a 3-letter code (e.g. USD) or blank for no currency — prices are operator-entered either way." };
    }
    if (cur !== undefined) settings.currency = cur;
    if (sTools.value !== undefined) settings.ownedTools = sTools.value;
    saveDIY();
    return { ok: true, result: { settings }, note: settings.currency
      ? `Prices shown in ${settings.currency} — the code you chose; amounts are the ones you entered.`
      : "No currency chosen — amounts show as plain entered numbers." };
  });

  registerLensAction("diy", "drawer-step-meta", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = findProject(s, diyActor(ctx), params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    const step = (p.steps || []).find((st) => st.id === params.stepId);
    if (!step) return { ok: false, error: "step not found" };
    const mTools = diyStrictList(params.tools, 12, 80, "Step tools");
    const mNote = diyStrictStr(params.safetyNote, 300, "Safety note");
    const mErr = diyFirstError(mTools, mNote);
    if (mErr) return { ok: false, error: mErr };
    if (mTools.value !== undefined) step.tools = mTools.value;
    if (mNote.value !== undefined) step.safetyNote = mNote.value;
    saveDIY();
    return { ok: true, result: { project: drawerProjectView(p), step },
      note: "Tools and safety note saved on this step — the warning travels with the step it applies to." };
  });

  registerLensAction("diy", "drawer-measurement", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = findProject(s, diyActor(ctx), params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    if (params.deleteId !== undefined) {
      if (typeof params.deleteId !== "string" || !params.deleteId)
        {return { ok: false, error: "Measurement id must be text — nothing was removed." };}
      const before = (p.measurements || []).length;
      p.measurements = (p.measurements || []).filter((m) => m.id !== params.deleteId);
      if (p.measurements.length === before)
        {return { ok: false, error: "That measurement is not on this project — nothing was removed." };}
      saveDIY();
      return { ok: true, result: { project: drawerProjectView(p) }, note: "Measurement removed." };
    }
    const qLabel = diyStrictStr(params.label, 80, "Measurement label");
    const qUnit = diyStrictStr(params.unit, 12, "Measurement unit");
    const qSource = diyStrictStr(params.source, 80, "Measurement source");
    const qValue = diyStrictNum(params.value, "Measurement value", -Infinity);
    const qErr = diyFirstError(qLabel, qUnit, qSource, qValue);
    if (qErr) return { ok: false, error: qErr };
    const label = qLabel.value || "";
    const unit = qUnit.value || "";
    const value = qValue.value;
    if (!label) return { ok: false, error: "Name the measurement (e.g. Gate width)." };
    if (!unit) return { ok: false, error: "Give the unit (cm, in, mm…) — a bare number is not a measurement." };
    if (value === undefined) return { ok: false, error: "Measurement value must be a number." };
    if (!Array.isArray(p.measurements)) p.measurements = [];
    const source = qSource.value || "recorded by you";
    const identical = p.measurements.find((m) => m.label === label && m.value === value && m.unit === unit && (m.source || "recorded by you") === source);
    if (identical) {
      return { ok: true, result: { project: drawerProjectView(p), measurement: identical, deduped: true },
        note: `${label}: ${value} ${unit} was already recorded — no duplicate made.` };
    }
    const measurement = { id: diyId("meas"), label, value, unit, source, recordedAt: new Date().toISOString() };
    p.measurements.push(measurement);
    saveDIY();
    return { ok: true, result: { project: drawerProjectView(p), measurement },
      note: `${label}: ${value} ${unit}, recorded by you${measurement.source !== "recorded by you" ? ` (${measurement.source}, as stated)` : ""}. Concord did not measure it.` };
  });

  registerLensAction("diy", "drawer-export", (ctx, _a, _params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = diyActor(ctx);
    const payload = {
      provenance: "Provenance: DIY (The Workbench Drawer) export — your projects with steps, materials, measurements and settings. Prices are operator-entered in your chosen currency; progress is confirmed step ticks.",
      exportedAt: new Date().toISOString(),
      settings: drawerSettings(s, userId),
      projects: diyProjects(s, userId).map((p) => ({
        name: p.name, category: p.category, difficulty: p.difficulty, description: p.description,
        estimatedHours: p.estimatedHours, tags: p.tags, status: p.status,
        steps: (p.steps || []).map((st) => ({ title: st.title, text: st.text, estimatedMinutes: st.estimatedMinutes, complete: !!st.complete, tools: st.tools || [], safetyNote: st.safetyNote || "" })),
        bom: (p.bom || []).map((b) => ({ item: b.item, quantity: b.quantity, unit: b.unit, unitPrice: b.unitPrice, supplier: b.supplier, owned: !!b.owned })),
        measurements: p.measurements || [], cutList: p.cutList || null,
      })),
    };
    return { ok: true, result: { filename: "diy-workbench-drawer.json", content: JSON.stringify(payload, null, 2) } };
  });

  registerLensAction("diy", "drawer-import", (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = diyActor(ctx);
    const rows = Array.isArray(params.projects) ? params.projects : null;
    if (!rows) return { ok: false, error: "Import needs a projects array (a Workbench Drawer export works)." };
    const mine = diyProjects(s, userId);
    let imported = 0, deduped = 0;
    const rejected = [];
    // Nested rows share drawer guards (audit 7-10): a row with any
    // non-string/over-long/boolean-number/hex/null nested entry is
    // rejected WHOLE by row — never coerced, truncated, or invented.
    // Explicit 0 values are preserved as stated.
    const validateRow = (row) => {
      const fCat = diyStrictStr(row.category, 60, "Category");
      const fDesc = diyStrictStr(row.description, 2000, "Description");
      const fDiff = diyStrictStr(row.difficulty, 20, "Difficulty");
      const fHours = diyStrictNum(row.estimatedHours, "Estimated hours");
      const fTags = diyStrictList(row.tags, 12, 40, "Tags");
      const err = diyFirstError(fCat, fDesc, fDiff, fHours, fTags);
      if (err) return { error: err };
      if (fDiff.value && !DIFFICULTIES.includes(fDiff.value.toLowerCase()))
        {return { error: `Difficulty must be one of ${DIFFICULTIES.join(", ")}` };}
      const stepsIn = row.steps === undefined ? [] : row.steps;
      if (!Array.isArray(stepsIn) || stepsIn.length > 200) return { error: "Steps must be a list of at most 200" };
      const steps = [];
      for (let i = 0; i < stepsIn.length; i++) {
        const st = stepsIn[i];
        if (!st || typeof st !== "object" || Array.isArray(st)) return { error: `step ${i + 1} is not a step record` };
        const tTitle = diyStrictStr(st.title, 160, "Step title");
        const tText = diyStrictStr(st.text, 2000, "Step text");
        const tMins = diyStrictNum(st.estimatedMinutes, "Estimated minutes");
        const tComplete = diyStrictBool(st.complete, "Step complete");
        const tTools = diyStrictList(st.tools, 12, 80, "Step tools");
        const tSafety = diyStrictStr(st.safetyNote, 300, "Safety note");
        const tErr = diyFirstError(tTitle, tText, tMins, tComplete, tTools, tSafety);
        if (tErr) return { error: tErr };
        steps.push({
          id: diyId("step"), order: i + 1,
          title: tTitle.value || `Step ${i + 1}`, text: tText.value || "",
          photoUrl: "", resultPhotoUrl: "",
          estimatedMinutes: tMins.value === undefined ? 0 : Math.round(tMins.value),
          complete: tComplete.value === true,
          completedAt: tComplete.value === true ? new Date().toISOString() : null,
          tools: tTools.value || [], safetyNote: tSafety.value || "",
        });
      }
      const bomIn = row.bom === undefined ? [] : row.bom;
      if (!Array.isArray(bomIn) || bomIn.length > 200) return { error: "Materials must be a list of at most 200" };
      const bom = [];
      for (let i = 0; i < bomIn.length; i++) {
        const b = bomIn[i];
        if (!b || typeof b !== "object" || Array.isArray(b)) return { error: `material ${i + 1} is not a material record` };
        const bItem = diyStrictStr(b.item, 200, "Material name");
        const bQty = diyStrictNum(b.quantity, "Quantity");
        const bUnit = diyStrictStr(b.unit, 20, "Unit");
        const bPrice = diyStrictNum(b.unitPrice, "Unit price");
        const bSup = diyStrictStr(b.supplier, 120, "Supplier/source");
        const bOwned = diyStrictBool(b.owned, "Owned");
        const bErr = diyFirstError(bItem, bQty, bUnit, bPrice, bSup, bOwned);
        if (bErr) return { error: bErr };
        if (!bItem.value) return { error: `material ${i + 1} has no name` };
        bom.push({
          id: diyId("bom"), item: bItem.value,
          quantity: bQty.value === undefined ? 1 : bQty.value,
          unit: bUnit.value || "pcs",
          unitPrice: bPrice.value === undefined ? 0 : bPrice.value,
          supplier: bSup.value || "", owned: bOwned.value === true,
          links: shoppingLinks(bItem.value),
        });
      }
      const measIn = row.measurements === undefined ? [] : row.measurements;
      if (!Array.isArray(measIn) || measIn.length > 200) return { error: "Measurements must be a list of at most 200" };
      const measurements = [];
      for (let i = 0; i < measIn.length; i++) {
        const m = measIn[i];
        if (!m || typeof m !== "object" || Array.isArray(m)) return { error: `measurement ${i + 1} is not a measurement record` };
        const mLabel = diyStrictStr(m.label, 80, "Measurement label");
        const mUnit = diyStrictStr(m.unit, 12, "Measurement unit");
        const mSource = diyStrictStr(m.source, 80, "Measurement source");
        const mValue = diyStrictNum(m.value, "Measurement value", -Infinity);
        const mErr = diyFirstError(mLabel, mUnit, mSource, mValue);
        if (mErr) return { error: mErr };
        if (!mLabel.value || !mUnit.value || mValue.value === undefined)
          {return { error: `measurement ${i + 1} needs label, value and unit` };}
        measurements.push({ id: diyId("meas"), label: mLabel.value, value: mValue.value, unit: mUnit.value,
          source: mSource.value || "recorded by you", recordedAt: new Date().toISOString() });
      }
      return { value: {
        category: fCat.value || "Other",
        difficulty: fDiff.value ? fDiff.value.toLowerCase() : "intermediate",
        description: fDesc.value || "",
        estimatedHours: fHours.value === undefined ? 0 : fHours.value,
        tags: fTags.value || [], steps, bom, measurements,
      } };
    };
    rows.forEach((row, i) => {
      if (i >= 200) { rejected.push(`row ${i + 1}: over the 200-project import cap`); return; }
      if (!row || typeof row !== "object" || Array.isArray(row)) { rejected.push(`row ${i + 1}: not a project record`); return; }
      const iName = diyStrictStr(row.name, 200, "Project name");
      if (iName.error) { rejected.push(`row ${i + 1}: ${iName.error}`); return; }
      const name = iName.value || "";
      if (!name) { rejected.push(`row ${i + 1}: no project name`); return; }
      if (mine.some((p) => p.name.toLowerCase() === name.toLowerCase())) { deduped++; return; }
      const v = validateRow(row);
      if (v.error) { rejected.push(`row ${i + 1}: ${v.error}`); return; }
      const project = {
        id: diyId("proj"), name, ...v.value,
        cutList: null, status: "planning", forkedFrom: null, createdAt: new Date().toISOString(),
      };
      const done = project.steps.filter((st) => st.complete).length;
      project.status = done === 0 ? "planning" : done >= project.steps.length && project.steps.length > 0 ? "completed" : "in_progress";
      mine.push(project);
      imported++;
    });
    saveDIY();
    return { ok: true, result: { imported, deduped, rejected },
      note: `Import: ${imported} imported, ${deduped} already in your drawer (deduped by name), ${rejected.length} rejected${rejected.length ? ` (${rejected.join("; ")})` : ""}.` };
  });

  registerLensAction("diy", "drawer-trades", async (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = diyActor(ctx);
    const p = findProject(s, userId, params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    const fCust = diyStrictStr(params.customerName, 120, "Customer name");
    if (fCust.error) return { ok: false, error: fCust.error };
    const receipts = drawerReceipts(s);
    const key = `trades:${userId}:${p.id}`;
    if (receipts.has(key)) {
      const r = receipts.get(key);
      // Re-verify the receipt against Trades itself (audit 7-10): a
      // deleted job or an unverifiable list is NOT confirmed, and no
      // duplicate job is silently created either.
      const listed = await drawerCall(ctx, "trades.job-list", {});
      const jobs = listed?.result?.jobs;
      if (!listed?.ok || !Array.isArray(jobs)) {
        return { ok: true, result: { confirmed: false, deduped: false, jobNumber: r.jobNumber },
          note: `A Trades receipt (${r.jobNumber}) exists but Trades could not verify the job is still there — not confirmed, and no duplicate was made. Open Trades to check.` };
      }
      if (!jobs.some((j) => j.id === r.jobId || j.number === r.jobNumber)) {
        receipts.delete(key);
        if (p.tradesJob?.jobId === r.jobId) p.tradesJob = null;
        saveDIY();
        return { ok: true, result: { confirmed: false, deduped: false, jobNumber: r.jobNumber },
          note: `Job ${r.jobNumber} is no longer in Trades (deleted there) — the stale receipt was cleared and no duplicate was made. Send again if you still want the handoff.` };
      }
      return { ok: true, result: { confirmed: true, deduped: true, jobNumber: r.jobNumber },
        note: `Already in Trades as ${r.jobNumber} — verified there, sending again made no duplicate. Nothing was sent to any tradesperson; the job sits on your own Trades desk.` };
    }
    const customerName = fCust.value || "Me (DIY handoff)";
    const listed = await drawerCall(ctx, "trades.customer-list", {});
    let customer = (listed?.result?.customers || []).find((c) => String(c.name).toLowerCase() === customerName.toLowerCase()) || null;
    if (!customer) {
      const created = await drawerCall(ctx, "trades.customer-upsert", { name: customerName, notes: "Created from DIY Workbench Drawer handoff." });
      customer = created?.result?.customer || null;
    }
    if (!customer) {
      return { ok: true, result: { confirmed: false, recordOnly: true },
        note: "Trades did not confirm — record-only here, not sent anywhere. Your project is unchanged; try again or open Trades." };
    }
    const summary = projectSummary(p);
    const description = `Too big for DIY: "${p.name}" (${p.category}, ${p.difficulty}, est. ${p.estimatedHours}h, ${summary.completeSteps}/${summary.stepCount} steps done, ${summary.bomLineCount - summary.bomOwnedCount} materials still needed). Handed over from DIY (The Workbench Drawer) project ${p.id}; original stays in the drawer. Quote requested — no price agreed here.`.slice(0, 500);
    const jobRes = await drawerCall(ctx, "trades.job-create", { customerId: customer.id, description, estimatedHours: p.estimatedHours });
    const job = jobRes?.result?.job;
    if (!job) {
      return { ok: true, result: { confirmed: false, recordOnly: true },
        note: "Trades did not confirm the job — record-only here, not sent anywhere." };
    }
    receipts.set(key, { jobId: job.id, jobNumber: job.number, at: new Date().toISOString() });
    p.tradesJob = { jobId: job.id, jobNumber: job.number, handedOverAt: new Date().toISOString() };
    saveDIY();
    return { ok: true, result: { confirmed: true, deduped: false, jobNumber: job.number, jobId: job.id },
      note: `In Trades as ${job.number} on your own desk, with the project summary attached. No tradesperson was contacted and no quote exists yet — that happens in Trades.` };
  });

  registerLensAction("diy", "drawer-calendar", async (ctx, _a, params = {}) => {
    const s = getDIYState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = diyActor(ctx);
    const p = findProject(s, userId, params.projectId);
    if (!p) return { ok: false, error: "project not found" };
    const fDate = diyStrictStr(params.date, 10, "Session date");
    if (fDate.error) return { ok: false, error: fDate.error };
    const date = fDate.value || "";
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    const valid = m && (() => { const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]; })();
    if (!valid) return { ok: false, error: "Give a real date (YYYY-MM-DD) for the build session." };
    const cTitle = diyStrictStr(params.title, 120, "Session title");
    if (cTitle.error) return { ok: false, error: cTitle.error };
    const title = cTitle.value || `Build session: ${p.name}`;
    const receipts = drawerReceipts(s);
    const key = `calendar:${userId}:${p.id}:${date}:${title.toLowerCase()}`;
    const marker = `diy-drawer:${p.id}:${date}:${title.toLowerCase()}`;
    if (receipts.has(key)) {
      // Stale-receipt heal (Docs/Whiteboard pattern): re-verify against
      // Calendar; only a conclusive search (total <= returned) with no
      // live event clears the receipt, then exactly one is recreated.
      const existing = receipts.get(key);
      const search = globalThis.__concordLensActions?.get?.("calendar.events-search");
      let verifiedAlive = false;
      if (search) {
        let alive = false; let conclusive = true;
        for (const query of [title, existing.marker || marker]) {
          try {
            const sr = await drawerCall(ctx, "calendar.events-search", { query, limit: 100 });
            if (!sr || sr.ok === false) { conclusive = false; continue; }
            const events = sr?.result?.events || sr?.events || [];
            const total = sr?.result?.total ?? sr?.total;
            if (events.some((e) => (existing.eventId && e.id === existing.eventId) || String(e.description || "").includes(existing.marker || marker))) { alive = true; verifiedAlive = true; }
            if (typeof total !== "number" || total > events.length) conclusive = false;
          } catch (_e) { conclusive = false; }
        }
        if (!alive && conclusive) receipts.delete(key);
      }
      if (receipts.has(key) && verifiedAlive) {
        return { ok: true, result: { confirmed: true, deduped: true },
          note: "Already in Calendar for that project, date and title — verified alive, no duplicate made. No push reminder is claimed." };
      }
      if (receipts.has(key)) {
        return { ok: true, result: { confirmed: false, deduped: false },
          note: "A Calendar receipt exists for that project, date and title but Calendar search could not verify the session is still there — it may have been moved or deleted. No duplicate was made and no reminder is confirmed." };
      }
    }
    const res = await drawerCall(ctx, "calendar.events-create", {
      title,
      start: `${date}T10:00:00.000Z`, end: `${date}T12:00:00.000Z`, allDay: false,
      description: `DIY build session for "${p.name}" from The Workbench Drawer (project ${p.id}). [${marker}]`,
    });
    const event = res?.result?.event || res?.event;
    if (!res?.ok || !event) {
      return { ok: true, result: { confirmed: false, recordOnly: true },
        note: "Calendar did not confirm — record-only here. No reminder is claimed." };
    }
    receipts.set(key, { eventId: event.id || null, marker, at: new Date().toISOString() });
    saveDIY();
    return { ok: true, result: { confirmed: true, deduped: false },
      note: `Build session in Calendar for ${date}. Server-confirmed and deduped; no push reminder is claimed.` };
  });

  // Full-collector export: own projects exactly once (steps/materials/
  // measurements/settings basis), raw state leg excluded so no other
  // user's drawer or receipt internals ride along.
  registerLensExportProvider("diy", (ctx) => {
    const s = getDIYState();
    if (!s) return [];
    const userId = diyActor(ctx);
    const settings = drawerSettings(s, userId);
    return diyProjects(s, userId).map((p) => {
      const sum = projectSummary(p);
      return {
        id: p.id, type: "diy-project", title: p.name,
        content: `${p.name} — ${sum.completeSteps}/${sum.stepCount} steps ticked, ${sum.bomOwnedCount}/${sum.bomLineCount} materials have. Prices operator-entered${settings.currency ? ` in ${settings.currency}` : " (no currency chosen)"}.`,
        data: {
          name: p.name, category: p.category, difficulty: p.difficulty, description: p.description,
          estimatedHours: p.estimatedHours, tags: p.tags, status: p.status,
          progressPct: sum.progressPct, completeSteps: sum.completeSteps, stepCount: sum.stepCount,
          currency: settings.currency || null,
          steps: (p.steps || []).map((st) => ({ title: st.title, text: st.text, estimatedMinutes: st.estimatedMinutes, complete: !!st.complete, tools: st.tools || [], safetyNote: st.safetyNote || "" })),
          bom: (p.bom || []).map((b) => ({ item: b.item, quantity: b.quantity, unit: b.unit, unitPrice: b.unitPrice, supplier: b.supplier, owned: !!b.owned })),
          measurements: p.measurements || [], cutList: p.cutList || null,
          createdAt: p.createdAt,
        },
      };
    });
  }, { excludeStateLeg: true });

}
