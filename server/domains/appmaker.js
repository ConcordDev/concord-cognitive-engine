// server/domains/appmaker.js
// Domain actions for app building/prototyping: scaffold generation,
// UI complexity measurement, and wireframe validation.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { assessPublicUrl, fetchPublicUrl, PUBLIC_URL_BLOCKED } from "../lib/public-fetch.js";
import { APPMAKER_PREVIEW_RUNTIME, APPMAKER_RUNTIME_VERSION } from "../lib/appmaker-preview-runtime.js";
import { registerLensExportProvider } from "../lib/lens-export.js";

export default function registerAppmakerActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  /**
   * scaffoldApp
   * Generate app scaffold structure from a spec. Builds component tree,
   * route mapping, and state management plan.
   * artifact.data.spec = { pages: [{ name, path, components: [{ type, props?, children? }] }], auth?: bool }
   * params.framework = "react" | "vue" | "svelte" (default "react")
   */
  registerLensAction("app-maker", "scaffoldApp", (ctx, artifact, params) => {
  try {
    const spec = artifact.data?.spec || {};
    const pages = spec.pages || [];
    const framework = params.framework || "react";
    const hasAuth = spec.auth !== false;

    if (pages.length === 0) return { ok: true, result: { message: "No pages defined in spec." } };

    // Build component tree with deduplication
    const componentRegistry = {};
    let totalComponents = 0;

    function walkComponents(comps, parentPath) {
      const nodes = [];
      for (const comp of comps || []) {
        totalComponents++;
        const id = `${parentPath}/${comp.type || "Unknown"}`;
        const node = {
          type: comp.type || "Unknown",
          path: id,
          props: Object.keys(comp.props || {}),
          childCount: (comp.children || []).length,
          children: walkComponents(comp.children, id),
        };
        nodes.push(node);

        // Track component reuse
        const key = comp.type || "Unknown";
        if (!componentRegistry[key]) componentRegistry[key] = { count: 0, locations: [] };
        componentRegistry[key].count++;
        componentRegistry[key].locations.push(parentPath);
      }
      return nodes;
    }

    // Build route map
    const routes = pages.map(page => {
      const tree = walkComponents(page.components, `/${page.name}`);
      const isDynamic = (page.path || "").includes(":");
      const paramNames = ((page.path || "").match(/:(\w+)/g) || []).map(p => p.slice(1));
      return {
        name: page.name,
        path: page.path || `/${page.name.toLowerCase()}`,
        dynamic: isDynamic,
        params: paramNames,
        componentTree: tree,
        componentCount: tree.reduce(function countNodes(sum, n) {
          return sum + 1 + n.children.reduce(countNodes, 0);
        }, 0),
      };
    });

    // Compute max nesting depth
    function maxDepth(nodes) {
      if (!nodes || nodes.length === 0) return 0;
      return 1 + Math.max(...nodes.map(n => maxDepth(n.children)));
    }
    const deepestNesting = Math.max(...routes.map(r => maxDepth(r.componentTree)));

    // State management plan: identify shared state from component reuse
    const sharedComponents = Object.entries(componentRegistry)
      .filter(([, info]) => info.count > 1)
      .map(([type, info]) => ({ type, reuseCount: info.count, locations: info.locations }));

    const stateSlices = [];
    if (hasAuth) stateSlices.push({ name: "auth", fields: ["user", "token", "isAuthenticated"], scope: "global" });
    stateSlices.push({ name: "ui", fields: ["theme", "sidebarOpen", "loading"], scope: "global" });

    // Infer data slices from page names
    const pageDataSlices = pages.map(p => ({
      name: p.name.toLowerCase(),
      fields: ["items", "loading", "error", "pagination"],
      scope: "page",
    }));
    stateSlices.push(...pageDataSlices);

    // Generate file structure
    const files = [];
    const srcDir = framework === "svelte" ? "src" : "src";
    files.push({ path: `${srcDir}/App.${framework === "svelte" ? "svelte" : framework === "vue" ? "vue" : "jsx"}`, type: "root" });
    files.push({ path: `${srcDir}/router.${framework === "vue" ? "js" : "jsx"}`, type: "routing" });
    if (hasAuth) files.push({ path: `${srcDir}/auth/AuthProvider.${framework === "svelte" ? "svelte" : "jsx"}`, type: "auth" });
    for (const route of routes) {
      files.push({ path: `${srcDir}/pages/${route.name}.${framework === "svelte" ? "svelte" : framework === "vue" ? "vue" : "jsx"}`, type: "page" });
    }
    for (const [type] of Object.entries(componentRegistry)) {
      files.push({ path: `${srcDir}/components/${type}.${framework === "svelte" ? "svelte" : framework === "vue" ? "vue" : "jsx"}`, type: "component" });
    }
    files.push({ path: `${srcDir}/store/index.js`, type: "state" });
    for (const slice of stateSlices) {
      files.push({ path: `${srcDir}/store/${slice.name}.js`, type: "state-slice" });
    }

    // Complexity estimate
    const estimatedLOC = totalComponents * 45 + routes.length * 30 + stateSlices.length * 25 + (hasAuth ? 120 : 0);

    artifact.data.scaffold = { files, routes: routes.map(r => ({ name: r.name, path: r.path })) };

    return {
      ok: true, result: {
        framework,
        routes,
        componentRegistry: Object.entries(componentRegistry).map(([type, info]) => ({ type, ...info })),
        stateManagement: { slices: stateSlices, sharedComponents },
        fileStructure: files,
        metrics: {
          totalPages: pages.length,
          totalComponents,
          uniqueComponents: Object.keys(componentRegistry).length,
          maxNestingDepth: deepestNesting,
          totalFiles: files.length,
          estimatedLOC,
          hasAuth,
        },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * uiComplexity
   * Measure UI complexity: widget count, nesting depth, interaction paths,
   * and cognitive load estimation.
   * artifact.data.screens = [{ name, widgets: [{ type, interactive?, children? }] }]
   */
  registerLensAction("app-maker", "uiComplexity", (ctx, artifact, params) => {
  try {
    const screens = artifact.data?.screens || [];
    if (screens.length === 0) return { ok: true, result: { message: "No screens to analyze." } };

    const interactiveTypes = new Set(["button", "input", "select", "checkbox", "radio", "slider", "toggle", "link", "dropdown", "datepicker", "form"]);

    const screenMetrics = screens.map(screen => {
      let widgetCount = 0;
      let interactiveCount = 0;
      let maxDepth = 0;
      const typeFrequency = {};

      function walk(widgets, depth) {
        for (const w of widgets || []) {
          widgetCount++;
          const wType = (w.type || "unknown").toLowerCase();
          typeFrequency[wType] = (typeFrequency[wType] || 0) + 1;
          if (w.interactive || interactiveTypes.has(wType)) interactiveCount++;
          if (depth > maxDepth) maxDepth = depth;
          walk(w.children, depth + 1);
        }
      }
      walk(screen.widgets, 1);

      // Interaction paths: approximate as permutations of interactive elements
      // bounded by typical user flows (sequential interactions)
      const interactionPaths = interactiveCount <= 1 ? interactiveCount
        : Math.min(interactiveCount * (interactiveCount - 1), 100);

      // Cognitive load estimation (based on Miller's Law and Hick's Law)
      // Miller's Law: 7 +/- 2 items for working memory
      // Hick's Law: decision time = log2(n + 1)
      const millerOverload = widgetCount > 9 ? (widgetCount - 9) / 9 : 0;
      const hicksDecisionTime = interactiveCount > 0 ? Math.log2(interactiveCount + 1) : 0;
      const depthPenalty = maxDepth > 3 ? (maxDepth - 3) * 0.15 : 0;

      // Composite cognitive load score (0-1 scale, higher = more complex)
      const cognitiveLoad = Math.min(1, (millerOverload * 0.4 + hicksDecisionTime / 7 * 0.35 + depthPenalty * 0.25));

      return {
        name: screen.name,
        widgetCount,
        interactiveCount,
        maxNestingDepth: maxDepth,
        interactionPaths,
        typeDistribution: typeFrequency,
        cognitiveLoad: Math.round(cognitiveLoad * 10000) / 100,
        cognitiveLevel: cognitiveLoad > 0.7 ? "overloaded" : cognitiveLoad > 0.4 ? "moderate" : "manageable",
      };
    });

    // Global metrics
    const totalWidgets = screenMetrics.reduce((s, m) => s + m.widgetCount, 0);
    const totalInteractive = screenMetrics.reduce((s, m) => s + m.interactiveCount, 0);
    const avgWidgetsPerScreen = totalWidgets / screenMetrics.length;
    const maxDepthOverall = Math.max(...screenMetrics.map(m => m.maxNestingDepth));
    const avgCognitiveLoad = screenMetrics.reduce((s, m) => s + m.cognitiveLoad, 0) / screenMetrics.length;

    // Consistency score: standard deviation of widget counts across screens
    const widgetStdDev = Math.sqrt(
      screenMetrics.reduce((s, m) => s + Math.pow(m.widgetCount - avgWidgetsPerScreen, 2), 0) / screenMetrics.length
    );
    const consistencyScore = avgWidgetsPerScreen > 0
      ? Math.max(0, 100 - (widgetStdDev / avgWidgetsPerScreen) * 100)
      : 100;

    return {
      ok: true, result: {
        screens: screenMetrics,
        globalMetrics: {
          totalScreens: screens.length,
          totalWidgets,
          totalInteractiveElements: totalInteractive,
          avgWidgetsPerScreen: Math.round(avgWidgetsPerScreen * 100) / 100,
          maxNestingDepth: maxDepthOverall,
          avgCognitiveLoad: Math.round(avgCognitiveLoad * 100) / 100,
          consistencyScore: Math.round(consistencyScore * 100) / 100,
        },
        recommendations: [
          ...(avgCognitiveLoad > 60 ? ["Reduce visual density — average cognitive load is high"] : []),
          ...(maxDepthOverall > 4 ? [`Max nesting depth is ${maxDepthOverall} — flatten component hierarchy`] : []),
          ...(consistencyScore < 50 ? ["High variance in widget counts across screens — consider more consistent layouts"] : []),
          ...(totalInteractive > totalWidgets * 0.7 ? ["Very high ratio of interactive elements — consider grouping related controls"] : []),
        ],
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * wireframeValidate
   * Validate wireframe consistency: check navigation completeness, identify
   * dead-end screens, and assess action coverage.
   * artifact.data.wireframe = { screens: [{ name, links: [targetScreen], actions: [{ type, target? }] }] }
   */
  registerLensAction("app-maker", "wireframeValidate", (ctx, artifact, params) => {
  try {
    const wireframe = artifact.data?.wireframe || {};
    const screens = wireframe.screens || [];
    if (screens.length === 0) return { ok: true, result: { message: "No wireframe screens to validate." } };

    const screenNames = new Set(screens.map(s => s.name));
    const issues = [];

    // Build navigation graph
    const navGraph = {};
    const inDegree = {};
    for (const name of screenNames) {
      navGraph[name] = new Set();
      inDegree[name] = 0;
    }

    for (const screen of screens) {
      const links = screen.links || [];
      const actions = screen.actions || [];
      const targets = [...links, ...actions.filter(a => a.target).map(a => a.target)];

      for (const target of targets) {
        if (!screenNames.has(target)) {
          issues.push({ type: "broken_link", screen: screen.name, target, severity: "error" });
        } else {
          navGraph[screen.name].add(target);
          inDegree[target]++;
        }
      }
    }

    // Detect dead-end screens (no outgoing links except to self)
    const deadEnds = [];
    for (const screen of screens) {
      const outgoing = [...(navGraph[screen.name] || [])].filter(t => t !== screen.name);
      if (outgoing.length === 0) {
        deadEnds.push(screen.name);
        issues.push({ type: "dead_end", screen: screen.name, severity: "warning" });
      }
    }

    // Detect orphan screens (no incoming links, except the entry/home screen)
    const entryScreen = screens[0]?.name;
    const orphans = [];
    for (const [name, deg] of Object.entries(inDegree)) {
      if (deg === 0 && name !== entryScreen) {
        orphans.push(name);
        issues.push({ type: "orphan_screen", screen: name, severity: "warning" });
      }
    }

    // Navigation completeness: BFS from entry to check reachability
    const reachable = new Set();
    if (entryScreen) {
      const queue = [entryScreen];
      reachable.add(entryScreen);
      while (queue.length > 0) {
        const current = queue.shift();
        for (const neighbor of navGraph[current] || []) {
          if (!reachable.has(neighbor)) {
            reachable.add(neighbor);
            queue.push(neighbor);
          }
        }
      }
    }
    const unreachable = [...screenNames].filter(s => !reachable.has(s));
    for (const s of unreachable) {
      issues.push({ type: "unreachable", screen: s, severity: "error" });
    }

    // Action coverage: check that common actions are present
    const requiredActionTypes = new Set(["navigate", "submit", "cancel", "back"]);
    const allActionTypes = new Set();
    for (const screen of screens) {
      for (const action of screen.actions || []) {
        allActionTypes.add(action.type);
      }
    }
    const missingActionTypes = [...requiredActionTypes].filter(a => !allActionTypes.has(a));
    if (missingActionTypes.length > 0) {
      issues.push({ type: "missing_action_types", missingTypes: missingActionTypes, severity: "info" });
    }

    // Screen-level action coverage
    const screenCoverage = screens.map(screen => {
      const actionTypes = new Set((screen.actions || []).map(a => a.type));
      const hasNavigation = (screen.links || []).length > 0 || actionTypes.has("navigate");
      return {
        name: screen.name,
        linkCount: (screen.links || []).length,
        actionCount: (screen.actions || []).length,
        hasNavigation,
        actionTypes: [...actionTypes],
      };
    });

    // Compute navigation depth (longest shortest path from entry)
    let maxNavDepth = 0;
    if (entryScreen) {
      const distances = { [entryScreen]: 0 };
      const bfsQueue = [entryScreen];
      while (bfsQueue.length > 0) {
        const current = bfsQueue.shift();
        for (const neighbor of navGraph[current] || []) {
          if (distances[neighbor] === undefined) {
            distances[neighbor] = distances[current] + 1;
            maxNavDepth = Math.max(maxNavDepth, distances[neighbor]);
            bfsQueue.push(neighbor);
          }
        }
      }
    }

    const navigationCompleteness = screenNames.size > 0
      ? Math.round((reachable.size / screenNames.size) * 10000) / 100
      : 100;

    return {
      ok: true, result: {
        valid: issues.filter(i => i.severity === "error").length === 0,
        issues,
        summary: {
          totalScreens: screens.length,
          reachableScreens: reachable.size,
          deadEndScreens: deadEnds.length,
          orphanScreens: orphans.length,
          unreachableScreens: unreachable.length,
          navigationCompleteness,
          maxNavigationDepth: maxNavDepth,
          errorCount: issues.filter(i => i.severity === "error").length,
          warningCount: issues.filter(i => i.severity === "warning").length,
        },
        screenCoverage,
        deadEnds,
        orphans,
        unreachable,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ───────────────────────────────────────────────────────────────────
  // No-code builder substrate — per-user, STATE-backed.
  // Each user owns a set of "projects". A project carries:
  //   pages:       canvas page layouts (visual editor)
  //   dataModel:   tables + fields + relations (data-model designer)
  //   workflows:   event → action rules (workflow builder)
  //   connectors:  external API/data-source bindings
  //   versions:    immutable snapshots (version history)
  //   deployment:  { url, status, deployedAt } (publish = snapshot only;
  //                `url` is always null — no hosting infra is wired up)
  // ───────────────────────────────────────────────────────────────────

  function getAppState() {
    const STATE = globalThis._concordSTATE || (globalThis._concordSTATE = {});
    if (!STATE.appMakerLens) STATE.appMakerLens = {};
    const s = STATE.appMakerLens;
    if (!(s.projects instanceof Map)) s.projects = new Map();   // userId -> Array<project>
    return s;
  }
  function saveAppState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const amId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const amNow = () => new Date().toISOString();
  const amActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  // Create returns `{ project: { id } }` / `{ graph: { id } }`. Get and delete
  // used to read only projectId/graphId, so a caller holding that id got
  // project_not_found / graph_not_found for a record that was still in the list.
  function amRecordId(params, key) {
    const named = params?.[key];
    if (named != null && String(named).trim()) return String(named);
    if (params?.id != null && String(params.id).trim()) return String(params.id);
    return "";
  }
  const amClean = (v, max = 160) => String(v == null ? "" : v).trim().slice(0, max);
  // Standing family (Figma refine 15/50): strict/atomic, no coercion.
  // Legacy records already stored are read back byte-for-byte; only
  // new writes are refused. amStr: undefined/null -> {value:""} when
  // optional; non-string or over-long -> error (never "[object Object]",
  // never silent truncation).
  const amErr = (message) => ({ ok: false, error: "invalid_input", message });
  function amStr(v, max, label, required = false) {
    if (v === undefined || v === null) return required ? { error: `${label} is required.` } : { value: "" };
    if (typeof v !== "string") return { error: `${label} must be text.` };
    const value = v.trim();
    if (required && !value) return { error: `${label} is required.` };
    if (value.length > max) return { error: `${label} is too long (${max} characters max) — nothing was saved.` };
    return { value };
  }
  const amBool = (v, label, dflt) => v === undefined ? { value: dflt }
    : typeof v === "boolean" ? { value: v } : { error: `${label} must be true or false.` };
  const amNum = (v, label, min, max) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max)
    ? { value: v } : { error: `${label} must be a real number between ${min} and ${max}.` };
  const amObj = (v) => v && typeof v === "object" && !Array.isArray(v);
  function amUrl(v, label) {
    if (typeof v !== "string" || !v.trim() || v.trim().length > 400) return { error: `${label} must be a public http(s) URL.` };
    let u; try { u = new URL(v.trim()); } catch { return { error: `${label} must be a public http(s) URL.` }; }
    if (u.protocol !== "http:" && u.protocol !== "https:") return { error: `${label} must start with http:// or https:// — other schemes are refused.` };
    return { value: v.trim() };
  }
  const amCivil = (v) => {
    if (typeof v !== "string") return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!m) return null;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return (d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]) ? v : null;
  };
  const amList = (m, k) => { if (!m.has(k)) m.set(k, []); return m.get(k); };

  function emptyProject(name) {
    return {
      id: amId("proj"),
      name: amClean(name || "Untitled App", 80) || "Untitled App",
      createdAt: amNow(),
      updatedAt: amNow(),
      pages: [{ id: amId("page"), name: "Home", route: "/", elements: [] }],
      dataModel: { tables: [], relations: [] },
      workflows: [],
      connectors: [],
      versions: [],
      componentLibrary: [],
      deployment: { status: "undeployed", url: null, deployedAt: null },
    };
  }
  function findProject(s, userId, projectId) {
    return (s.projects.get(userId) || []).find((p) => p.id === projectId) || null;
  }

  // Reusable component library palette — used by editor + library macros.
  const ELEMENT_PALETTE = [
    { type: "button", label: "Button", category: "input", w: 120, h: 40 },
    { type: "input", label: "Text Input", category: "input", w: 220, h: 40 },
    { type: "text", label: "Text", category: "display", w: 200, h: 28 },
    { type: "heading", label: "Heading", category: "display", w: 280, h: 44 },
    { type: "image", label: "Image", category: "display", w: 200, h: 160 },
    { type: "table", label: "Data Table", category: "data", w: 480, h: 280 },
    { type: "list", label: "List", category: "data", w: 320, h: 240 },
    { type: "card", label: "Card", category: "container", w: 280, h: 200 },
    { type: "container", label: "Container", category: "container", w: 400, h: 300 },
    { type: "form", label: "Form", category: "input", w: 340, h: 320 },
    { type: "chart", label: "Chart", category: "data", w: 400, h: 260 },
    { type: "nav", label: "Navigation", category: "container", w: 800, h: 56 },
  ];
  const FIELD_TYPES = ["text", "number", "boolean", "date", "email", "url", "json", "reference", "image"];

  /**
   * project.create — create a new no-code project for the user.
   */
  registerLensAction("app-maker", "projectCreate", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const userId = amActor(ctx);
      const nameS = amStr(params?.name ?? artifact?.data?.name, 80, "App name");
      if (nameS.error) return amErr(nameS.error);
      const tplS = amStr(params?.template, 40, "Template");
      if (tplS.error) return amErr(tplS.error);
      const proj = emptyProject(nameS.value || "Untitled App");
      if (tplS.value) proj.template = tplS.value;
      amList(s.projects, userId).unshift(proj);
      saveAppState();
      return { ok: true, result: { project: proj } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * project.list — list all projects for the user.
   */
  registerLensAction("app-maker", "projectList", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const userId = amActor(ctx);
      const projects = (s.projects.get(userId) || []).map((p) => ({
        id: p.id, name: p.name, createdAt: p.createdAt, updatedAt: p.updatedAt,
        pageCount: p.pages.length, tableCount: p.dataModel.tables.length,
        workflowCount: p.workflows.length, connectorCount: p.connectors.length,
        versionCount: p.versions.length, deployment: p.deployment,
      }));
      return { ok: true, result: { projects, count: projects.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * project.get — fetch one full project.
   */
  registerLensAction("app-maker", "projectGet", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), amRecordId(params, "projectId"));
      if (!proj) return { ok: false, error: "project_not_found" };
      return { ok: true, result: { project: proj } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * project.duplicate — clone a project (version history / app duplication).
   */
  registerLensAction("app-maker", "projectDuplicate", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const userId = amActor(ctx);
      const src = findProject(s, userId, params?.projectId);
      if (!src) return { ok: false, error: "project_not_found" };
      const copy = JSON.parse(JSON.stringify(src));
      copy.id = amId("proj");
      copy.name = `${src.name} (copy)`;
      copy.createdAt = amNow();
      copy.updatedAt = amNow();
      copy.versions = [];
      delete copy.importedFrom; delete copy.importHash;
      copy.deployment = { status: "undeployed", url: null, deployedAt: null };
      amList(s.projects, userId).unshift(copy);
      saveAppState();
      return { ok: true, result: { project: copy } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * project.rename — rename an existing project. F10: no rename control existed
   * anywhere in Studio; this is the backend half of adding one.
   */
  registerLensAction("app-maker", "projectRename", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const userId = amActor(ctx);
      const proj = findProject(s, userId, amRecordId(params, "projectId"));
      if (!proj) return { ok: false, error: "project_not_found" };
      const nameS = amStr(params?.name, 80, "App name", true);
      if (nameS.error) return { ok: false, error: "name_required", message: nameS.error };
      const name = nameS.value;
      proj.name = name;
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { project: proj } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * project.delete
   */
  registerLensAction("app-maker", "projectDelete", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const userId = amActor(ctx);
      const arr = s.projects.get(userId) || [];
      const projectId = amRecordId(params, "projectId");
      const idx = arr.findIndex((p) => p.id === projectId);
      if (idx < 0) return { ok: false, error: "project_not_found" };
      arr.splice(idx, 1);
      if (s.kitReceipts instanceof Map) {
        for (const k of [...s.kitReceipts.keys()]) if (k.startsWith(`calendar:${userId}:${projectId}:`)) s.kitReceipts.delete(k);
      }
      let listingsRemoved = 0;
      if (Array.isArray(s.componentMarket)) {
        const before = s.componentMarket.length;
        s.componentMarket = s.componentMarket.filter((l) => !(l.publisherId === userId && l.sourceProjectId === projectId));
        listingsRemoved = before - s.componentMarket.length;
      }
      saveAppState();
      return { ok: true, result: { deleted: projectId, listingsRemoved } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ─── Visual drag-and-drop editor ──────────────────────────────────

  /**
   * editor.palette — element palette for the visual editor.
   */
  registerLensAction("app-maker", "editorPalette", () => {
    return { ok: true, result: { palette: ELEMENT_PALETTE } };
  });

  /**
   * editor.addPage — add a page to a project.
   */
  registerLensAction("app-maker", "editorAddPage", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const nameS = amStr(params?.name, 60, "Page name");
      if (nameS.error) return amErr(nameS.error);
      const name = nameS.value || `Page ${proj.pages.length + 1}`;
      const routeS = amStr(params?.route, 60, "Page route");
      if (routeS.error) return amErr(routeS.error);
      const route = routeS.value || `/${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "page"}`;
      if (!/^\/[A-Za-z0-9/_-]*$/.test(route)) return amErr("Page route must start with / and contain only letters, numbers, - _ /.");
      if (proj.pages.some((pg) => pg.route === route)) return amErr(`A page already uses route ${route}.`);
      const page = { id: amId("page"), name, route, elements: [] };
      proj.pages.push(page);
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { page, pages: proj.pages } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });


  // Validate a page's elements atomically. Returns {elements} sanitized
  // or {error}. Binding refs must resolve inside the project (ghost
  // refs refused); binding label is derived server-side, never trusted.
  function amValidateElements(proj, raw) {
    if (!Array.isArray(raw)) return { error: "Elements must be a list." };
    if (raw.length > 500) return { error: "A page holds at most 500 parts — nothing was saved." };
    const seen = new Set(); const out = [];
    for (const el of raw) {
      if (!amObj(el)) return { error: "Each part must be an object." };
      const idS = amStr(el.id, 80, "Part id");
      if (idS.error) return idS;
      const id = idS.value || amId("el");
      if (seen.has(id)) return { error: `Duplicate part id ${id} — nothing was saved.` };
      seen.add(id);
      if (!ELEMENT_PALETTE.some((e) => e.type === el.type)) return { error: `Unknown part type ${JSON.stringify(el.type)}.` };
      const geo = {};
      for (const [k, min, max] of [["x", -10000, 10000], ["y", -10000, 10000], ["w", 1, 10000], ["h", 1, 10000]]) {
        const n = amNum(el[k], `Part ${k}`, min, max);
        if (n.error) return n;
        geo[k] = n.value;
      }
      if (el.props !== undefined && !amObj(el.props)) return { error: "Part props must be an object." };
      const props = {};
      for (const [k, v] of Object.entries(el.props || {})) {
        if (["label", "text", "placeholder"].includes(k)) {
          const s = amStr(v, 300, `Part ${k}`);
          if (s.error) return s;
          props[k] = s.value;
        } else if (k === "src") {
          if (v === "" || v === undefined) { props.src = ""; continue; }
          if (typeof v === "string" && v.startsWith("data:image/")) { if (v.length > 200000) return { error: "Image data is too large." }; props.src = v; continue; }
          const u = amUrl(v, "Image source");
          if (u.error) return u;
          props.src = u.value;
        } else if (typeof v === "string" && v.length <= 300) props[k] = v;
        else if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) props[k] = v;
        else return { error: `Part prop ${k} must be short text, a number, or true/false.` };
      }
      const rec = { id, type: el.type, ...geo, props };
      if (el.binding !== undefined && el.binding !== null) {
        if (!amObj(el.binding)) return { error: "Part binding must be an object." };
        const b = el.binding;
        if (b.kind !== "table" && b.kind !== "connector") return { error: "Binding kind must be table or connector." };
        const refS = amStr(b.refId, 80, "Binding source", true);
        if (refS.error) return refS;
        const src = b.kind === "table"
          ? (proj.dataModel?.tables || []).find((x) => x.id === refS.value)
          : (proj.connectors || []).find((x) => x.id === refS.value);
        if (!src) return { error: `Binding source ${refS.value} does not exist in this app — nothing was saved.` };
        const qS = amStr(b.query, 400, "Binding query");
        if (qS.error) return qS;
        rec.binding = { kind: b.kind, refId: refS.value, label: src.name, query: qS.value, boundAt: amNow() };
      }
      out.push(rec);
    }
    return { elements: out };
  }

  /**
   * editor.savePage — persist the full element layout of a page.
   * params.elements = [{ id, type, x, y, w, h, props }]
   */
  registerLensAction("app-maker", "editorSavePage", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const page = proj.pages.find((p) => p.id === params?.pageId);
      if (!page) return { ok: false, error: "page_not_found" };
      const checked = amValidateElements(proj, params?.elements);
      if (checked.error) return amErr(checked.error);
      const nameS = amStr(params?.name, 60, "Page name");
      if (nameS.error) return amErr(nameS.error);
      page.elements = checked.elements;
      if (nameS.value) page.name = nameS.value;
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { page, elementCount: page.elements.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * editor.deletePage
   */
  registerLensAction("app-maker", "editorDeletePage", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      if (proj.pages.length <= 1) return { ok: false, error: "cannot_delete_last_page" };
      const idx = proj.pages.findIndex((p) => p.id === params?.pageId);
      if (idx < 0) return { ok: false, error: "page_not_found" };
      proj.pages.splice(idx, 1);
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { pages: proj.pages } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ─── Data-model designer ──────────────────────────────────────────

  /**
   * data.fieldTypes — available field types for the data modeler.
   */
  registerLensAction("app-maker", "dataFieldTypes", () => {
    return { ok: true, result: { fieldTypes: FIELD_TYPES } };
  });

  /**
   * data.addTable — add a table to the project data model.
   */
  registerLensAction("app-maker", "dataAddTable", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const nameS = amStr(params?.name, 50, "Table name");
      if (nameS.error) return amErr(nameS.error);
      const name = nameS.value || `Table${proj.dataModel.tables.length + 1}`;
      if (proj.dataModel.tables.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
        return { ok: false, error: "table_name_exists" };
      }
      const table = {
        id: amId("tbl"),
        name,
        fields: [{ id: amId("fld"), name: "id", type: "text", required: true, primary: true }],
      };
      proj.dataModel.tables.push(table);
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { table, dataModel: proj.dataModel } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * data.saveTable — replace a table's fields (the field editor).
   * params.fields = [{ name, type, required }]
   */
  registerLensAction("app-maker", "dataSaveTable", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const table = proj.dataModel.tables.find((t) => t.id === params?.tableId);
      if (!table) return { ok: false, error: "table_not_found" };
      if (!Array.isArray(params?.fields) || !params.fields.length) return amErr("A table needs at least one field — nothing was saved.");
      if (params.fields.length > 80) return amErr("A table holds at most 80 fields — nothing was saved.");
      const seenF = new Set(); const fields = [];
      for (const f of params.fields) {
        if (!amObj(f)) return amErr("Each field must be an object.");
        const fnS = amStr(f.name, 50, "Field name", true);
        if (fnS.error) return amErr(fnS.error);
        if (seenF.has(fnS.value.toLowerCase())) return amErr(`Duplicate field name ${fnS.value}.`);
        seenF.add(fnS.value.toLowerCase());
        if (!FIELD_TYPES.includes(f.type)) return amErr(`Unknown field type ${JSON.stringify(f.type)}.`);
        const req = amBool(f.required, "Field required", false);
        if (req.error) return amErr(req.error);
        const pri = amBool(f.primary, "Field primary", false);
        if (pri.error) return amErr(pri.error);
        const fidS = amStr(f.id, 80, "Field id");
        if (fidS.error) return amErr(fidS.error);
        fields.push({ id: fidS.value || amId("fld"), name: fnS.value, type: f.type, required: req.value, primary: pri.value });
      }
      const tnameS = amStr(params?.name, 50, "Table name");
      if (tnameS.error) return amErr(tnameS.error);
      if (tnameS.value && proj.dataModel.tables.some((x) => x.id !== table.id && x.name.toLowerCase() === tnameS.value.toLowerCase())) {
        return { ok: false, error: "table_name_exists" };
      }
      table.fields = fields;
      if (tnameS.value) table.name = tnameS.value;
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { table } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * data.deleteTable
   */
  registerLensAction("app-maker", "dataDeleteTable", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const idx = proj.dataModel.tables.findIndex((t) => t.id === params?.tableId);
      if (idx < 0) return { ok: false, error: "table_not_found" };
      const removed = proj.dataModel.tables.splice(idx, 1)[0];
      proj.dataModel.relations = proj.dataModel.relations.filter(
        (r) => r.fromTable !== removed.id && r.toTable !== removed.id
      );
      let bindingsRemoved = 0;
      for (const pg of proj.pages || []) {for (const el of pg.elements || []) {
        if (el.binding?.kind === "table" && el.binding.refId === removed.id) { delete el.binding; bindingsRemoved++; }
      }}
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { dataModel: proj.dataModel, bindingsRemoved } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * data.addRelation — link two tables (one-to-many / many-to-many / one-to-one).
   */
  registerLensAction("app-maker", "dataAddRelation", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const tables = proj.dataModel.tables;
      const from = tables.find((t) => t.id === params?.fromTable);
      const to = tables.find((t) => t.id === params?.toTable);
      if (!from || !to) return { ok: false, error: "table_not_found" };
      if (from.id === to.id) return amErr("A table cannot relate to itself.");
      const kind = params?.kind === undefined ? "one-to-many" : params.kind;
      if (!["one-to-one", "one-to-many", "many-to-many"].includes(kind)) return amErr(`Unknown relation kind ${JSON.stringify(params?.kind)}.`);
      const labelS = amStr(params?.label, 80, "Relation label");
      if (labelS.error) return amErr(labelS.error);
      const existingRel = proj.dataModel.relations.find((r) => r.fromTable === from.id && r.toTable === to.id && r.kind === kind);
      if (existingRel) return { ok: true, result: { relation: existingRel, dataModel: proj.dataModel, deduped: true } };
      const rel = {
        id: amId("rel"),
        fromTable: from.id, toTable: to.id,
        fromName: from.name, toName: to.name,
        kind,
        label: labelS.value || `${from.name} → ${to.name}`,
      };
      proj.dataModel.relations.push(rel);
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { relation: rel, dataModel: proj.dataModel } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * data.deleteRelation
   */
  registerLensAction("app-maker", "dataDeleteRelation", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const idx = proj.dataModel.relations.findIndex((r) => r.id === params?.relationId);
      if (idx < 0) return { ok: false, error: "relation_not_found" };
      proj.dataModel.relations.splice(idx, 1);
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { dataModel: proj.dataModel } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ─── Workflow / event-action builder ──────────────────────────────

  const WORKFLOW_TRIGGERS = ["button_click", "page_load", "form_submit", "row_created", "row_updated", "schedule", "input_change"];
  const WORKFLOW_ACTIONS = ["create_row", "update_row", "delete_row", "navigate", "show_toast", "call_api", "send_email", "set_state"];

  /**
   * workflow.options — trigger + action vocabularies for the builder.
   */
  registerLensAction("app-maker", "workflowOptions", () => {
    return { ok: true, result: { triggers: WORKFLOW_TRIGGERS, actions: WORKFLOW_ACTIONS } };
  });

  /**
   * workflow.save — create or update a workflow rule.
   * params.workflow = { id?, name, trigger, steps: [{ action, target?, params? }] }
   */
  registerLensAction("app-maker", "workflowSave", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const wf = params?.workflow;
      if (!amObj(wf)) return amErr("Workflow must be an object.");
      if (wf.id !== undefined && !(typeof wf.id === "string" && proj.workflows.some((w) => w.id === wf.id))) {
        return { ok: false, error: "workflow_not_found", message: "That workflow does not exist in this app." };
      }
      const wnameS = amStr(wf.name, 80, "Workflow name");
      if (wnameS.error) return amErr(wnameS.error);
      const trigger = wf.trigger === undefined ? "button_click" : wf.trigger;
      if (!WORKFLOW_TRIGGERS.includes(trigger)) return amErr(`Unknown workflow trigger ${JSON.stringify(wf.trigger)}.`);
      const enabled = amBool(wf.enabled, "Workflow enabled", true);
      if (enabled.error) return amErr(enabled.error);
      if (wf.steps !== undefined && !Array.isArray(wf.steps)) return amErr("Workflow steps must be a list.");
      if ((wf.steps || []).length > 30) return amErr("A workflow holds at most 30 steps.");
      const steps = [];
      for (const st of wf.steps || []) {
        if (!amObj(st)) return amErr("Each workflow step must be an object.");
        if (!WORKFLOW_ACTIONS.includes(st.action)) return amErr(`Unknown workflow action ${JSON.stringify(st.action)}.`);
        const targetS = amStr(st.target, 80, "Workflow target");
        if (targetS.error) return amErr(targetS.error);
        // Workflow targets are NAMES by preview-runtime design (main
        // contract): preview speaks honestly for an unknown navigate/
        // call_api target and bridges row steps by name with an honest
        // timeout. Ghost-ref strictness belongs on bindings/relations,
        // whose refs must resolve — not on workflow target names.
        const cfg = st.params !== undefined ? st.params : st.config;
        if (cfg !== undefined && !amObj(cfg)) return amErr("Workflow step config must be an object.");
        const sidS = amStr(st.id, 80, "Step id");
        if (sidS.error) return amErr(sidS.error);
        steps.push({ id: sidS.value || amId("step"), action: st.action, target: targetS.value, config: cfg || {} });
      }
      const record = {
        id: wf.id || amId("wf"),
        name: wnameS.value || "Untitled Workflow",
        trigger,
        enabled: enabled.value,
        steps,
        updatedAt: amNow(),
      };
      const existing = proj.workflows.findIndex((w) => w.id === record.id);
      if (existing >= 0) proj.workflows[existing] = record;
      else proj.workflows.push(record);
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { workflow: record, workflows: proj.workflows } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * workflow.delete
   */
  registerLensAction("app-maker", "workflowDelete", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const idx = proj.workflows.findIndex((w) => w.id === params?.workflowId);
      if (idx < 0) return { ok: false, error: "workflow_not_found" };
      proj.workflows.splice(idx, 1);
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { workflows: proj.workflows } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ─── Live preview ─────────────────────────────────────────────────

  /**
   * preview.render — produce a self-contained static HTML document for the
   * project so the frontend can drop it into an iframe via srcDoc.
   * params.pageId optional — defaults to first page.
   */
  registerLensAction("app-maker", "previewRender", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const page = params?.pageId
        ? proj.pages.find((p) => p.id === params.pageId)
        : proj.pages[0];
      if (!page) return { ok: false, error: "page_not_found" };

      const esc = (v) => String(v == null ? "" : v)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

      function renderEl(el) {
        const props = el.props || {};
        const base = `position:absolute;left:${el.x}px;top:${el.y}px;width:${el.w}px;height:${el.h}px;box-sizing:border-box;`;
        const label = esc(props.label || props.text || el.type);
        switch (el.type) {
          case "button":
            return `<button style="${base}border:1px solid #06b6d4;background:#0e7490;color:#fff;border-radius:6px;cursor:pointer;">${label}</button>`;
          case "input":
            return `<input placeholder="${esc(props.placeholder || label)}" style="${base}border:1px solid #334155;background:#0f172a;color:#e2e8f0;border-radius:6px;padding:0 10px;"/>`;
          case "heading":
            return `<h2 style="${base}margin:0;color:#f1f5f9;font:600 22px system-ui;display:flex;align-items:center;">${label}</h2>`;
          case "text":
            return `<p style="${base}margin:0;color:#cbd5e1;font:14px system-ui;">${label}</p>`;
          case "image":
            return `<div style="${base}background:#1e293b url('${esc(props.src || "")}') center/cover;border:1px solid #334155;border-radius:6px;display:flex;align-items:center;justify-content:center;color:#64748b;font:12px system-ui;">${props.src ? "" : "Image"}</div>`;
          case "card":
            return `<div style="${base}background:#1e293b;border:1px solid #334155;border-radius:10px;padding:14px;color:#e2e8f0;font:14px system-ui;">${label}</div>`;
          case "table":
            return `<div style="${base}background:#0f172a;border:1px solid #334155;border-radius:8px;overflow:hidden;font:13px system-ui;color:#cbd5e1;"><div style="background:#1e293b;padding:8px 12px;border-bottom:1px solid #334155;font-weight:600;">${label}</div><div style="padding:8px 12px;color:#64748b;">Row · Row · Row</div></div>`;
          case "form":
            return `<form style="${base}background:#1e293b;border:1px solid #334155;border-radius:10px;padding:14px;display:flex;flex-direction:column;gap:8px;"><strong style="color:#f1f5f9;font:600 14px system-ui;">${label}</strong><div style="height:32px;background:#0f172a;border:1px solid #334155;border-radius:6px;"></div><div style="height:32px;background:#0f172a;border:1px solid #334155;border-radius:6px;"></div></form>`;
          case "nav":
            return `<nav style="${base}background:#1e293b;border-bottom:1px solid #334155;display:flex;align-items:center;gap:18px;padding:0 18px;color:#94a3b8;font:13px system-ui;">${label} · Home · About · Contact</nav>`;
          case "chart":
            return `<div style="${base}background:#0f172a;border:1px solid #334155;border-radius:8px;display:flex;align-items:flex-end;gap:6px;padding:14px;">${[40, 70, 30, 90, 55, 75].map((h) => `<div style="flex:1;height:${h}%;background:#06b6d4;border-radius:3px 3px 0 0;"></div>`).join("")}</div>`;
          case "list":
            return `<div style="${base}background:#0f172a;border:1px solid #334155;border-radius:8px;padding:8px;font:13px system-ui;color:#cbd5e1;">${[1, 2, 3].map((i) => `<div style="padding:6px 8px;border-bottom:1px solid #1e293b;">${esc(label)} item ${i}</div>`).join("")}</div>`;
          default:
            return `<div style="${base}background:#1e293b;border:1px dashed #475569;border-radius:8px;display:flex;align-items:center;justify-content:center;color:#64748b;font:12px system-ui;">${label}</div>`;
        }
      }

      // FIX-app-maker-001 (S1, display leg): surface each element's data
      // binding as a caption under its box. Bindings resolve LIVE from the
      // project (a renamed table shows its new name; a removed source names
      // itself removed instead of posing as live). Tables are schema-only
      // in this domain — the caption carries the table's field names, not
      // invented rows. Unbound elements get no caption and render exactly
      // as before.
      function boundCaption(el) {
        const b = el.binding;
        if (!b || typeof b !== "object" || !b.refId) return "";
        let text = null;
        if (b.kind === "table") {
          const tbl = (proj.dataModel?.tables || []).find((t) => t.id === b.refId);
          if (tbl) {
            const fields = (tbl.fields || []).map((f) => f?.name).filter(Boolean).slice(0, 12);
            text = `Data: ${tbl.name}${fields.length ? ` — ${fields.join(", ")}` : ""}`;
          }
        } else if (b.kind === "connector") {
          const conn = (proj.connectors || []).find((c) => c.id === b.refId);
          if (conn) text = `Data: ${conn.name} — ${conn.kind} · ${conn.method}`;
        }
        if (text === null) text = `Data: ${b.label || "source"} — source removed`;
        const top = (Number.isFinite(+el.y) ? +el.y : 0) + (Number.isFinite(+el.h) ? +el.h : 40) + 2;
        const left = Number.isFinite(+el.x) ? +el.x : 0;
        const width = Number.isFinite(+el.w) ? +el.w : 120;
        return `\n<div data-binding-caption="1" data-caption-for="${esc(el.id)}" style="position:absolute;left:${left}px;top:${top}px;width:${width}px;font:10px system-ui;color:#67e8f9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(text)}</div>`;
      }

      // FIX-app-maker-001 (S2): every element root carries its id so the
      // preview runtime can attach behaviour; every page renders into its
      // own container (only the requested page visible without JS — the
      // runtime toggles containers for in-preview navigation).
      const renderTagged = (el) => renderEl(el).replace(/^<(\w+)/, `<$1 data-el-id="${esc(el.id)}"`);
      const pageBlock = (p) => {
        const inner = (p.elements || []).map((el) => renderTagged(el) + boundCaption(el)).join("\n");
        const hidden = p.id === page.id ? "" : "display:none;";
        return `<div data-am-page="${esc(p.id)}" style="position:relative;width:100%;min-height:100vh;${hidden}">${inner || '<p style="color:#64748b;padding:40px;font:14px system-ui;">Empty page — drag elements onto the canvas.</p>'}</div>`;
      };
      const body = proj.pages.map(pageBlock).join("\n");

      // The bootstrap: the project's own declarative content as DATA (the
      // runtime interprets it; user content is never emitted as code).
      // Connectors are reduced to id/name/kind/method — endpoints and
      // credential material never enter the preview document.
      const bootstrap = {
        v: 1,
        runtime: APPMAKER_RUNTIME_VERSION,
        projectId: proj.id,
        pageId: page.id,
        pages: proj.pages.map((p) => ({
          id: p.id, name: p.name, route: p.route,
          elements: (p.elements || []).map((el) => ({
            id: el.id, type: el.type, props: el.props || {},
            ...(el.binding ? { binding: el.binding } : {}),
          })),
        })),
        workflows: (proj.workflows || []).filter((w) => w.enabled !== false).map((w) => ({
          id: w.id, name: w.name, trigger: w.trigger,
          steps: (w.steps || []).map((s) => ({ action: s.action, target: s.target || "", config: s.config || {} })),
        })),
        tables: (proj.dataModel?.tables || []).map((t) => ({
          id: t.id, name: t.name,
          fields: (t.fields || []).map((f) => ({ name: f.name, type: f.type })),
        })),
        connectors: (proj.connectors || []).map((c) => ({ id: c.id, name: c.name, kind: c.kind, method: c.method })),
      };
      const bootstrapJson = JSON.stringify(bootstrap).replace(/</g, "\\u003c");
      const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https: data:; connect-src 'none'; form-action 'none'";
      const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><title>${esc(proj.name)} — ${esc(page.name)}</title></head>` +
        `<body style="margin:0;background:#020617;font-family:system-ui;min-height:100vh;">` +
        `<div style="position:relative;width:100%;min-height:100vh;">${body}</div>` +
        `<script type="application/json" id="am-bootstrap">${bootstrapJson}</script>` +
        `<script>${APPMAKER_PREVIEW_RUNTIME}</script>` +
        `</body></html>`;

      return {
        ok: true,
        result: {
          html,
          runtime: bootstrap,
          page: { id: page.id, name: page.name, route: page.route, elementCount: (page.elements || []).length },
          pages: proj.pages.map((p) => ({ id: p.id, name: p.name, route: p.route })),
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ─── Preview data store (FIX-app-maker-001 S4) ────────────────────
  // The F1 data copy, concretely: app-maker tables are schema-only (the
  // domain holds no row records), so the preview copy is a SESSION-SCOPED
  // EPHEMERAL store. Rows exist only inside a preview session, are created
  // only by the preview's own table actions, and live in a module-level
  // Map — never in the persisted app state, never touching project data.
  const previewSessions = new Map(); // `${userId}:${projectId}:${sessionId}` -> { tables: Map<name, rows[]>, touchedAt }
  const PREVIEW_ROW_CAP = 500;
  const PREVIEW_SESSIONS_PER_USER = 50;
  const PREVIEW_SESSION_IDLE_MS = 30 * 60 * 1000;

  function previewSessionFor(userId, projectId, sessionId, create) {
    const now = Date.now();
    for (const [key, sess] of previewSessions) {
      if (now - sess.touchedAt > PREVIEW_SESSION_IDLE_MS) previewSessions.delete(key);
    }
    const key = `${userId}:${projectId}:${sessionId}`;
    let sess = previewSessions.get(key);
    if (!sess && create) {
      const mine = [...previewSessions.keys()].filter((k) => k.startsWith(`${userId}:`));
      if (mine.length >= PREVIEW_SESSIONS_PER_USER) previewSessions.delete(mine[0]);
      sess = { tables: new Map(), touchedAt: now };
      previewSessions.set(key, sess);
    }
    if (sess) sess.touchedAt = now;
    return sess || null;
  }

  function cleanPreviewRow(tbl, values) {
    const fields = new Map((tbl.fields || []).map((f) => [f.name, f]));
    const row = {};
    for (const [k, v] of Object.entries(values || {})) {
      if (k === "id" || k === "createdAt" || k === "updatedAt") continue;
      if (!fields.has(k)) return { error: `unknown field '${k}' for table '${tbl.name}'` };
      if (typeof v === "string" && v.length > 5000) return { error: `field '${k}' is too long (5000 characters max)` };
      if (v !== null && !["string", "number", "boolean"].includes(typeof v)) return { error: `field '${k}' must be a string, number or boolean` };
      if (typeof v === "number" && !Number.isFinite(v)) return { error: `field '${k}' must be a real number` };
      const ft = fields.get(k)?.type;
      if (v !== null && ft === "number" && typeof v !== "number") return { error: `field '${k}' is a number field — give a real number` };
      if (v !== null && ft === "boolean" && typeof v !== "boolean") return { error: `field '${k}' is a boolean field — give true or false` };
      if (v !== null && ft === "date" && !amCivil(v)) return { error: `field '${k}' is a date field — give a real date (YYYY-MM-DD)` };
      if (v !== null && ft === "url" && amUrl(v, `field '${k}'`).error) return { error: `field '${k}' must be an http(s) URL` };
      row[k] = v;
    }
    if (JSON.stringify(row).length > 16384) return { error: "row is too large (16 KB max)" };
    return { row };
  }

  /**
   * preview.bridge — one table action from the preview frame, relayed by
   * the Studio parent under the owner's session (S3). Re-validates
   * everything here: the frame's payload is untrusted by construction.
   * Returns the table's full row set so the runtime can re-render.
   */
  registerLensAction("app-maker", "previewBridge", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      const userId = amActor(ctx);
      const proj = findProject(s, userId, params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const sessionId = String(params?.sessionId || "");
      if (!sessionId || sessionId.length > 64 || !/^[A-Za-z0-9_-]+$/.test(sessionId)) {
        return { ok: false, error: "a valid preview session id is required" };
      }
      const action = String(params?.action || "");
      if (!["create_row", "update_row", "delete_row"].includes(action)) {
        return { ok: false, error: `'${action}' is not a preview table action` };
      }
      const tableName = String(params?.table || "");
      const tbl = (proj.dataModel?.tables || []).find((t) => t.name === tableName || t.id === tableName);
      if (!tbl) return { ok: false, error: `no table named '${tableName}' in this app` };
      const config = params?.config && typeof params.config === "object" && !Array.isArray(params.config) ? params.config : {};
      const sess = previewSessionFor(userId, proj.id, sessionId, true);
      if (!sess.tables.has(tbl.name)) sess.tables.set(tbl.name, []);
      const rows = sess.tables.get(tbl.name);

      if (action === "create_row") {
        if (rows.length >= PREVIEW_ROW_CAP) return { ok: false, error: `preview table '${tbl.name}' is full (${PREVIEW_ROW_CAP} rows)` };
        const values = config.values && typeof config.values === "object" && !Array.isArray(config.values) ? config.values : config;
        const { row, error } = cleanPreviewRow(tbl, values);
        if (error) return { ok: false, error };
        const stored = { id: amId("row"), ...row, createdAt: amNow() };
        rows.push(stored);
        return { ok: true, result: { table: tbl.name, row: stored, rows: [...rows] } };
      }
      const rowId = String(config.id || "");
      const idx = rows.findIndex((r) => r.id === rowId);
      if (!rowId || idx === -1) return { ok: false, error: `no row '${rowId || "(missing id)"}' in preview table '${tbl.name}'` };
      if (action === "update_row") {
        const values = config.values && typeof config.values === "object" && !Array.isArray(config.values) ? config.values : config;
        const { row, error } = cleanPreviewRow(tbl, values);
        if (error) return { ok: false, error };
        rows[idx] = { ...rows[idx], ...row, updatedAt: amNow() };
        return { ok: true, result: { table: tbl.name, row: rows[idx], rows: [...rows] } };
      }
      const [removed] = rows.splice(idx, 1);
      return { ok: true, result: { table: tbl.name, row: removed, rows: [...rows] } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /** preview.sessionClose — drop a preview session's ephemeral rows. */
  registerLensAction("app-maker", "previewSessionClose", (ctx, artifact, params) => {
    try {
      const userId = amActor(ctx);
      const key = `${userId}:${String(params?.projectId || "")}:${String(params?.sessionId || "")}`;
      const closed = previewSessions.delete(key);
      return { ok: true, result: { closed } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ─── Publish → snapshot (honest: no hosting infra exists) ─────────
  //
  // There is no reverse proxy, wildcard DNS, or static-hosting backend
  // wired up anywhere in this codebase. Earlier code synthesized a
  // `https://<slug>-<buildId>.apps.concord-os.org` string and presented
  // it as a live, resolvable deployment — that URL was never actually
  // served by anything and 404s for every visitor. "Publish" here does
  // the one thing that IS real: snapshot the project's pages/data
  // model/workflows into a restorable version. The snapshot remains
  // viewable in this lens's own Preview tab (previewRender), which is
  // a genuine renderer. `url` stays null until real hosting exists.

  /**
   * deploy.publish — snapshots the current project into a restorable
   * version and marks it "snapshotted". Does NOT provision any hosted
   * URL (none exists) — see note above.
   */
  registerLensAction("app-maker", "deployPublish", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      if (!proj.pages.length) return { ok: false, error: "no_pages_to_deploy" };
      const labelS = amStr(params?.label, 60, "Snapshot label");
      if (labelS.error) return amErr(labelS.error);
      const snapBody = JSON.stringify({ pages: proj.pages, dataModel: proj.dataModel, workflows: proj.workflows.map(({ updatedAt, ...w }) => w), connectors: proj.connectors });
      const latest = (proj.versions || [])[0];
      if (latest && JSON.stringify(latest.snapshot) === snapBody && (!labelS.value || latest.label === labelS.value)) {
        return { ok: true, result: { deployment: proj.deployment, version: { id: latest.id, label: latest.label }, deduped: true,
          note: "Nothing changed since the last snapshot — no duplicate made." } };
      }
      const buildId = Math.random().toString(36).slice(2, 8);
      const version = {
        id: amId("ver"),
        label: labelS.value || `Snapshot ${proj.versions.length + 1}`,
        createdAt: amNow(),
        snapshot: JSON.parse(snapBody),
        deployUrl: null,
      };
      proj.versions.unshift(version);
      if (proj.versions.length > 50) proj.versions.length = 50;
      proj.deployment = {
        status: "snapshotted",
        url: null,
        deployedAt: amNow(),
        buildId,
        pageCount: proj.pages.length,
      };
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { deployment: proj.deployment, version: { id: version.id, label: version.label } } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * deploy.status — current deployment status.
   */
  registerLensAction("app-maker", "deployStatus", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      return { ok: true, result: { deployment: proj.deployment } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ─── Version history ──────────────────────────────────────────────

  /**
   * version.snapshot — manually snapshot the current project state.
   */
  registerLensAction("app-maker", "versionSnapshot", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const labelS = amStr(params?.label, 60, "Snapshot label");
      if (labelS.error) return amErr(labelS.error);
      const snapBody = JSON.stringify({ pages: proj.pages, dataModel: proj.dataModel, workflows: proj.workflows.map(({ updatedAt, ...w }) => w), connectors: proj.connectors });
      const latest = (proj.versions || [])[0];
      if (latest && JSON.stringify(latest.snapshot) === snapBody && (!labelS.value || latest.label === labelS.value)) {
        return { ok: true, result: { version: { id: latest.id, label: latest.label, createdAt: latest.createdAt }, deduped: true } };
      }
      const version = {
        id: amId("ver"),
        label: labelS.value || `Snapshot ${proj.versions.length + 1}`,
        createdAt: amNow(),
        snapshot: JSON.parse(JSON.stringify({
          pages: proj.pages, dataModel: proj.dataModel,
          workflows: proj.workflows.map(({ updatedAt, ...w }) => w), connectors: proj.connectors,
        })),
      };
      proj.versions.unshift(version);
      if (proj.versions.length > 50) proj.versions.length = 50;
      saveAppState();
      return { ok: true, result: { version: { id: version.id, label: version.label, createdAt: version.createdAt } } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * version.list — list version snapshots (history).
   */
  registerLensAction("app-maker", "versionList", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const versions = proj.versions.map((v) => ({
        id: v.id, label: v.label, createdAt: v.createdAt,
        deployUrl: v.deployUrl || null,
        pageCount: v.snapshot?.pages?.length || 0,
        tableCount: v.snapshot?.dataModel?.tables?.length || 0,
      }));
      return { ok: true, result: { versions, count: versions.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * version.restore — roll the project back to a snapshot.
   */
  registerLensAction("app-maker", "versionRestore", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const ver = proj.versions.find((v) => v.id === params?.versionId);
      if (!ver || !ver.snapshot) return { ok: false, error: "version_not_found" };
      // Snapshot current state before overwriting so restore is reversible.
      proj.versions.unshift({
        id: amId("ver"),
        label: `Auto-save before restore`,
        createdAt: amNow(),
        snapshot: JSON.parse(JSON.stringify({
          pages: proj.pages, dataModel: proj.dataModel,
          workflows: proj.workflows.map(({ updatedAt, ...w }) => w), connectors: proj.connectors,
        })),
      });
      const snap = JSON.parse(JSON.stringify(ver.snapshot));
      proj.pages = snap.pages || proj.pages;
      proj.dataModel = snap.dataModel || proj.dataModel;
      proj.workflows = snap.workflows || proj.workflows;
      proj.connectors = snap.connectors || proj.connectors;
      proj.updatedAt = amNow();
      if (proj.versions.length > 50) proj.versions.length = 50;
      saveAppState();
      return { ok: true, result: { project: proj } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ─── Reusable component library + styling ─────────────────────────

  /**
   * library.save — save a styled element as a reusable component.
   * params.component = { name, baseType, props, style }
   */
  registerLensAction("app-maker", "librarySave", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const c = params?.component;
      if (!amObj(c)) return amErr("Component must be an object.");
      if (c.id !== undefined && !(typeof c.id === "string" && proj.componentLibrary.some((x) => x.id === c.id))) {
        return { ok: false, error: "component_not_found" };
      }
      const cnameS = amStr(c.name, 60, "Component name");
      if (cnameS.error) return amErr(cnameS.error);
      const baseType = c.baseType === undefined ? "container" : c.baseType;
      if (!ELEMENT_PALETTE.some((e) => e.type === baseType)) return amErr(`Unknown component base type ${JSON.stringify(c.baseType)}.`);
      if (c.props !== undefined && !amObj(c.props)) return amErr("Component props must be an object.");
      if (c.style !== undefined && !amObj(c.style)) return amErr("Component style must be an object.");
      for (const [k, v] of Object.entries(c.props || {})) {
        if (k === "src" && v && amUrl(v, "Component image source").error && !(typeof v === "string" && v.startsWith("data:image/"))) return amErr("Component image source must be an http(s) URL.");
        if (["label", "text"].includes(k) && amStr(v, 300, `Component ${k}`).error) return amErr(`Component ${k} must be short text.`);
      }
      const record = {
        id: c.id || amId("cmp"),
        name: cnameS.value || "Component",
        baseType,
        props: c.props || {},
        style: c.style || {},
        updatedAt: amNow(),
      };
      const idx = proj.componentLibrary.findIndex((x) => x.id === record.id);
      if (idx >= 0) proj.componentLibrary[idx] = record;
      else proj.componentLibrary.push(record);
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { component: record, library: proj.componentLibrary } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * library.list — reusable component library for the project.
   */
  registerLensAction("app-maker", "libraryList", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      return { ok: true, result: { library: proj.componentLibrary, count: proj.componentLibrary.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * library.delete
   */
  registerLensAction("app-maker", "libraryDelete", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const idx = proj.componentLibrary.findIndex((x) => x.id === params?.componentId);
      if (idx < 0) return { ok: false, error: "component_not_found" };
      proj.componentLibrary.splice(idx, 1);
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { library: proj.componentLibrary } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ─── API / data-source connectors ─────────────────────────────────

  const CONNECTOR_KINDS = [
    { kind: "rest", label: "REST API", authModes: ["none", "api_key", "bearer"] },
    { kind: "graphql", label: "GraphQL", authModes: ["none", "bearer"] },
    { kind: "google_sheet", label: "Google Sheet", authModes: ["api_key"] },
    { kind: "airtable", label: "Airtable", authModes: ["api_key"] },
    { kind: "postgres", label: "PostgreSQL", authModes: ["connection_string"] },
    { kind: "webhook", label: "Webhook", authModes: ["none"] },
  ];

  /**
   * connector.kinds — supported data-source connector types.
   */
  registerLensAction("app-maker", "connectorKinds", () => {
    return { ok: true, result: { kinds: CONNECTOR_KINDS } };
  });

  /**
   * connector.save — bind an external API/data-source to the project.
   * params.connector = { id?, name, kind, endpoint, authMode, method }
   */
  registerLensAction("app-maker", "connectorSave", async (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const c = params?.connector;
      if (!amObj(c)) return amErr("Connector must be an object.");
      if (c.id !== undefined && !(typeof c.id === "string" && proj.connectors.some((x) => x.id === c.id))) {
        return { ok: false, error: "connector_not_found" };
      }
      const kindEntry = CONNECTOR_KINDS.find((k) => k.kind === c.kind);
      if (!kindEntry) return { ok: false, error: "unknown_connector_kind" };
      const epS = amUrl(c.endpoint, "Connector endpoint");
      if (epS.error) return amErr(epS.error);
      const endpoint = epS.value;
      const cnameS = amStr(c.name, 60, "Connector name");
      if (cnameS.error) return amErr(cnameS.error);
      const method = c.method === undefined ? "GET" : c.method;
      if (!["GET", "POST", "PUT", "DELETE", "PATCH"].includes(method)) return amErr(`Unknown connector method ${JSON.stringify(c.method)}.`);
      const authMode = c.authMode === undefined ? kindEntry.authModes[0] : c.authMode;
      if (!kindEntry.authModes.includes(authMode)) return amErr(`Auth mode ${JSON.stringify(c.authMode)} is not available for ${kindEntry.label}.`);
      if (c.credential !== undefined && c.credential !== null && typeof c.credential !== "string") return amErr("Credential must be text.");
      // INC-75: reject private/link-local/loopback/metadata hosts before they
      // are stored. The probe is guarded too; this stops the target being
      // saved in the first place.
      const assessed = await assessPublicUrl(endpoint);
      if (!assessed.ok) return { ok: false, error: PUBLIC_URL_BLOCKED };
      const record = {
        id: c.id || amId("conn"),
        name: cnameS.value || kindEntry.label,
        kind: c.kind,
        endpoint,
        method,
        authMode,
        // Credentials masked — never stored plaintext beyond a label hint.
        credentialHint: c.credential ? `••••${String(c.credential).slice(-4)}` : null,
        status: "configured",
        updatedAt: amNow(),
      };
      const idx = proj.connectors.findIndex((x) => x.id === record.id);
      if (idx >= 0) proj.connectors[idx] = record;
      else proj.connectors.push(record);
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { connector: record, connectors: proj.connectors } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * connector.list
   */
  registerLensAction("app-maker", "connectorList", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      return { ok: true, result: { connectors: proj.connectors, count: proj.connectors.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * connector.delete
   */
  registerLensAction("app-maker", "connectorDelete", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const idx = proj.connectors.findIndex((x) => x.id === params?.connectorId);
      if (idx < 0) return { ok: false, error: "connector_not_found" };
      const [removedConn] = proj.connectors.splice(idx, 1);
      let bindingsRemoved = 0;
      for (const pg of proj.pages || []) {for (const el of pg.elements || []) {
        if (el.binding?.kind === "connector" && el.binding.refId === removedConn.id) { delete el.binding; bindingsRemoved++; }
      }}
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { connectors: proj.connectors, bindingsRemoved } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * connector.test — probe a REST/GraphQL/webhook connector by issuing the
   * configured request. Real network call; safe-fails on any error.
   */
  registerLensAction("app-maker", "connectorTest", async (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const conn = proj.connectors.find((c) => c.id === params?.connectorId);
      if (!conn) return { ok: false, error: "connector_not_found" };
      if (!conn.endpoint || !/^https?:\/\//.test(conn.endpoint)) {
        return { ok: false, error: "invalid_endpoint" };
      }
      if (!["rest", "graphql", "webhook"].includes(conn.kind)) {
        return { ok: true, result: { reachable: null, message: `${conn.kind} connectors are not network-probable` } };
      }
      const started = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        // INC-75: fetchPublicUrl validates scheme + private/link-local/loopback
        // (including after DNS) and pins the connection. redirect:manual so a
        // public 3xx is recorded as that status and not followed onto an
        // internal address. The 8s abort is the previous probe budget.
        const resp = await fetchPublicUrl(conn.endpoint, {
          method: conn.kind === "graphql" ? "POST" : conn.method,
          signal: ctrl.signal,
          redirect: "manual",
          headers: conn.kind === "graphql" ? { "content-type": "application/json" } : undefined,
          body: conn.kind === "graphql" ? JSON.stringify({ query: "{__typename}" }) : undefined,
        });
        const latencyMs = Date.now() - started;
        conn.status = resp.ok ? "verified" : "error";
        conn.lastTestedAt = amNow();
        saveAppState();
        return {
          ok: true,
          result: { reachable: resp.ok, httpStatus: resp.status, latencyMs, connectorId: conn.id },
        };
      } catch (netErr) {
        conn.status = "error";
        conn.lastTestedAt = amNow();
        saveAppState();
        const blocked = netErr?.code === "SSRF_BLOCKED";
        return {
          ok: true,
          result: {
            reachable: false,
            error: blocked ? PUBLIC_URL_BLOCKED : String(netErr?.message || netErr),
            connectorId: conn.id,
          },
        };
      } finally {
        clearTimeout(timer);
      }
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ─── Data binding — connect canvas elements to data sources ───────────
  // A binding pairs a page element to either a project table or a saved
  // connector, with an optional query/filter. Bindings live on the page
  // element's `binding` prop so previewRender can surface them.

  /**
   * data.bindElement — attach a data source to a canvas element.
   * params = { projectId, pageId, elementId, source:{kind:'table'|'connector', refId, query?} }
   */
  registerLensAction("app-maker", "dataBindElement", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const page = proj.pages.find((p) => p.id === params?.pageId);
      if (!page) return { ok: false, error: "page_not_found" };
      const el = (page.elements || []).find((e) => e.id === params?.elementId);
      if (!el) return { ok: false, error: "element_not_found" };
      const src = params?.source;
      if (!amObj(src)) return amErr("Binding source must be an object.");
      if (src.kind !== "table" && src.kind !== "connector") return amErr("Binding kind must be table or connector.");
      const kind = src.kind;
      const queryS = amStr(src.query, 400, "Binding query");
      if (queryS.error) return amErr(queryS.error);
      let label = "";
      if (kind === "table") {
        const tbl = proj.dataModel.tables.find((t) => t.id === src.refId);
        if (!tbl) return { ok: false, error: "table_not_found" };
        label = tbl.name;
      } else {
        const conn = proj.connectors.find((c) => c.id === src.refId);
        if (!conn) return { ok: false, error: "connector_not_found" };
        label = conn.name;
      }
      el.binding = {
        kind,
        refId: src.refId,
        label,
        query: queryS.value,
        boundAt: amNow(),
      };
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { element: el, binding: el.binding } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * data.unbindElement — remove a data binding from an element.
   */
  registerLensAction("app-maker", "dataUnbindElement", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const page = proj.pages.find((p) => p.id === params?.pageId);
      if (!page) return { ok: false, error: "page_not_found" };
      const el = (page.elements || []).find((e) => e.id === params?.elementId);
      if (!el) return { ok: false, error: "element_not_found" };
      delete el.binding;
      proj.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { element: el } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * data.bindings — list every element binding across a project.
   */
  registerLensAction("app-maker", "dataBindings", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const bindings = [];
      for (const page of proj.pages) {
        for (const el of page.elements || []) {
          if (el.binding) {
            bindings.push({
              pageId: page.id, pageName: page.name,
              elementId: el.id, elementType: el.type,
              ...el.binding,
            });
          }
        }
      }
      return { ok: true, result: { bindings, count: bindings.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ─── Quest authoring — branching node graph ───────────────────────────
  // A quest graph is a per-user, per-project resource: nodes (steps,
  // choices, rewards, endings) connected by edges with optional condition
  // labels. Distinct from the runtime `quest` engine — this is the author.

  function getQuestGraphs() {
    const s = getAppState();
    if (!(s.questGraphs instanceof Map)) s.questGraphs = new Map(); // userId -> Array<graph>
    return s.questGraphs;
  }
  const QUEST_NODE_KINDS = ["start", "step", "choice", "reward", "ending"];

  function findGraph(userId, graphId) {
    return (getQuestGraphs().get(userId) || []).find((g) => g.id === graphId) || null;
  }

  /**
   * quest.graphCreate — start a new branching quest graph.
   */
  registerLensAction("app-maker", "questGraphCreate", (ctx, artifact, params) => {
    try {
      const userId = amActor(ctx);
      const graphs = getQuestGraphs();
      const startId = amId("qn");
      const graph = {
        id: amId("qg"),
        title: (() => { const s = amStr(params?.title, 100, "Quest title"); if (s.error) throw new Error(s.error); return s.value || "Untitled Quest"; })(),
        createdAt: amNow(),
        updatedAt: amNow(),
        nodes: [{ id: startId, kind: "start", title: "Start", body: "", x: 80, y: 160 }],
        edges: [],
      };
      amList(graphs, userId).unshift(graph);
      saveAppState();
      return { ok: true, result: { graph } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * quest.graphList — list quest graphs for the user.
   */
  registerLensAction("app-maker", "questGraphList", (ctx) => {
    try {
      const userId = amActor(ctx);
      const graphs = (getQuestGraphs().get(userId) || []).map((g) => ({
        id: g.id, title: g.title, createdAt: g.createdAt, updatedAt: g.updatedAt,
        nodeCount: g.nodes.length, edgeCount: g.edges.length,
      }));
      return { ok: true, result: { graphs, count: graphs.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * quest.graphGet — fetch one full quest graph.
   */
  registerLensAction("app-maker", "questGraphGet", (ctx, artifact, params) => {
    try {
      const g = findGraph(amActor(ctx), amRecordId(params, "graphId"));
      if (!g) return { ok: false, error: "graph_not_found" };
      return { ok: true, result: { graph: g } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * quest.graphDelete
   */
  registerLensAction("app-maker", "questGraphDelete", (ctx, artifact, params) => {
    try {
      const userId = amActor(ctx);
      const arr = getQuestGraphs().get(userId) || [];
      const graphId = amRecordId(params, "graphId");
      const idx = arr.findIndex((g) => g.id === graphId);
      if (idx < 0) return { ok: false, error: "graph_not_found" };
      arr.splice(idx, 1);
      saveAppState();
      return { ok: true, result: { deleted: graphId } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * quest.nodeSave — add or update a node in the graph.
   * params.node = { id?, kind, title, body?, x, y, reward? }
   */
  registerLensAction("app-maker", "questNodeSave", (ctx, artifact, params) => {
    try {
      const g = findGraph(amActor(ctx), params?.graphId);
      if (!g) return { ok: false, error: "graph_not_found" };
      const n = params?.node;
      if (!amObj(n)) return amErr("Node must be an object.");
      if (n.id !== undefined && !(typeof n.id === "string" && g.nodes.some((x) => x.id === n.id))) return { ok: false, error: "node_not_found" };
      const kind = n.kind === undefined ? "step" : n.kind;
      if (!QUEST_NODE_KINDS.includes(kind)) return amErr(`Unknown node kind ${JSON.stringify(n.kind)}.`);
      const ntS = amStr(n.title, 100, "Node title"); if (ntS.error) return amErr(ntS.error);
      const nbS = amStr(n.body, 600, "Node body"); if (nbS.error) return amErr(nbS.error);
      const nrS = amStr(n.reward, 120, "Node reward"); if (nrS.error) return amErr(nrS.error);
      const nx = n.x === undefined ? { value: 200 } : amNum(n.x, "Node x", -10000, 10000);
      if (nx.error) return amErr(nx.error);
      const ny = n.y === undefined ? { value: 200 } : amNum(n.y, "Node y", -10000, 10000);
      if (ny.error) return amErr(ny.error);
      const record = {
        id: n.id || amId("qn"),
        kind,
        title: ntS.value || "Node",
        body: nbS.value,
        x: nx.value,
        y: ny.value,
        reward: nrS.value,
      };
      const idx = g.nodes.findIndex((x) => x.id === record.id);
      if (idx >= 0) g.nodes[idx] = record;
      else g.nodes.push(record);
      g.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { node: record, nodes: g.nodes } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * quest.nodeDelete — remove a node and its incident edges.
   */
  registerLensAction("app-maker", "questNodeDelete", (ctx, artifact, params) => {
    try {
      const g = findGraph(amActor(ctx), params?.graphId);
      if (!g) return { ok: false, error: "graph_not_found" };
      const node = g.nodes.find((x) => x.id === params?.nodeId);
      if (!node) return { ok: false, error: "node_not_found" };
      if (node.kind === "start") return { ok: false, error: "cannot_delete_start_node" };
      g.nodes = g.nodes.filter((x) => x.id !== params.nodeId);
      g.edges = g.edges.filter((e) => e.from !== params.nodeId && e.to !== params.nodeId);
      g.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { nodes: g.nodes, edges: g.edges } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * quest.edgeAdd — connect two nodes with an optional condition label.
   */
  registerLensAction("app-maker", "questEdgeAdd", (ctx, artifact, params) => {
    try {
      const g = findGraph(amActor(ctx), params?.graphId);
      if (!g) return { ok: false, error: "graph_not_found" };
      const from = g.nodes.find((x) => x.id === params?.from);
      const to = g.nodes.find((x) => x.id === params?.to);
      if (!from || !to) return { ok: false, error: "node_not_found" };
      if (from.id === to.id) return { ok: false, error: "cannot_connect_to_self" };
      if (g.edges.some((e) => e.from === from.id && e.to === to.id)) {
        return { ok: false, error: "edge_exists" };
      }
      const edge = {
        id: amId("qe"),
        from: from.id, to: to.id,
        label: (() => { const s = amStr(params?.label, 80, "Edge label"); if (s.error) throw new Error(s.error); return s.value; })(),
      };
      g.edges.push(edge);
      g.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { edge, edges: g.edges } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * quest.edgeDelete
   */
  registerLensAction("app-maker", "questEdgeDelete", (ctx, artifact, params) => {
    try {
      const g = findGraph(amActor(ctx), params?.graphId);
      if (!g) return { ok: false, error: "graph_not_found" };
      const idx = g.edges.findIndex((e) => e.id === params?.edgeId);
      if (idx < 0) return { ok: false, error: "edge_not_found" };
      g.edges.splice(idx, 1);
      g.updatedAt = amNow();
      saveAppState();
      return { ok: true, result: { edges: g.edges } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * quest.graphValidate — structural lint of a branching quest graph:
   * unreachable nodes, dead-end choices, missing endings, orphan nodes.
   */
  registerLensAction("app-maker", "questGraphValidate", (ctx, artifact, params) => {
    try {
      const g = findGraph(amActor(ctx), params?.graphId);
      if (!g) return { ok: false, error: "graph_not_found" };
      const issues = [];
      const start = g.nodes.find((n) => n.kind === "start");
      if (!start) issues.push({ severity: "error", type: "no_start_node" });
      const adj = {};
      for (const n of g.nodes) adj[n.id] = [];
      for (const e of g.edges) (adj[e.from] || []).push(e.to);
      // Reachability BFS from start.
      const reachable = new Set();
      if (start) {
        const queue = [start.id];
        reachable.add(start.id);
        while (queue.length) {
          const cur = queue.shift();
          for (const nx of adj[cur] || []) {
            if (!reachable.has(nx)) { reachable.add(nx); queue.push(nx); }
          }
        }
      }
      for (const n of g.nodes) {
        if (start && !reachable.has(n.id)) {
          issues.push({ severity: "warning", type: "unreachable_node", nodeId: n.id, title: n.title });
        }
        const outs = (adj[n.id] || []).length;
        if (n.kind !== "ending" && outs === 0) {
          issues.push({ severity: "warning", type: "dead_end", nodeId: n.id, title: n.title });
        }
        if (n.kind === "choice" && outs < 2) {
          issues.push({ severity: "info", type: "choice_needs_branches", nodeId: n.id, title: n.title });
        }
      }
      if (!g.nodes.some((n) => n.kind === "ending")) {
        issues.push({ severity: "warning", type: "no_ending" });
      }
      return {
        ok: true,
        result: {
          valid: issues.filter((i) => i.severity === "error").length === 0,
          issues,
          summary: {
            nodes: g.nodes.length,
            edges: g.edges.length,
            reachable: reachable.size,
            endings: g.nodes.filter((n) => n.kind === "ending").length,
            errorCount: issues.filter((i) => i.severity === "error").length,
            warningCount: issues.filter((i) => i.severity === "warning").length,
          },
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ─── Component / template marketplace — cross-user reusable blocks ─────
  // A published component is a shared, immutable copy of a project's
  // library component, installable into any other user's project.

  function getMarketplace() {
    const s = getAppState();
    if (!Array.isArray(s.componentMarket)) s.componentMarket = [];
    return s.componentMarket;
  }

  /**
   * market.publish — publish a project library component to the marketplace.
   */
  registerLensAction("app-maker", "marketPublish", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const userId = amActor(ctx);
      const proj = findProject(s, userId, params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const comp = proj.componentLibrary.find((c) => c.id === params?.componentId);
      if (!comp) return { ok: false, error: "component_not_found" };
      const mnameS = amStr(params?.name, 60, "Listing name");
      if (mnameS.error) return amErr(mnameS.error);
      const mdescS = amStr(params?.description, 240, "Listing description");
      if (mdescS.error) return amErr(mdescS.error);
      const mcatS = amStr(params?.category, 40, "Listing category");
      if (mcatS.error) return amErr(mcatS.error);
      const listingName = mnameS.value || comp.name;
      const identical = getMarketplace().find((l) => l.publisherId === userId && l.sourceProjectId === proj.id
        && l.sourceComponentId === comp.id && l.name === listingName
        && JSON.stringify(l.props || {}) === JSON.stringify(comp.props || {}));
      if (identical) return { ok: true, result: { listing: identical, deduped: true } };
      const listing = {
        id: amId("mkt"),
        name: listingName,
        description: mdescS.value,
        category: mcatS.value || "general",
        sourceProjectId: proj.id,
        sourceComponentId: comp.id,
        baseType: comp.baseType,
        props: JSON.parse(JSON.stringify(comp.props || {})),
        style: JSON.parse(JSON.stringify(comp.style || {})),
        publisherId: userId,
        installs: 0,
        publishedAt: amNow(),
      };
      getMarketplace().unshift(listing);
      saveAppState();
      return { ok: true, result: { listing } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * market.browse — list marketplace components, optional category filter.
   */
  registerLensAction("app-maker", "marketBrowse", (ctx, artifact, params) => {
    try {
      const market = getMarketplace();
      const catS = amStr(params?.category, 40, "Category");
      if (catS.error) return amErr(catS.error);
      const qS = amStr(params?.q, 60, "Search");
      if (qS.error) return amErr(qS.error);
      const cat = catS.value || null;
      const q = qS.value ? qS.value.toLowerCase() : null;
      let listings = market.slice();
      if (cat && cat !== "all") listings = listings.filter((l) => l.category === cat);
      if (q) listings = listings.filter((l) => l.name.toLowerCase().includes(q) || (l.description || "").toLowerCase().includes(q));
      const me = amActor(ctx);
      listings = listings
        .sort((a, b) => (b.installs - a.installs) || b.publishedAt.localeCompare(a.publishedAt))
        .slice(0, 100)
        .map((l) => ({ ...l, mine: l.publisherId === me }));
      const categories = [...new Set(market.map((l) => l.category))];
      return { ok: true, result: { listings, count: listings.length, categories } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * market.install — copy a marketplace component into a project's library.
   */
  registerLensAction("app-maker", "marketInstall", (ctx, artifact, params) => {
    try {
      const s = getAppState();
      if (!s) return { ok: false, error: "state_unavailable" };
      const proj = findProject(s, amActor(ctx), params?.projectId);
      if (!proj) return { ok: false, error: "project_not_found" };
      const listing = getMarketplace().find((l) => l.id === params?.listingId);
      if (!listing) return { ok: false, error: "listing_not_found" };
      const already = proj.componentLibrary.find((c) => c.fromMarketplace === listing.id
        && JSON.stringify(c.props || {}) === JSON.stringify(listing.props || {}));
      if (already) return { ok: true, result: { component: already, library: proj.componentLibrary, deduped: true } };
      const record = {
        id: amId("cmp"),
        name: listing.name,
        baseType: listing.baseType,
        props: JSON.parse(JSON.stringify(listing.props || {})),
        style: JSON.parse(JSON.stringify(listing.style || {})),
        fromMarketplace: listing.id,
        updatedAt: amNow(),
      };
      proj.componentLibrary.push(record);
      proj.updatedAt = amNow();
      listing.installs = (listing.installs || 0) + 1;
      saveAppState();
      return { ok: true, result: { component: record, library: proj.componentLibrary } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /**
   * market.unpublish — remove a listing the caller published.
   */
  registerLensAction("app-maker", "marketUnpublish", (ctx, artifact, params) => {
    try {
      const userId = amActor(ctx);
      const market = getMarketplace();
      const idx = market.findIndex((l) => l.id === params?.listingId);
      if (idx < 0) return { ok: false, error: "listing_not_found" };
      if (market[idx].publisherId !== userId) return { ok: false, error: "not_publisher" };
      market.splice(idx, 1);
      saveAppState();
      return { ok: true, result: { unpublished: params.listingId } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });
  // ─── Lively Studio kit board (approved look 2026-12-22 17:47 ET) ──
  // One board over the real project substrate. Publish = confirmed
  // snapshot only; deployment.url stays null, no hosted link is claimed.
  // Snapshot diff counted from the two stored snapshots' element ids.
  const KIT_STARTERS = [
    { id: "inventory", label: "Inventory", blurb: "Stock list with locations and low-stock status",
      table: { name: "Items", fields: [["name","text",true],["location","text",false],["quantity","number",false],["status","text",false]] },
      elements: [["heading","Team Stock"],["input","Search items"],["button","Add item"],["table","Items"]],
      workflow: { name: "Add item tap", trigger: "button_click", steps: [{ action: "show_toast", target: "Item added" }] } },
    { id: "booking", label: "Booking", blurb: "Slots people can request, you confirm",
      table: { name: "Bookings", fields: [["name","text",true],["slot","date",true],["status","text",false]] },
      elements: [["heading","Book a slot"],["form","Request a booking"],["table","Bookings"]],
      workflow: { name: "Booking request", trigger: "form_submit", steps: [{ action: "create_row", target: "Bookings" }] } },
    { id: "habit", label: "Habit tracker", blurb: "A gentle daily check-in list",
      table: { name: "Habits", fields: [["name","text",true],["done_on","date",false],["note","text",false]] },
      elements: [["heading","Today's habits"],["list","Habits"],["button","Mark done"]],
      workflow: { name: "Mark done tap", trigger: "button_click", steps: [{ action: "show_toast", target: "Nice — recorded" }] } },
    { id: "rsvp", label: "Event RSVP", blurb: "Guest list with yes / maybe / no",
      table: { name: "Guests", fields: [["name","text",true],["reply","text",false],["party_size","number",false]] },
      elements: [["heading","You're invited"],["form","RSVP"],["table","Guests"]],
      workflow: { name: "RSVP submit", trigger: "form_submit", steps: [{ action: "create_row", target: "Guests" }] } },
    { id: "recipe", label: "Recipe box", blurb: "Recipes with ingredients and notes",
      table: { name: "Recipes", fields: [["title","text",true],["ingredients","text",false],["minutes","number",false]] },
      elements: [["heading","Recipe box"],["input","Search recipes"],["card","Featured recipe"],["list","Recipes"]],
      workflow: { name: "Recipe search", trigger: "input_change", steps: [{ action: "set_state", target: "query" }] } },
    { id: "club", label: "Club roster", blurb: "Members, roles and meeting notes",
      table: { name: "Members", fields: [["name","text",true],["role","text",false],["joined","date",false]] },
      elements: [["heading","Club roster"],["table","Members"],["button","Add member"]],
      workflow: { name: "Add member tap", trigger: "button_click", steps: [{ action: "create_row", target: "Members" }] } },
  ];
  const kitPartNumbers = () => ELEMENT_PALETTE.map((el, i) => ({ ...el, part: 12 + i * 2 }));
  function kitProjectSummary(p) {
    const partCount = (p.pages || []).reduce((n, pg) => n + (pg.elements || []).length, 0);
    const snapshotted = p.deployment?.status === "snapshotted" && (p.versions || []).length > 0;
    return {
      id: p.id, name: p.name, template: p.template || null,
      createdAt: p.createdAt, updatedAt: p.updatedAt,
      pageCount: (p.pages || []).length, tableCount: (p.dataModel?.tables || []).length,
      workflowCount: (p.workflows || []).length, connectorCount: (p.connectors || []).length,
      versionCount: (p.versions || []).length, partCount,
      state: snapshotted ? "Snapshot confirmed" : "Draft",
      publishWording: snapshotted
        ? "Snapshot confirmed — saved in History. No hosted link exists yet, so there is no public URL to copy."
        : "Draft — not published yet. Publishing saves a confirmed snapshot; it does not create a hosted link.",
      deployment: { status: p.deployment?.status || "undeployed", url: null, deployedAt: p.deployment?.deployedAt || null },
    };
  }
  function kitBoard(s, userId, projectId) {
    const projects = s.projects.get(userId) || [];
    const summaries = projects.map(kitProjectSummary);
    const proj = (projectId && projects.find((p) => p.id === projectId)) || projects[0] || null;
    let selected = null, steps, versionsDiff = [];
    if (proj) {
      const sum = kitProjectSummary(proj);
      selected = {
        ...sum,
        pages: proj.pages, tables: proj.dataModel?.tables || [],
        relations: proj.dataModel?.relations || [],
        workflows: proj.workflows || [],
        connectors: (proj.connectors || []).map((c) => ({
          id: c.id, name: c.name, kind: c.kind, endpoint: c.endpoint, method: c.method,
          authMode: c.authMode, status: c.status, lastTestedAt: c.lastTestedAt || null,
          credentialStored: false,
        })),
        library: proj.componentLibrary || [],
      };
      const elIds = (snap) => new Set((snap?.pages || []).flatMap((pg) => (pg.elements || []).map((e) => e.id)));
      versionsDiff = (proj.versions || []).map((v, i) => {
        const cur = elIds(v.snapshot);
        const older = proj.versions[i + 1] ? elIds(proj.versions[i + 1].snapshot) : null;
        return {
          id: v.id, label: v.label, createdAt: v.createdAt,
          parts: cur.size,
          added: older ? [...cur].filter((id) => !older.has(id)).length : null,
          removed: older ? [...older].filter((id) => !cur.has(id)).length : null,
          tables: v.snapshot?.dataModel?.tables?.length || 0,
          workflows: v.snapshot?.workflows?.length || 0,
          pages: v.snapshot?.pages?.length || 0,
        };
      });
      steps = [
        { n: 1, label: "Pick a starter", done: true, basis: proj.template ? `Started from the ${proj.template} starter` : "Started blank" },
        { n: 2, label: "Add your data", done: selected.tables.length > 0, basis: `${selected.tables.length} table${selected.tables.length === 1 ? "" : "s"} in the data model (schema — rows live in preview sessions)` },
        { n: 3, label: "Snap in parts", done: sum.partCount > 0, basis: `${sum.partCount} saved part${sum.partCount === 1 ? "" : "s"} across ${sum.pageCount} page${sum.pageCount === 1 ? "" : "s"}` },
        { n: 4, label: "Make it yours", done: (proj.workflows || []).length > 0 || (proj.componentLibrary || []).length > 0 || sum.pageCount > 1, basis: `${sum.workflowCount} workflows · ${(proj.componentLibrary || []).length} saved components · ${sum.pageCount} pages` },
        { n: 5, label: "Publish & share", done: sum.state === "Snapshot confirmed", basis: sum.state === "Snapshot confirmed" ? `${sum.versionCount} confirmed snapshot${sum.versionCount === 1 ? "" : "s"} in History` : "No snapshot confirmed yet — this step is drawn only when one is" },
      ];
    } else {
      steps = [
        { n: 1, label: "Pick a starter", done: false, basis: "No app yet" },
        { n: 2, label: "Add your data", done: false, basis: "No app yet" },
        { n: 3, label: "Snap in parts", done: false, basis: "No app yet" },
        { n: 4, label: "Make it yours", done: false, basis: "No app yet" },
        { n: 5, label: "Publish & share", done: false, basis: "Drawn only when a snapshot is confirmed" },
      ];
    }
    return {
      projects: summaries, total: summaries.length,
      draftCount: summaries.filter((x) => x.state === "Draft").length,
      snapshottedCount: summaries.filter((x) => x.state !== "Draft").length,
      selected, steps, versionsDiff,
      starters: KIT_STARTERS.map(({ id, label, blurb }) => ({ id, label, blurb })),
      palette: kitPartNumbers(),
      fieldTypes: FIELD_TYPES,
      workflowTriggers: WORKFLOW_TRIGGERS, workflowActions: WORKFLOW_ACTIONS,
      connectorKinds: CONNECTOR_KINDS,
      note: "Draft until a snapshot is confirmed. Publish saves a snapshot in History — no hosted link exists yet, so nothing here is a public URL. A part snaps in only when its page is saved. Preview rows are session test data, marked TEST, never project records.",
    };
  }
  registerLensAction("app-maker", "kit-board", (ctx, _a, params = {}) => {
    const s = getAppState(); const userId = amActor(ctx);
    if (params?.projectId !== undefined && params?.projectId !== null && params?.projectId !== "") {
      if (typeof params.projectId !== "string" || !findProject(s, userId, params.projectId)) {
        return { ok: false, error: "project_not_found", message: "That app does not exist in your studio." };
      }
    }
    return { ok: true, result: kitBoard(s, userId, params?.projectId) };
  });
  registerLensAction("app-maker", "kit-starter", (ctx, _a, params = {}) => {
    try {
      const s = getAppState(); const userId = amActor(ctx);
      const starter = KIT_STARTERS.find((t) => t.id === params?.template);
      if (!starter) return { ok: false, error: "unknown_starter", message: "Pick one of the starters shown, or start blank." };
      const snameS = amStr(params?.name, 80, "App name");
      if (snameS.error) return amErr(snameS.error);
      const proj = emptyProject(snameS.value || starter.label);
      proj.template = starter.id;
      const table = {
        id: amId("tbl"), name: starter.table.name,
        fields: starter.table.fields.map(([name, type, required], i) => ({
          id: amId("fld"), name, type, required: !!required, primary: i === 0,
        })),
      };
      proj.dataModel.tables.push(table);
      proj.pages[0].elements = starter.elements.map(([type, label], i) => {
        const pal = ELEMENT_PALETTE.find((e) => e.type === type) || ELEMENT_PALETTE[2];
        const el = { id: amId("el"), type, x: 24, y: 24 + i * 76, w: pal.w, h: pal.h, props: { label } };
        if (type === "table" || type === "list") el.binding = { kind: "table", refId: table.id, label: table.name, query: "", boundAt: amNow() };
        return el;
      });
      proj.workflows.push({
        id: amId("wf"), name: starter.workflow.name, trigger: starter.workflow.trigger,
        enabled: true,
        steps: starter.workflow.steps.map((st) => ({ id: amId("step"), action: st.action, target: st.target, config: {} })),
        updatedAt: amNow(),
      });
      amList(s.projects, userId).unshift(proj);
      saveAppState();
      return { ok: true, result: { project: proj, board: kitBoard(s, userId, proj.id),
        note: `${starter.label} starter created and saved — its parts are snapped in because the page was saved with them. It is a draft; nothing is published.` } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });
  registerLensAction("app-maker", "kit-export", (ctx, _a, params = {}) => {
    const s = getAppState();
    const proj = findProject(s, amActor(ctx), params?.projectId);
    if (!proj) return { ok: false, error: "project_not_found" };
    const clean = JSON.parse(JSON.stringify(proj));
    clean.connectors = (clean.connectors || []).map((c) => {
      const { credentialHint, ...rest } = c;
      try { const u = new URL(rest.endpoint); u.search = ""; u.hash = ""; rest.endpoint = u.toString(); } catch { /* legacy endpoint kept as stored */ }
      return rest;
    });
    delete clean.versions;
    const payload = {
      kind: "concord-app-maker-export", version: 1, exportedAt: amNow(),
      provenance: "Exported from App Maker Lively Studio. Draft/snapshot state travels with it; no hosted URL exists. Connector credentials are never stored or exported — endpoints only, review before sharing.",
      project: clean,
    };
    return { ok: true, result: {
      filename: `${proj.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "app"}-export.json`,
      content: JSON.stringify(payload, null, 2),
      note: "Take the code with you — export anytime. This file is your app definition (pages, tables, workflows, components). No credential material is in it.",
    } };
  });
  registerLensAction("app-maker", "kit-import", (ctx, _a, params = {}) => {
    try {
      const s = getAppState(); const userId = amActor(ctx);
      let payload = params?.content;
      if (typeof payload === "string") {
        if (payload.length > 2_000_000) return { ok: false, error: "invalid_import", message: "That export is over the 2 MB import cap — nothing was imported." };
        try { payload = JSON.parse(payload); } catch { return { ok: false, error: "invalid_import", message: "That file is not valid JSON — nothing was imported." }; }
      }
      if (!amObj(payload) || payload.kind !== "concord-app-maker-export" || !amObj(payload.project)
        || !Array.isArray(payload.project.pages) || !payload.project.pages.length) {
        return { ok: false, error: "invalid_import", message: "That is not an App Maker export with pages — nothing was imported." };
      }
      const src = payload.project;
      const KNOWN = ["id", "name", "template", "createdAt", "updatedAt", "pages", "dataModel", "workflows", "connectors", "componentLibrary", "versions", "deployment", "importedFrom", "importHash"];
      const unknownBuckets = Object.keys(src).filter((k) => !KNOWN.includes(k));
      const bad = (bucket, why) => ({ ok: false, error: "invalid_import", message: `Import refused whole: ${bucket} ${why} — nothing was imported.` });
      const nameS = amStr(src.name, 80, "App name");
      if (nameS.error) return bad("name", "must be short text");
      if (src.pages.length > 100) return bad("pages", "is over the 100-page cap");
      // Validate every bucket before creating anything (atomic).
      const tablesRaw = src.dataModel?.tables ?? [];
      const relationsRaw = src.dataModel?.relations ?? [];
      if (src.dataModel !== undefined && !amObj(src.dataModel)) return bad("dataModel", "must be an object");
      if (!Array.isArray(tablesRaw) || tablesRaw.length > 100) return bad("tables", "must be a list of at most 100");
      if (!Array.isArray(relationsRaw) || relationsRaw.length > 200) return bad("relations", "must be a list of at most 200");
      const workflowsRaw = src.workflows ?? [];
      const connectorsRaw = src.connectors ?? [];
      const libraryRaw = src.componentLibrary ?? [];
      if (!Array.isArray(workflowsRaw) || workflowsRaw.length > 100) return bad("workflows", "must be a list of at most 100");
      if (!Array.isArray(connectorsRaw) || connectorsRaw.length > 50) return bad("connectors", "must be a list of at most 50");
      if (!Array.isArray(libraryRaw) || libraryRaw.length > 200) return bad("componentLibrary", "must be a list of at most 200");

      const proj = emptyProject(nameS.value || "Imported app");
      const tplS = amStr(src.template, 40, "Template");
      if (tplS.error) return bad("template", "must be short text");
      proj.template = tplS.value || null;
      // Tables first so element bindings can resolve.
      const tables = [];
      for (const tb of tablesRaw) {
        if (!amObj(tb)) return bad("tables", "contains a non-object");
        const tnS = amStr(tb.name, 50, "Table name", true);
        if (tnS.error) return bad("tables", "has a table without a valid name");
        if (tables.some((x) => x.name.toLowerCase() === tnS.value.toLowerCase())) return bad("tables", `duplicates table ${tnS.value}`);
        if (!Array.isArray(tb.fields) || !tb.fields.length || tb.fields.length > 80) return bad("tables", `table ${tnS.value} needs 1-80 fields`);
        const fields = []; const seenF = new Set();
        for (const f of tb.fields) {
          if (!amObj(f)) return bad("tables", "contains a non-object field");
          const fnS = amStr(f.name, 50, "Field name", true);
          if (fnS.error || seenF.has(fnS.value.toLowerCase())) return bad("tables", `table ${tnS.value} has a bad or duplicate field`);
          seenF.add(fnS.value.toLowerCase());
          if (!FIELD_TYPES.includes(f.type)) return bad("tables", `field ${fnS.value} has unknown type`);
          const req = amBool(f.required, "required", false); const pri = amBool(f.primary, "primary", false);
          if (req.error || pri.error) return bad("tables", `field ${fnS.value} required/primary must be true or false`);
          fields.push({ id: typeof f.id === "string" && f.id ? f.id : amId("fld"), name: fnS.value, type: f.type, required: req.value, primary: pri.value });
        }
        tables.push({ id: typeof tb.id === "string" && tb.id ? tb.id : amId("tbl"), name: tnS.value, fields });
      }
      proj.dataModel = { tables, relations: [] };
      for (const r of relationsRaw) {
        if (!amObj(r)) return bad("relations", "contains a non-object");
        const from = tables.find((x) => x.id === r.fromTable); const to = tables.find((x) => x.id === r.toTable);
        if (!from || !to || from.id === to.id) return bad("relations", "points at a table that is not in the import");
        if (!["one-to-one", "one-to-many", "many-to-many"].includes(r.kind)) return bad("relations", "has an unknown kind");
        proj.dataModel.relations.push({ id: typeof r.id === "string" && r.id ? r.id : amId("rel"),
          fromTable: from.id, toTable: to.id, fromName: from.name, toName: to.name, kind: r.kind,
          label: typeof r.label === "string" && r.label.length <= 80 ? r.label : `${from.name} → ${to.name}` });
      }
      const connectors = [];
      for (const c of connectorsRaw) {
        if (!amObj(c)) return bad("connectors", "contains a non-object");
        const kindEntry = CONNECTOR_KINDS.find((k) => k.kind === c.kind);
        if (!kindEntry) return bad("connectors", "has an unknown kind");
        const epS = amUrl(c.endpoint, "Connector endpoint");
        if (epS.error) return bad("connectors", "has an endpoint that is not http(s)");
        const method = c.method === undefined ? "GET" : c.method;
        if (!["GET", "POST", "PUT", "DELETE", "PATCH"].includes(method)) return bad("connectors", "has an unknown method");
        const authMode = c.authMode === undefined ? kindEntry.authModes[0] : c.authMode;
        if (!kindEntry.authModes.includes(authMode)) return bad("connectors", "has an unavailable auth mode");
        const cnS = amStr(c.name, 60, "Connector name");
        if (cnS.error) return bad("connectors", "has a bad name");
        connectors.push({ id: typeof c.id === "string" && c.id ? c.id : amId("conn"), name: cnS.value || kindEntry.label,
          kind: c.kind, endpoint: epS.value, method, authMode, credentialHint: null, status: "configured", updatedAt: amNow() });
      }
      proj.connectors = connectors;
      const pages = [];
      for (const pg of src.pages) {
        if (!amObj(pg)) return bad("pages", "contains a non-object");
        const pnS = amStr(pg.name, 60, "Page name");
        if (pnS.error) return bad("pages", "has a bad page name");
        const route = typeof pg.route === "string" && /^\/[A-Za-z0-9/_-]*$/.test(pg.route) ? pg.route : null;
        if (!route) return bad("pages", "has a bad route");
        const checked = amValidateElements(proj, pg.elements ?? []);
        if (checked.error) return bad("pages", checked.error);
        pages.push({ id: typeof pg.id === "string" && pg.id ? pg.id : amId("page"), name: pnS.value || "Page", route, elements: checked.elements });
      }
      if (new Set(pages.map((x) => x.id)).size !== pages.length) return bad("pages", "duplicates a page id");
      proj.pages = pages;
      const workflows = [];
      for (const w of workflowsRaw) {
        if (!amObj(w)) return bad("workflows", "contains a non-object");
        if (!WORKFLOW_TRIGGERS.includes(w.trigger)) return bad("workflows", "has an unknown trigger");
        const en = amBool(w.enabled, "enabled", true);
        if (en.error) return bad("workflows", "enabled must be true or false");
        const wnS = amStr(w.name, 80, "Workflow name");
        if (wnS.error) return bad("workflows", "has a bad name");
        if (!Array.isArray(w.steps ?? []) || (w.steps || []).length > 30) return bad("workflows", "steps must be a list of at most 30");
        const steps = [];
        for (const st of w.steps || []) {
          if (!amObj(st) || !WORKFLOW_ACTIONS.includes(st.action)) return bad("workflows", "has an unknown step action");
          const tgS = amStr(st.target, 80, "Workflow target");
          if (tgS.error) return bad("workflows", "has a bad step target");
          steps.push({ id: typeof st.id === "string" && st.id ? st.id : amId("step"), action: st.action, target: tgS.value, config: amObj(st.config) ? st.config : {} });
        }
        workflows.push({ id: typeof w.id === "string" && w.id ? w.id : amId("wf"), name: wnS.value || "Untitled Workflow", trigger: w.trigger, enabled: en.value, steps, updatedAt: amNow() });
      }
      proj.workflows = workflows;
      const library = [];
      for (const c of libraryRaw) {
        if (!amObj(c)) return bad("componentLibrary", "contains a non-object");
        const cnS = amStr(c.name, 60, "Component name");
        if (cnS.error) return bad("componentLibrary", "has a bad name");
        if (!ELEMENT_PALETTE.some((e) => e.type === c.baseType)) return bad("componentLibrary", "has an unknown base type");
        library.push({ id: typeof c.id === "string" && c.id ? c.id : amId("cmp"), name: cnS.value || "Component",
          baseType: c.baseType, props: amObj(c.props) ? c.props : {}, style: amObj(c.style) ? c.style : {}, updatedAt: amNow() });
      }
      proj.componentLibrary = library;
      proj.versions = [];
      proj.deployment = { status: "undeployed", url: null, deployedAt: null };
      // Identical dedupe: same source id AND same content hash. A changed
      // export from the same source imports as a new app.
      const hashPages = proj.pages.map((pg) => ({ ...pg, elements: pg.elements.map((el) => el.binding ? { ...el, binding: { ...el.binding, boundAt: undefined } } : el) }));
      const importHash = JSON.stringify({ name: proj.name, pages: hashPages, dataModel: proj.dataModel, workflows: proj.workflows.map(({ updatedAt, ...w }) => w), connectors: proj.connectors.map(({ updatedAt, ...c }) => c), componentLibrary: proj.componentLibrary.map(({ updatedAt, ...c }) => c) });
      proj.importedFrom = typeof src.id === "string" && src.id ? src.id : null;
      proj.importHash = importHash;
      const existing = (s.projects.get(userId) || []).find((x) => x.importedFrom && proj.importedFrom
        && x.importedFrom === proj.importedFrom && (!x.importHash || x.importHash === importHash));
      const reconcile = {
        pages: pages.length, tables: tables.length, relations: proj.dataModel.relations.length,
        workflows: workflows.length, connectors: connectors.length, componentLibrary: library.length,
        versions: 0, deployment: "reset to draft (does not travel)",
        unknownBuckets, unknownIgnored: unknownBuckets.length,
      };
      if (existing) {return { ok: true, result: { deduped: true, project: existing, board: kitBoard(s, userId, existing.id), reconcile,
        note: "Already imported — identical file, no duplicate made." } };}
      amList(s.projects, userId).unshift(proj);
      saveAppState();
      return { ok: true, result: { deduped: false, project: proj, board: kitBoard(s, userId, proj.id), reconcile,
        note: `Imported as a draft: ${pages.length} pages, ${tables.length} tables, ${workflows.length} workflows, ${connectors.length} connectors, ${library.length} components${unknownBuckets.length ? `; unknown buckets ignored by name: ${unknownBuckets.join(", ")}` : ""}. Snapshot history and publish state do not travel.` } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });
  registerLensAction("app-maker", "kit-calendar", async (ctx, _a, params = {}) => {
    const s = getAppState(); const userId = amActor(ctx);
    const proj = findProject(s, userId, params?.projectId);
    if (!proj) return { ok: false, error: "project_not_found" };
    const date = amCivil(params?.date);
    if (!date) return { ok: false, error: "invalid_date", message: "Give a real date (YYYY-MM-DD) for the reminder." };
    let time = "09:00";
    if (params?.time !== undefined && params?.time !== null && params?.time !== "") {
      const m = typeof params.time === "string" && /^(\d{2}):(\d{2})$/.exec(params.time);
      if (!m || +m[1] > 23 || +m[2] > 59) return { ok: false, error: "invalid_time", message: "Give a real time (HH:MM, 00:00-23:59) for the reminder." };
      time = params.time;
    }
    const titleS = amStr(params?.title, 160, "Reminder title");
    if (titleS.error) return amErr(titleS.error);
    if (!(s.kitReceipts instanceof Map)) s.kitReceipts = new Map();
    const title = titleS.value || `Publish snapshot: ${proj.name}`;
    const key = `calendar:${userId}:${proj.id}:${title.toLowerCase()}:${date}:${time}`;
    const marker = `app-maker:${proj.id}:${date}:${time}`;
    if (s.kitReceipts.has(key)) {
      const existing = s.kitReceipts.get(key);
      const searchFn = globalThis.__concordLensActions?.get?.("calendar.events-search");
      let verifiedAlive = false;
      if (typeof searchFn === "function") {
        let alive = false; let conclusive = true;
        for (const query of [title, existing.marker || marker]) {
          try {
            const sr = await searchFn({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, { query, limit: 100 });
            if (!sr || sr.ok === false) { conclusive = false; continue; }
            const events = sr?.result?.events || sr?.events || [];
            const total = sr?.result?.total ?? sr?.total;
            if (events.some((e) => (existing.eventId && e.id === existing.eventId) || String(e.description || "").includes(existing.marker || marker))) { alive = true; verifiedAlive = true; }
            if (typeof total !== "number" || total > events.length) conclusive = false;
          } catch { conclusive = false; }
        }
        if (!alive && conclusive) s.kitReceipts.delete(key); // heal exactly-one below
      }
      if (s.kitReceipts.has(key) && verifiedAlive) {
        return { ok: true, result: { confirmed: true, deduped: true, note: "Already in Calendar for that app and date — verified alive, no duplicate made." } };
      }
      if (s.kitReceipts.has(key)) {
        return { ok: true, result: { confirmed: false, deduped: false, note: "A Calendar receipt exists for that app and date but Calendar search could not verify the reminder is still there — it may have been moved or deleted. No duplicate was made and no reminder is confirmed." } };
      }
    }
    const dispatch = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (!dispatch) return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar dispatch unavailable — record-only here. No reminder was created anywhere else." } };
    const endTotal = (+time.slice(0, 2)) * 60 + (+time.slice(3, 5)) + 30;
    const endTime = `${String(Math.floor(endTotal / 60) % 24).padStart(2, "0")}:${String(endTotal % 60).padStart(2, "0")}`;
    let calEventId = null;
    try {
      const res = await dispatch({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, {
        title, start: `${date}T${time}:00.000Z`, end: `${date}T${endTime}:00.000Z`, allDay: false,
        description: `App Maker: publish a snapshot of ${proj.name}. Snapshot only — no hosted link is created. [${marker}]`,
      });
      if (res?.ok === false) throw new Error(res.error || "calendar refused");
      calEventId = res?.result?.event?.id || res?.event?.id || null;
    } catch {
      return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar did not confirm — record-only here. No reminder was created." } };
    }
    s.kitReceipts.set(key, { eventId: calEventId, marker, at: amNow() });
    saveAppState();
    return { ok: true, result: { confirmed: true, deduped: false, note: `Reminder in Calendar for ${date} at ${time}. It reminds you to snapshot — publishing still happens here.` } };
  });

  // Generic export: own apps exactly once; connector endpoints masked to
  // host (query tokens never ride), credential hints excluded; raw
  // state leg excluded so it cannot undo the masking.
  registerLensExportProvider("app-maker", (ctx) => {
    const s = getAppState();
    const userId = amActor(ctx);
    return (s.projects.get(userId) || []).map((proj) => {
      const sum = kitProjectSummary(proj);
      return {
        id: proj.id, type: "app-maker-app", title: proj.name,
        createdAt: proj.createdAt, updatedAt: proj.updatedAt,
        content: `${proj.name} — ${sum.state}, ${sum.pageCount} pages, ${sum.partCount} saved parts, ${sum.tableCount} tables, ${sum.workflowCount} workflows, ${sum.versionCount} snapshots. No hosted URL exists.`,
        data: {
          name: proj.name, state: sum.state, template: proj.template || null,
          pageCount: sum.pageCount, partCount: sum.partCount, tableCount: sum.tableCount,
          workflowCount: sum.workflowCount, versionCount: sum.versionCount,
          tables: (proj.dataModel?.tables || []).map((x) => x.name),
          connectors: (proj.connectors || []).map((c) => {
            let host = "";
            try { host = new URL(c.endpoint).host; } catch { host = "endpoint withheld"; }
            return { name: c.name, kind: c.kind, method: c.method, host, status: c.status };
          }),
          createdAt: proj.createdAt, updatedAt: proj.updatedAt,
        },
      };
    });
  }, { excludeStateLeg: true });


}
