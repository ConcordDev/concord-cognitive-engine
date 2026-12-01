// server/domains/graph.js
// Domain actions for graph: node analysis, path finding, cluster detection, graph metrics.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { handlerFailure } from "../lib/lens-action-dispatch.js";
import { requireList } from "../lib/lens-inputs.js";
import { initIntegrityTable, createIntegritySystem } from "../lib/dtu-integrity.js";
import { convergeUserMaps } from "../lib/map-convergence.js";
import { substrateCounts } from "../lib/substrate-counts.js";
import { collectGraphNodes } from "../lib/graph-nodes.js";
export default function registerGraphActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  /**
   * nodeAnalysis
   * Compute degree centrality and connectivity for nodes in adjacency data.
   * artifact.data.nodes: [string | { id }]
   * artifact.data.edges: [{ source, target, weight? }] or [[ source, target ]]
   * artifact.data.directed: boolean (default false)
   */
  registerLensAction("graph", "nodeAnalysis", (ctx, artifact, _params) => {
  try {
    const rawNodes = requireList(artifact.data?.nodes, "nodes");
    if (!Array.isArray(rawNodes)) return rawNodes;
    const rawEdges = requireList(artifact.data?.edges, "edges");
    if (!Array.isArray(rawEdges)) return rawEdges;
    const directed = artifact.data?.directed || false;

    if (rawNodes.length === 0 && rawEdges.length === 0) {
      return { ok: true, result: { message: "No graph data provided. Supply artifact.data.nodes and artifact.data.edges ([{ source, target, weight? }]).", nodes: [], summary: null } };
    }

    // Normalize nodes
    const nodeSet = new Set();
    for (const n of rawNodes) {
      nodeSet.add(typeof n === "object" ? String(n.id) : String(n));
    }

    // Normalize edges and collect implicit nodes
    const edges = rawEdges.map((e) => {
      if (Array.isArray(e)) {
        return { source: String(e[0]), target: String(e[1]), weight: parseFloat(e[2]) || 1 };
      }
      return { source: String(e.source), target: String(e.target), weight: parseFloat(e.weight) || 1 };
    });

    for (const e of edges) {
      nodeSet.add(e.source);
      nodeSet.add(e.target);
    }

    const nodeIds = [...nodeSet];
    const n = nodeIds.length;

    // Build adjacency lists
    const adjOut = {};
    const adjIn = {};
    for (const id of nodeIds) {
      adjOut[id] = [];
      adjIn[id] = [];
    }

    for (const e of edges) {
      adjOut[e.source].push({ target: e.target, weight: e.weight });
      adjIn[e.target].push({ source: e.source, weight: e.weight });
      if (!directed) {
        adjOut[e.target].push({ target: e.source, weight: e.weight });
        adjIn[e.source].push({ source: e.target, weight: e.weight });
      }
    }

    // Degree centrality: degree / (n - 1)
    const maxPossibleDegree = n > 1 ? n - 1 : 1;

    // Closeness centrality via BFS shortest paths (unweighted)
    function bfsDistances(startId) {
      const dist = {};
      dist[startId] = 0;
      const queue = [startId];
      let head = 0;
      while (head < queue.length) {
        const curr = queue[head++];
        for (const neighbor of adjOut[curr]) {
          if (dist[neighbor.target] === undefined) {
            dist[neighbor.target] = dist[curr] + 1;
            queue.push(neighbor.target);
          }
        }
      }
      return dist;
    }

    // Betweenness centrality (Brandes' algorithm)
    const betweenness = {};
    for (const id of nodeIds) betweenness[id] = 0;

    for (const s of nodeIds) {
      const stack = [];
      const predecessors = {};
      const sigma = {};
      const dist = {};
      const delta = {};

      for (const id of nodeIds) {
        predecessors[id] = [];
        sigma[id] = 0;
        dist[id] = -1;
        delta[id] = 0;
      }

      sigma[s] = 1;
      dist[s] = 0;
      const queue = [s];
      let head = 0;

      while (head < queue.length) {
        const v = queue[head++];
        stack.push(v);
        for (const neighbor of adjOut[v]) {
          const w = neighbor.target;
          if (dist[w] < 0) {
            queue.push(w);
            dist[w] = dist[v] + 1;
          }
          if (dist[w] === dist[v] + 1) {
            sigma[w] += sigma[v];
            predecessors[w].push(v);
          }
        }
      }

      while (stack.length > 0) {
        const w = stack.pop();
        for (const v of predecessors[w]) {
          delta[v] += (sigma[v] / sigma[w]) * (1 + delta[w]);
        }
        if (w !== s) {
          betweenness[w] += directed ? delta[w] : delta[w] / 2;
        }
      }
    }

    // Normalize betweenness
    const betweennessNorm = n > 2 ? ((n - 1) * (n - 2)) / (directed ? 1 : 2) : 1;

    const nodeAnalysis = nodeIds.map((id) => {
      const outDegree = adjOut[id].length;
      const inDegree = directed ? adjIn[id].length : outDegree;
      const totalWeight = adjOut[id].reduce((s, e) => s + e.weight, 0);
      const neighbors = [...new Set(adjOut[id].map((e) => e.target))];

      // Closeness
      const distances = bfsDistances(id);
      const reachableNodes = Object.values(distances).filter((d) => d > 0);
      const totalDist = reachableNodes.reduce((s, d) => s + d, 0);
      const closeness = totalDist > 0 ? Math.round(((reachableNodes.length) / totalDist) * 10000) / 10000 : 0;

      return {
        id,
        outDegree,
        inDegree: directed ? inDegree : undefined,
        degree: directed ? outDegree + adjIn[id].length : outDegree,
        degreeCentrality: Math.round((outDegree / maxPossibleDegree) * 10000) / 10000,
        closenessCentrality: closeness,
        betweennessCentrality: Math.round((betweenness[id] / betweennessNorm) * 10000) / 10000,
        totalEdgeWeight: Math.round(totalWeight * 100) / 100,
        neighborCount: neighbors.length,
        neighbors,
        isIsolated: outDegree === 0 && (!directed || adjIn[id].length === 0),
      };
    });

    // Sort by degree centrality descending
    nodeAnalysis.sort((a, b) => b.degreeCentrality - a.degreeCentrality);

    const totalDegree = nodeAnalysis.reduce((s, na) => s + (na.degree || na.outDegree), 0);
    const avgDegree = n > 0 ? Math.round((totalDegree / n) * 100) / 100 : 0;
    const isolatedNodes = nodeAnalysis.filter((na) => na.isIsolated).length;

    const result = {
      nodeCount: n,
      edgeCount: edges.length,
      directed,
      nodes: nodeAnalysis,
      summary: {
        averageDegree: avgDegree,
        mostConnected: nodeAnalysis[0]?.id || null,
        leastConnected: nodeAnalysis[nodeAnalysis.length - 1]?.id || null,
        isolatedNodes,
        highBetweennessNodes: nodeAnalysis
          .filter((na) => na.betweennessCentrality > 0.1)
          .map((na) => na.id),
      },
    };

    artifact.data.nodeAnalysis = result;
    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * pathFind
   * BFS shortest path between two nodes.
   * artifact.data.edges: [{ source, target, weight? }]
   * artifact.data.from: string
   * artifact.data.to: string
   * artifact.data.directed: boolean (default false)
   */
  registerLensAction("graph", "pathFind", (ctx, artifact, _params) => {
  try {
    const rawEdges = requireList(artifact.data?.edges, "edges");
    if (!Array.isArray(rawEdges)) return rawEdges;
    const from = artifact.data?.from != null ? String(artifact.data.from) : null;
    const to = artifact.data?.to != null ? String(artifact.data.to) : null;
    const directed = artifact.data?.directed || false;

    if (rawEdges.length === 0 || !from || !to) {
      return { ok: true, result: { message: "Provide artifact.data.edges, artifact.data.from, and artifact.data.to. Edges: [{ source, target }].", path: null, distance: null } };
    }

    // Build adjacency
    const adj = {};
    const edges = rawEdges.map((e) => {
      if (Array.isArray(e)) {
        return { source: String(e[0]), target: String(e[1]), weight: parseFloat(e[2]) || 1 };
      }
      return { source: String(e.source), target: String(e.target), weight: parseFloat(e.weight) || 1 };
    });

    for (const e of edges) {
      if (!adj[e.source]) adj[e.source] = [];
      adj[e.source].push({ target: e.target, weight: e.weight });
      if (!directed) {
        if (!adj[e.target]) adj[e.target] = [];
        adj[e.target].push({ target: e.source, weight: e.weight });
      }
    }

    const allNodes = new Set(Object.keys(adj));
    for (const e of edges) { allNodes.add(e.source); allNodes.add(e.target); }

    if (!allNodes.has(from)) {
      return { ok: true, result: { message: `Source node "${from}" not found in the graph.`, path: null, found: false } };
    }
    if (!allNodes.has(to)) {
      return { ok: true, result: { message: `Target node "${to}" not found in the graph.`, path: null, found: false } };
    }

    // BFS for unweighted shortest path
    const visited = new Set();
    const parent = {};
    const dist = {};
    visited.add(from);
    dist[from] = 0;
    parent[from] = null;
    const queue = [from];
    let head = 0;
    let found = false;

    while (head < queue.length) {
      const curr = queue[head++];
      if (curr === to) {
        found = true;
        break;
      }
      for (const neighbor of (adj[curr] || [])) {
        if (!visited.has(neighbor.target)) {
          visited.add(neighbor.target);
          parent[neighbor.target] = curr;
          dist[neighbor.target] = dist[curr] + 1;
          queue.push(neighbor.target);
        }
      }
    }

    if (!found) {
      return { ok: true, result: { message: `No path exists from "${from}" to "${to}".`, from, to, found: false, path: null, exploredNodes: visited.size } };
    }

    // Reconstruct path
    const path = [];
    let curr = to;
    while (curr !== null) {
      path.unshift(curr);
      curr = parent[curr];
    }

    // Calculate weighted distance along the path
    let weightedDist = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const neighbors = adj[path[i]] || [];
      const edge = neighbors.find((e) => e.target === path[i + 1]);
      weightedDist += edge ? edge.weight : 1;
    }

    // Also find all nodes reachable from source to assess connectivity
    const reachableFromSource = visited.size;

    const result = {
      from,
      to,
      found: true,
      path,
      hopCount: path.length - 1,
      weightedDistance: Math.round(weightedDist * 100) / 100,
      exploredNodes: visited.size,
      legs: path.slice(0, -1).map((node, i) => {
        const next = path[i + 1];
        const neighbors = adj[node] || [];
        const edge = neighbors.find((e) => e.target === next);
        return { from: node, to: next, weight: edge ? edge.weight : 1 };
      }),
    };

    artifact.data.pathResult = result;
    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * clusterDetect
   * Identify connected components in a graph.
   * artifact.data.edges: [{ source, target }]
   * artifact.data.nodes: [string] (optional, to include isolated nodes)
   * artifact.data.directed: boolean (default false; if true, finds weakly connected components)
   */
  registerLensAction("graph", "clusterDetect", (ctx, artifact, _params) => {
  try {
    const rawEdges = requireList(artifact.data?.edges, "edges");
    if (!Array.isArray(rawEdges)) return rawEdges;
    const rawNodes = requireList(artifact.data?.nodes, "nodes");
    if (!Array.isArray(rawNodes)) return rawNodes;

    if (rawEdges.length === 0 && rawNodes.length === 0) {
      return { ok: true, result: { message: "No graph data provided. Supply artifact.data.edges as [{ source, target }] and optionally artifact.data.nodes.", clusters: [], clusterCount: 0 } };
    }

    // Build undirected adjacency (weakly connected for directed graphs)
    const adj = {};
    const nodeSet = new Set();

    for (const n of rawNodes) {
      const id = typeof n === "object" ? String(n.id) : String(n);
      nodeSet.add(id);
    }

    const edges = rawEdges.map((e) => {
      if (Array.isArray(e)) {
        return { source: String(e[0]), target: String(e[1]) };
      }
      return { source: String(e.source), target: String(e.target) };
    });

    for (const e of edges) {
      nodeSet.add(e.source);
      nodeSet.add(e.target);
      if (!adj[e.source]) adj[e.source] = [];
      if (!adj[e.target]) adj[e.target] = [];
      adj[e.source].push(e.target);
      adj[e.target].push(e.source);
    }

    for (const id of nodeSet) {
      if (!adj[id]) adj[id] = [];
    }

    // Find connected components via BFS
    const visited = new Set();
    const components = [];

    for (const nodeId of nodeSet) {
      if (visited.has(nodeId)) continue;
      const component = [];
      const queue = [nodeId];
      let head = 0;
      visited.add(nodeId);

      while (head < queue.length) {
        const curr = queue[head++];
        component.push(curr);
        for (const neighbor of adj[curr]) {
          if (!visited.has(neighbor)) {
            visited.add(neighbor);
            queue.push(neighbor);
          }
        }
      }
      components.push(component);
    }

    // Sort components by size descending
    components.sort((a, b) => b.length - a.length);

    // Analyze each component
    const clusters = components.map((comp, idx) => {
      // Count internal edges
      const compSet = new Set(comp);
      let internalEdges = 0;
      for (const e of edges) {
        if (compSet.has(e.source) && compSet.has(e.target)) {
          internalEdges++;
        }
      }

      const maxEdges = (comp.length * (comp.length - 1)) / 2;
      const density = maxEdges > 0 ? Math.round((internalEdges / maxEdges) * 10000) / 10000 : comp.length === 1 ? 0 : 0;

      return {
        clusterId: idx,
        size: comp.length,
        nodes: comp,
        internalEdges,
        density,
        isIsolatedNode: comp.length === 1 && adj[comp[0]].length === 0,
      };
    });

    const totalNodes = nodeSet.size;
    const isolatedCount = clusters.filter((c) => c.isIsolatedNode).length;
    const largestSize = clusters.length > 0 ? clusters[0].size : 0;
    const largestFraction = totalNodes > 0 ? Math.round((largestSize / totalNodes) * 10000) / 10000 : 0;

    // Fragmentation index: 1 - sum((component_size / total)^2)
    const fragmentation = totalNodes > 0
      ? Math.round((1 - clusters.reduce((s, c) => s + Math.pow(c.size / totalNodes, 2), 0)) * 10000) / 10000
      : 0;

    const result = {
      totalNodes,
      totalEdges: edges.length,
      clusterCount: clusters.length,
      clusters,
      summary: {
        largestClusterSize: largestSize,
        largestClusterFraction: largestFraction,
        isolatedNodes: isolatedCount,
        fragmentationIndex: fragmentation,
        connectivity: clusters.length === 1 ? "fully-connected" : clusters.length <= 3 ? "mostly-connected" : "fragmented",
      },
    };

    artifact.data.clusters = result;
    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * graphMetrics
   * Calculate density, diameter, average degree for a graph.
   * artifact.data.edges: [{ source, target }]
   * artifact.data.nodes: [string] (optional)
   * artifact.data.directed: boolean (default false)
   */
  registerLensAction("graph", "graphMetrics", (ctx, artifact, _params) => {
  try {
    const rawEdges = requireList(artifact.data?.edges, "edges");
    if (!Array.isArray(rawEdges)) return rawEdges;
    const rawNodes = requireList(artifact.data?.nodes, "nodes");
    if (!Array.isArray(rawNodes)) return rawNodes;
    const directed = artifact.data?.directed || false;

    if (rawEdges.length === 0 && rawNodes.length === 0) {
      return { ok: true, result: { message: "No graph data provided. Supply artifact.data.edges and optionally artifact.data.nodes.", metrics: null } };
    }

    const nodeSet = new Set();
    for (const n of rawNodes) {
      nodeSet.add(typeof n === "object" ? String(n.id) : String(n));
    }

    const edges = rawEdges.map((e) => {
      if (Array.isArray(e)) {
        return { source: String(e[0]), target: String(e[1]) };
      }
      return { source: String(e.source), target: String(e.target) };
    });

    for (const e of edges) {
      nodeSet.add(e.source);
      nodeSet.add(e.target);
    }

    const nodeIds = [...nodeSet];
    const n = nodeIds.length;
    const m = edges.length;

    // Build adjacency
    const adj = {};
    for (const id of nodeIds) adj[id] = [];
    for (const e of edges) {
      adj[e.source].push(e.target);
      if (!directed) adj[e.target].push(e.source);
    }

    // Density
    const maxEdges = directed ? n * (n - 1) : (n * (n - 1)) / 2;
    const density = maxEdges > 0 ? Math.round((m / maxEdges) * 10000) / 10000 : 0;

    // Degree distribution
    const degrees = nodeIds.map((id) => adj[id].length);
    const totalDegree = degrees.reduce((s, d) => s + d, 0);
    const avgDegree = n > 0 ? Math.round((totalDegree / n) * 100) / 100 : 0;
    const maxDeg = Math.max(0, ...degrees);
    const minDeg = Math.min(Infinity, ...degrees);
    const degreeVariance = n > 0
      ? degrees.reduce((s, d) => s + Math.pow(d - avgDegree, 2), 0) / n
      : 0;
    const degreeStdDev = Math.round(Math.sqrt(degreeVariance) * 100) / 100;

    // Degree histogram
    const histogram = {};
    for (const d of degrees) {
      histogram[d] = (histogram[d] || 0) + 1;
    }

    // BFS from each node to compute diameter, avg path length, eccentricity
    let diameter = 0;
    let totalPathLength = 0;
    let pathCount = 0;
    const eccentricities = {};
    let radius = Infinity;

    for (const startId of nodeIds) {
      const dist = {};
      dist[startId] = 0;
      const queue = [startId];
      let head = 0;
      let maxDist = 0;

      while (head < queue.length) {
        const curr = queue[head++];
        for (const neighbor of adj[curr]) {
          if (dist[neighbor] === undefined) {
            dist[neighbor] = dist[curr] + 1;
            if (dist[neighbor] > maxDist) maxDist = dist[neighbor];
            totalPathLength += dist[neighbor];
            pathCount++;
            queue.push(neighbor);
          }
        }
      }

      eccentricities[startId] = maxDist;
      if (maxDist > diameter) diameter = maxDist;
      if (maxDist < radius && Object.keys(dist).length === n) radius = maxDist;
    }

    if (radius === Infinity) radius = 0;
    const avgPathLength = pathCount > 0 ? Math.round((totalPathLength / pathCount) * 10000) / 10000 : 0;

    // Clustering coefficient (local transitivity)
    let totalClustering = 0;
    let clusterableNodes = 0;
    for (const id of nodeIds) {
      const neighbors = [...new Set(adj[id])];
      const k = neighbors.length;
      if (k < 2) continue;
      clusterableNodes++;
      let triangles = 0;
      for (let i = 0; i < neighbors.length; i++) {
        for (let j = i + 1; j < neighbors.length; j++) {
          if (adj[neighbors[i]].includes(neighbors[j])) {
            triangles++;
          }
        }
      }
      const possibleTriangles = (k * (k - 1)) / 2;
      totalClustering += triangles / possibleTriangles;
    }
    const avgClusteringCoefficient = clusterableNodes > 0
      ? Math.round((totalClustering / clusterableNodes) * 10000) / 10000
      : 0;

    // Check if connected
    const startDist = {};
    startDist[nodeIds[0]] = 0;
    const bfsQueue = [nodeIds[0]];
    let bfsHead = 0;
    while (bfsHead < bfsQueue.length) {
      const curr = bfsQueue[bfsHead++];
      for (const neighbor of adj[curr]) {
        if (startDist[neighbor] === undefined) {
          startDist[neighbor] = startDist[curr] + 1;
          bfsQueue.push(neighbor);
        }
      }
    }
    const isConnected = Object.keys(startDist).length === n;

    const result = {
      nodeCount: n,
      edgeCount: m,
      directed,
      metrics: {
        density,
        densityLabel: density > 0.7 ? "dense" : density > 0.3 ? "moderate" : density > 0.1 ? "sparse" : "very-sparse",
        averageDegree: avgDegree,
        maxDegree: maxDeg,
        minDegree: minDeg === Infinity ? 0 : minDeg,
        degreeStdDev,
        diameter: isConnected ? diameter : null,
        radius: isConnected ? radius : null,
        averagePathLength: avgPathLength,
        clusteringCoefficient: avgClusteringCoefficient,
        isConnected,
      },
      degreeHistogram: histogram,
      eccentricities,
    };

    artifact.data.graphMetrics = result;
    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  // ─── Mind-map / concept-graph builder (XMind / MindMeister shape) ────

  function getGraphState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.graphLens) STATE.graphLens = {};
    if (!(STATE.graphLens.maps instanceof Map)) STATE.graphLens.maps = new Map(); // userId -> Array
    return STATE.graphLens;
  }
  function saveGraph() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const gphId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const gphActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const gphClean = (v, max = 600) => String(v == null ? "" : v).trim().slice(0, max);
  const gphMaps = (s, userId) => { if (!s.maps.has(userId)) s.maps.set(userId, []); return s.maps.get(userId); };

  // Minimal CSV reader for map-import. Quoted fields may carry
  // commas and doubled quotes. Records keep their 1-based record
  // number (the header is record 1) so per-row errors can cite the
  // row the user sees in their file.
  function parseCsvRecords(text) {
    const rows = [];
    let row = [], field = "", inQ = false;
    const pushField = () => { row.push(field); field = ""; };
    const pushRow = () => { pushField(); rows.push(row); row = []; };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQ) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
        } else field += c;
      } else if (c === '"') inQ = true;
      else if (c === ",") pushField();
      else if (c === "\n") pushRow();
      else if (c !== "\r") field += c;
    }
    if (field.length || row.length) pushRow();
    return rows;
  }

  // CSV import shape: a node section headed by a row naming the
  // columns (label required, notes optional), optionally followed by
  // an edge section — a row whose only cell is "edges", then a header
  // row (from,to required; label,type optional), then edge rows whose
  // endpoints resolve by node label. Returns { nodeRows, edgeRows }
  // or null without a label column.
  function parseCsvImport(text) {
    const records = parseCsvRecords(text)
      .map((cells, i) => ({ cells, row: i + 1 }))
      .filter(({ cells }) => cells.some((cell) => String(cell).trim() !== ""));
    if (!records.length) return null;
    const header = records[0].cells.map((h) => String(h).trim().toLowerCase());
    const li = header.indexOf("label");
    if (li < 0) return null;
    const ni = header.indexOf("notes");
    const nodeRows = [];
    const edgeRows = [];
    let mode = "nodes";
    let edgeCols = null;
    for (const rec of records.slice(1)) {
      const first = String(rec.cells[0] ?? "").trim().toLowerCase();
      if (mode === "nodes" && rec.cells.length === 1 && first === "edges") { mode = "edgeHeader"; continue; }
      if (mode === "edgeHeader") {
        const h = rec.cells.map((c) => String(c).trim().toLowerCase());
        edgeCols = { from: h.indexOf("from"), to: h.indexOf("to"), label: h.indexOf("label"), type: h.indexOf("type") };
        if (edgeCols.from < 0 || edgeCols.to < 0) return null;
        mode = "edges";
        continue;
      }
      if (mode === "edges") {
        edgeRows.push({
          from: rec.cells[edgeCols.from] ?? "", to: rec.cells[edgeCols.to] ?? "",
          label: edgeCols.label >= 0 ? (rec.cells[edgeCols.label] ?? "") : "",
          type: edgeCols.type >= 0 ? (rec.cells[edgeCols.type] ?? "") : "",
          __row: rec.row,
        });
      } else {
        nodeRows.push({ label: rec.cells[li] ?? "", notes: ni >= 0 ? (rec.cells[ni] ?? "") : "", __row: rec.row });
      }
    }
    return { nodeRows, edgeRows };
  }

  // Bounded per-map trash for undo: deletes stash what they removed
  // (a node plus the edges that touched it, or a single edge) and
  // map-undo-delete restores the most recent entry. Bounded to the
  // last 10 deletions per map (the §9 re-review checkpoint figure).
  function gphTrash(m, entry) {
    if (!Array.isArray(m.trash)) m.trash = [];
    m.trash.unshift({ ...entry, at: new Date().toISOString() });
    if (m.trash.length > 10) m.trash.length = 10;
  }

  // Shared typed-property sanitizer for the Bloom-style inspector
  // (node-add initial props + node-update merges). Discipline (the §9
  // re-review checkpoint): props must be a plain object; at most 32
  // keys on the node after the merge — an over-cap call is REJECTED,
  // never silently truncated; keys are cleaned (64) and must be
  // non-empty; values are scalars only (string cleaned to 500, finite
  // number, boolean) or null, which deletes the key under merge
  // semantics. A bad value errors NAMING the key. Returns { props }
  // or { error }.
  function gphSanitizeProps(rawProps, existing) {
    if (typeof rawProps !== "object" || rawProps === null || Array.isArray(rawProps)) {
      return { error: "props must be an object of typed values" };
    }
    const next = { ...(existing || {}) };
    for (const [k, v] of Object.entries(rawProps)) {
      const key = gphClean(k, 64);
      if (!key) return { error: "props keys must be non-empty" };
      if (v === null) { delete next[key]; continue; }
      if (typeof v === "string") next[key] = gphClean(v, 500);
      else if (typeof v === "number" && Number.isFinite(v)) next[key] = v;
      else if (typeof v === "boolean") next[key] = v;
      else return { error: `property "${key}" must be a string, number or boolean` };
    }
    if (Object.keys(next).length > 32) {
      return { error: "props are capped at 32 keys per node" };
    }
    return { props: next };
  }

  registerLensAction("graph", "map-create", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const title = gphClean(params.title, 160);
    if (!title) return { ok: false, error: "map title required" };
    // a fresh map starts with a central node
    const central = { id: gphId("nd"), label: title, notes: "", central: true };
    const map = { id: gphId("mp"), title, description: gphClean(params.description, 2000) || "", nodes: [central], edges: [], createdAt: new Date().toISOString() };
    gphMaps(s, gphActor(ctx)).push(map);
    convergeMaps(ctx);
    saveGraph();
    return { ok: true, result: { map } };
  });

  // map-update — rename or describe a map (the create/read/delete set
  // shipped without it, so a map's title was fixed at creation).
  registerLensAction("graph", "map-update", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.id);
    if (!m) return { ok: false, error: "map not found" };
    if (params.title != null) {
      const t = gphClean(params.title, 160);
      if (!t) return { ok: false, error: "map title required" };
      m.title = t;
    }
    if (params.description != null) m.description = gphClean(params.description, 2000);
    m.updatedAt = new Date().toISOString();
    saveGraph();
    return { ok: true, result: { map: m } };
  });

  // map-orphans — nodes with no edges at all: the unlinked-node view
  // (Obsidian's orphan ritual). Computed from the real edge list.
  registerLensAction("graph", "map-orphans", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.id || params.mapId);
    if (!m) return { ok: false, error: "map not found" };
    const deg = new Map(m.nodes.map((n) => [n.id, 0]));
    for (const e of m.edges) {
      if (deg.has(e.from)) deg.set(e.from, deg.get(e.from) + 1);
      if (deg.has(e.to)) deg.set(e.to, deg.get(e.to) + 1);
    }
    // The central node is excluded by stated choice: it is degree-0
    // on a fresh map but it is the root anchor, not an orphan (the §9
    // re-review checkpoint — a fresh map reports zero orphans).
    const orphans = m.nodes.filter((n) => deg.get(n.id) === 0 && !n.central);
    return { ok: true, result: { orphans, count: orphans.length, nodeCount: m.nodes.length } };
  });

  // map-import — build a real map from a CSV (node section headed
  // label[,notes], optional "edges" section headed from,to[,label,
  // type]) or a JSON document ({nodes:[{label,notes}], edges:
  // [{fromLabel,toLabel,label,type}]}). With params.mapId the import
  // lands in that existing map instead of a new one. Bad rows are
  // reported per-row and skipped; the good rows still land; a node
  // whose label already exists (in the file or the target map) is
  // MERGED — counted, never duplicated, never an error. Caps keep
  // one file from swamping the store: 1,000 node rows + 1,000 edge
  // rows per call, whole-call error over cap, never truncation.
  registerLensAction("graph", "map-import", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const format = String(params.format || "").toLowerCase();
    if (!["csv", "json"].includes(format)) return { ok: false, error: "format must be csv or json" };
    const content = String(params.content == null ? "" : params.content);
    if (!content.trim()) return { ok: false, error: "import content required" };
    if (content.length > 3000000) return { ok: false, error: "import too large (3MB max)" };
    let nodeRows = null;
    let edgeRows = [];
    if (format === "json") {
      let doc = null;
      try { doc = JSON.parse(content); } catch (e) { return { ok: false, error: `invalid JSON: ${e.message}` }; }
      if (!doc || !Array.isArray(doc.nodes)) return { ok: false, error: 'JSON must be an object with a "nodes" array' };
      nodeRows = doc.nodes.map((r, i) => ({ ...(r || {}), __row: i + 1 }));
      edgeRows = (Array.isArray(doc.edges) ? doc.edges : []).map((r, i) => ({ ...(r || {}), __row: i + 1 }));
    } else {
      const parsed = parseCsvImport(content);
      if (!parsed) return { ok: false, error: "CSV needs a header row with a label column" };
      nodeRows = parsed.nodeRows;
      edgeRows = parsed.edgeRows;
    }
    if (nodeRows.length > 1000) return { ok: false, error: "import is capped at 1000 nodes per file" };
    if (edgeRows.length > 1000) return { ok: false, error: "import is capped at 1000 edges per file" };
    const targetId = params.mapId || params.id;
    let map = null;
    if (targetId) {
      map = findMap(s, ctx, targetId);
      if (!map) return { ok: false, error: "map not found" };
    } else {
      map = {
        id: gphId("mp"),
        title: gphClean(params.title, 160) || "Imported map",
        description: gphClean(params.description, 2000) || "",
        nodes: [], edges: [], createdAt: new Date().toISOString(), importedFrom: format,
      };
    }
    const errors = [];
    const byLabel = new Map(map.nodes.map((n) => [String(n.label).trim().toLowerCase(), n]));
    let nodesAdded = 0;
    let nodesMerged = 0;
    nodeRows.forEach((r) => {
      const label = gphClean(r && (r.label != null ? r.label : r.name), 240);
      if (!label) { errors.push({ row: r.__row, error: "node label required" }); return; }
      const key = label.toLowerCase();
      if (byLabel.has(key)) { nodesMerged++; return; }
      const node = { id: gphId("nd"), label, notes: gphClean(r.notes, 2000) || "", central: map.nodes.length === 0 };
      map.nodes.push(node);
      byLabel.set(key, node);
      nodesAdded++;
    });
    if (!nodeRows.length && !edgeRows.length) return { ok: false, error: "no valid nodes to import", errors };
    if (!targetId && nodesAdded === 0) return { ok: false, error: "no valid nodes to import", errors };
    let edgesAdded = 0;
    let edgesSkipped = 0;
    edgeRows.forEach((r) => {
      const from = byLabel.get(String(r && (r.fromLabel != null ? r.fromLabel : r.from) || "").trim().toLowerCase());
      const to = byLabel.get(String(r && (r.toLabel != null ? r.toLabel : r.to) || "").trim().toLowerCase());
      if (!from || !to) { errors.push({ row: r.__row, error: "edge references an unknown node label" }); return; }
      if (from.id === to.id) { errors.push({ row: r.__row, error: "an edge cannot connect a node to itself" }); return; }
      if (map.edges.some((e) => e.from === from.id && e.to === to.id)) { edgesSkipped++; return; }
      map.edges.push({ id: gphId("ed"), from: from.id, to: to.id, label: gphClean(r.label, 80) || "", type: gphClean(r.type, 40) || "" });
      edgesAdded++;
    });
    if (!targetId) gphMaps(s, gphActor(ctx)).push(map);
    saveGraph();
    return { ok: true, result: { map, imported: { nodes: nodesAdded, edges: edgesAdded }, merged: nodesMerged, skipped: { edges: edgesSkipped }, errors } };
  });

  registerLensAction("graph", "map-list", (ctx, _a, _params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const maps = gphMaps(s, gphActor(ctx)).map((m) => ({
      id: m.id, title: m.title, description: m.description || "", nodeCount: m.nodes.length, edgeCount: m.edges.length, createdAt: m.createdAt,
    }));
    return { ok: true, result: { maps, count: maps.length } };
  });

  registerLensAction("graph", "map-detail", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = gphMaps(s, gphActor(ctx)).find((x) => x.id === params.id);
    if (!m) return { ok: false, error: "map not found" };
    convergeMaps(ctx);
    return { ok: true, result: { map: m } };
  });

  registerLensAction("graph", "map-delete", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = gphMaps(s, gphActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "map not found" };
    arr.splice(i, 1);
    convergeMaps(ctx);
    saveGraph();
    return { ok: true, result: { deleted: params.id } };
  });

  function findMap(s, ctx, id) { return gphMaps(s, gphActor(ctx)).find((x) => x.id === id); }

  // Whose is a DTU, and may this user see it? (Same rule the lattice reads
  // use: private / user-scoped / followers-only DTUs are their owner's
  // only; internal ones are nobody's.) A map may LINK any DTU the user can
  // see, but only ever WRITES to a DTU the user authored.
  const gphOwner = (d) => d?.author || d?.ownerId || d?.userId || d?.createdBy || null;
  const gphOwns = (d, userId) => !!d && !!userId && gphOwner(d) === userId;
  function gphCanSee(d, userId) {
    if (!d || d.visibility === "internal") return false;
    const isPrivate = d.privacy === "private" || d.privacy === "followers-only" || d.scope === "user" || d.visibility === "private";
    return !isPrivate || gphOwns(d, userId);
  }
  const gphPersist = (d) => { try { globalThis._concordUpsertDTU?.(d); } catch { /* in-memory copy still serves */ } };

  // #1715 S3: reconcile the caller's maps onto the DTU substrate
  // (backing DTUs for standalone nodes; map edges as typed relations).
  // A convergence failure must never fail the map operation itself —
  // the map is the user's working surface and the reconcile retries
  // on the next touch — so errors are recorded on the lens state for
  // diagnosability instead of thrown.
  function convergeMaps(ctx) {
    const STATE = globalThis._concordSTATE;
    if (!STATE || !STATE.dtus) return;
    try {
      convergeUserMaps(STATE, gphActor(ctx), () => gphId("dt"));
      if (STATE.graphLens) delete STATE.graphLens.lastConvergenceError;
    } catch (e) {
      if (STATE.graphLens) STATE.graphLens.lastConvergenceError = String(e?.message || e);
    }
  }

  // A4 Leg C: the fabric's registered nodes — saved work a lens has
  // registered into the graph through lib/graph-nodes.js (its own store,
  // caller-scoped by each provider). CrossDomainConnections merges
  // these with its DTU sources; without a provider a domain simply has
  // no registered nodes (an honest empty, not an error).
  registerLensAction("graph", "registered-nodes", async (ctx, _artifact, params = {}) => {
    try {
      const domain = typeof params.domain === "string" ? params.domain.trim() : "";
      if (!domain) return { ok: false, error: "domain_required" };
      const { nodes, errors } = await collectGraphNodes({ domain, ctx });
      return { ok: true, result: { nodes, count: nodes.length, ...(Object.keys(errors).length ? { errors } : {}) } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction("graph", "node-add", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.mapId);
    if (!m) return { ok: false, error: "map not found" };
    const label = gphClean(params.label, 240);
    if (!label) return { ok: false, error: "node label required" };
    const node = { id: gphId("nd"), label, notes: gphClean(params.notes, 2000) || "", central: false };
    // Optional initial typed properties, through the same sanitizer
    // node-update uses — validated BEFORE the node lands, so a bad
    // props payload never leaves a half-created node behind.
    if (params.props != null) {
      const clean = gphSanitizeProps(params.props, {});
      if (clean.error) return { ok: false, error: clean.error };
      if (Object.keys(clean.props).length) node.props = clean.props;
    }
    m.nodes.push(node);
    let edge = null;
    if (params.parentId) {
      const parent = m.nodes.find((n) => n.id === params.parentId);
      if (parent) {
        edge = { id: gphId("ed"), from: parent.id, to: node.id, label: "" };
        m.edges.push(edge);
      }
    }
    convergeMaps(ctx);
    saveGraph();
    return { ok: true, result: { node, edge } };
  });

  registerLensAction("graph", "node-update", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.mapId);
    if (!m) return { ok: false, error: "map not found" };
    const node = m.nodes.find((n) => n.id === params.nodeId);
    if (!node) return { ok: false, error: "node not found" };
    if (params.label != null) node.label = gphClean(params.label, 240) || node.label;
    if (params.notes != null) node.notes = gphClean(params.notes, 2000);
    // Typed properties (Bloom-style inspector): params.props merges
    // into node.props through the shared sanitizer — scalar values
    // only, a key set to null is removed, over-cap or non-scalar
    // input is rejected (naming the key), never truncated.
    if (params.props != null) {
      const clean = gphSanitizeProps(params.props, node.props);
      if (clean.error) return { ok: false, error: clean.error };
      node.props = clean.props;
    }
    // The Properties panel is the node's only edit surface and it saves
    // through the props merge above — a string 'notes' property IS the
    // node's notes for the propagation below (FIX-graph-008 completion):
    // mirror it into node.notes, so the text the user actually edited
    // reaches the linked DTU in this same write. A null delete clears it.
    if (params.props != null && Object.prototype.hasOwnProperty.call(params.props, "notes")) {
      node.notes = typeof node.props?.notes === "string" ? node.props.notes : "";
    }
    // A DTU-linked node's edits are the substrate's edits (FIX-graph-008):
    // propagate label/notes to the linked DTU in this same write, so the
    // DTU's Summary / Full Content never keep a stale title behind the
    // separate manual sync-to-dtu step. Same duck-typed store access as
    // sync-to-dtu; an unreadable store or a vanished DTU degrades to a
    // graph-only edit — it never fabricates a sync that did not happen.
    if (node.dtuId) {
      const STATE = globalThis._concordSTATE;
      if (STATE && typeof STATE.dtus?.get === "function") {
        const dtu = STATE.dtus.get(node.dtuId);
        // Only your own DTU follows your map edits; a linked DTU someone
        // else made is referenced, never rewritten.
        if (dtu && gphOwns(dtu, gphActor(ctx))) {
          dtu.title = node.label;
          if (node.notes) {
            dtu.content = node.notes;
            if (dtu.human && typeof dtu.human === "object") dtu.human.summary = node.notes;
          }
          dtu.updatedAt = new Date().toISOString();
          node.syncedAt = dtu.updatedAt;
          gphPersist(dtu);
        }
      }
    }
    convergeMaps(ctx);
    saveGraph();
    return { ok: true, result: { node } };
  });

  registerLensAction("graph", "node-delete", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.mapId);
    if (!m) return { ok: false, error: "map not found" };
    const node = m.nodes.find((n) => n.id === params.nodeId);
    if (!node) return { ok: false, error: "node not found" };
    if (node.central) return { ok: false, error: "cannot delete the central node" };
    const removedEdges = m.edges.filter((e) => e.from === params.nodeId || e.to === params.nodeId);
    m.nodes = m.nodes.filter((n) => n.id !== params.nodeId);
    m.edges = m.edges.filter((e) => e.from !== params.nodeId && e.to !== params.nodeId);
    gphTrash(m, { kind: "node", node: { ...node }, edges: removedEdges });
    convergeMaps(ctx);
    saveGraph();
    return { ok: true, result: { deleted: params.nodeId, undoable: true } };
  });

  registerLensAction("graph", "edge-add", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.mapId);
    if (!m) return { ok: false, error: "map not found" };
    const from = m.nodes.find((n) => n.id === params.fromNodeId);
    const to = m.nodes.find((n) => n.id === params.toNodeId);
    if (!from || !to) return { ok: false, error: "both nodes must exist" };
    if (from.id === to.id) return { ok: false, error: "an edge cannot connect a node to itself" };
    if (m.edges.some((e) => e.from === from.id && e.to === to.id)) return { ok: false, error: "edge already exists" };
    const edge = { id: gphId("ed"), from: from.id, to: to.id, label: gphClean(params.label, 80) || "", type: gphClean(params.type, 40) || "" };
    m.edges.push(edge);
    convergeMaps(ctx);
    saveGraph();
    return { ok: true, result: { edge } };
  });

  // edge-update — edit an edge's label or type (add/delete shipped
  // without it, so a typo'd label meant delete + recreate).
  registerLensAction("graph", "edge-update", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.mapId);
    if (!m) return { ok: false, error: "map not found" };
    const edge = m.edges.find((e) => e.id === params.edgeId);
    if (!edge) return { ok: false, error: "edge not found" };
    if (params.label != null) edge.label = gphClean(params.label, 80);
    if (params.type != null) edge.type = gphClean(params.type, 40);
    saveGraph();
    return { ok: true, result: { edge } };
  });

  registerLensAction("graph", "edge-delete", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.mapId);
    if (!m) return { ok: false, error: "map not found" };
    const i = m.edges.findIndex((e) => e.id === params.edgeId);
    if (i < 0) return { ok: false, error: "edge not found" };
    const [removed] = m.edges.splice(i, 1);
    gphTrash(m, { kind: "edge", edge: { ...removed } });
    convergeMaps(ctx);
    saveGraph();
    return { ok: true, result: { deleted: params.edgeId, undoable: true } };
  });

  // map-undo-delete — restore the most recent node/edge deletion on
  // this map. A node comes back with the edges that touched it (when
  // their other endpoint still exists); an edge comes back only when
  // both endpoints still exist. The trash entry is consumed only on
  // success, so a failed restore can be retried after fixing the map.
  registerLensAction("graph", "map-undo-delete", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.id || params.mapId);
    if (!m) return { ok: false, error: "map not found" };
    const t = Array.isArray(m.trash) ? m.trash[0] : null;
    if (!t) return { ok: false, error: "nothing to undo" };
    if (t.kind === "edge") {
      const ids = new Set(m.nodes.map((n) => n.id));
      if (!ids.has(t.edge.from) || !ids.has(t.edge.to)) {
        return { ok: false, error: "cannot restore that edge — an endpoint node is gone" };
      }
      m.trash.shift();
      // Never mint a duplicate directed pair: edge-add forbids them,
      // so if the same (from,to) was re-created while this edge sat
      // in the trash, the connection already stands — the entry is
      // consumed and the standing edge is reported instead.
      const standing = m.edges.find((e) => e.from === t.edge.from && e.to === t.edge.to);
      if (standing) {
        saveGraph();
        return { ok: true, result: { restored: "edge", edge: standing, alreadyPresent: true } };
      }
      m.edges.push(t.edge);
      saveGraph();
      return { ok: true, result: { restored: "edge", edge: t.edge } };
    }
    m.trash.shift();
    if (!m.nodes.some((n) => n.id === t.node.id)) m.nodes.push(t.node);
    const ids = new Set(m.nodes.map((n) => n.id));
    let restoredEdges = 0;
    for (const e of t.edges || []) {
      const pairStands = m.edges.some((x) => x.from === e.from && x.to === e.to);
      if (ids.has(e.from) && ids.has(e.to) && !pairStands) {
        m.edges.push(e);
        restoredEdges++;
      }
    }
    saveGraph();
    return { ok: true, result: { restored: "node", node: t.node, restoredEdges } };
  });

  /**
   * map-merge-nodes — merge two REAL, already-persisted nodes on a stored
   * map into one. This is the honest replacement for the `graph.merge`
   * sandbox macro (server.js), which only ever operated on a transient
   * artifact.data scratch object that was never saved. This macro operates
   * on `m.nodes`/`m.edges` via `findMap`, exactly like every other mutating
   * macro in this file, and persists via `saveGraph()`.
   *
   * params: { mapId, sourceNodeId, targetNodeId, keepId? }
   *   - sourceNodeId / targetNodeId: the two real nodes to merge (order
   *     doesn't imply anything by itself).
   *   - keepId (optional): which of the two survives. Defaults to
   *     targetNodeId (the conventional "merge source into target" reading).
   *     If provided, it must be one of sourceNodeId/targetNodeId — an
   *     unrecognized keepId is rejected rather than silently ignored.
   *
   * Correctness contract:
   *   - every edge touching the losing node is re-pointed to the surviving
   *     node's id (edges are never silently dropped);
   *   - a self-loop created by re-pointing (the direct edge that used to
   *     connect the two merged nodes) is removed — merging a node with
   *     itself is meaningless as an edge;
   *   - duplicate edges created by re-pointing (target already had an edge
   *     to the same third node the source also pointed at) are deduplicated
   *     using the SAME directed (from,to) uniqueness rule `edge-add` already
   *     enforces (`m.edges.some(e => e.from === from.id && e.to === to.id)`)
   *     — an edge in the opposite direction is a distinct edge, not a dup;
   *   - the losing node's own data is never silently discarded: its notes
   *     are appended onto the survivor's notes (labelled with the losing
   *     node's own label), its `dtuId` link is inherited if the survivor
   *     doesn't already have one, its `central` flag transfers onto the
   *     survivor if the survivor wasn't already central (so a map never
   *     loses its one central node to a merge), and full provenance —
   *     the losing node's id/label plus any of ITS prior mergedFrom
   *     history — is recorded on the survivor's `mergedFrom` array.
   */
  registerLensAction("graph", "map-merge-nodes", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.mapId);
    if (!m) return { ok: false, error: "map not found" };

    const sourceId = params.sourceNodeId;
    const targetId = params.targetNodeId;
    if (!sourceId || !targetId) return { ok: false, error: "sourceNodeId and targetNodeId required" };
    if (sourceId === targetId) return { ok: false, error: "cannot merge a node with itself" };

    const sourceNode = m.nodes.find((n) => n.id === sourceId);
    const targetNode = m.nodes.find((n) => n.id === targetId);
    if (!sourceNode || !targetNode) return { ok: false, error: "both nodes must exist in the map" };

    let keepId = targetId;
    if (params.keepId != null) {
      if (params.keepId !== sourceId && params.keepId !== targetId) {
        return { ok: false, error: "keepId must be either sourceNodeId or targetNodeId" };
      }
      keepId = params.keepId;
    }
    const loseId = keepId === sourceId ? targetId : sourceId;
    const survivor = keepId === sourceId ? sourceNode : targetNode;
    const loser = keepId === sourceId ? targetNode : sourceNode;

    // Honestly fold the losing node's own data into the survivor rather
    // than silently discarding it.
    if (loser.notes) {
      const tag = `[merged from "${loser.label}"]: ${loser.notes}`;
      survivor.notes = gphClean(survivor.notes ? `${survivor.notes}\n\n${tag}` : tag, 4000);
    }
    if (!survivor.dtuId && loser.dtuId) survivor.dtuId = loser.dtuId;
    if (loser.central && !survivor.central) survivor.central = true;
    survivor.mergedFrom = [
      ...(survivor.mergedFrom || []),
      { id: loser.id, label: loser.label },
      ...(loser.mergedFrom || []),
    ];

    // Re-point every edge referencing the losing node onto the survivor.
    let edgesRepointed = 0;
    for (const e of m.edges) {
      if (e.from === loseId) { e.from = keepId; edgesRepointed++; }
      if (e.to === loseId) { e.to = keepId; edgesRepointed++; }
    }

    // Drop self-loops created by re-pointing (the direct edge that used to
    // connect the two now-merged nodes no longer means anything).
    const beforeSelfLoop = m.edges.length;
    m.edges = m.edges.filter((e) => e.from !== e.to);
    const selfLoopsDropped = beforeSelfLoop - m.edges.length;

    // Dedupe using edge-add's own directed (from,to) uniqueness rule —
    // opposite-direction edges are distinct, same-direction repeats aren't.
    const seen = new Set();
    const deduped = [];
    let duplicateEdgesRemoved = 0;
    for (const e of m.edges) {
      const key = `${e.from}::${e.to}`;
      if (seen.has(key)) { duplicateEdgesRemoved++; continue; }
      seen.add(key);
      deduped.push(e);
    }
    m.edges = deduped;

    // Remove the losing node from the map.
    m.nodes = m.nodes.filter((n) => n.id !== loseId);

    convergeMaps(ctx);
    saveGraph();
    return {
      ok: true,
      result: {
        mapId: m.id,
        keptNodeId: keepId,
        removedNodeId: loseId,
        node: survivor,
        edgesRepointed,
        selfLoopsDropped,
        duplicateEdgesRemoved,
        nodeCount: m.nodes.length,
        edgeCount: m.edges.length,
      },
    };
  });

  // map-metrics — degree distribution + most-connected node over a map.
  registerLensAction("graph", "map-metrics", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.id);
    if (!m) return { ok: false, error: "map not found" };
    const degree = {};
    for (const n of m.nodes) degree[n.id] = 0;
    for (const e of m.edges) { degree[e.from] = (degree[e.from] || 0) + 1; degree[e.to] = (degree[e.to] || 0) + 1; }
    let hub = null;
    for (const n of m.nodes) {
      if (!hub || degree[n.id] > degree[hub.id]) hub = n;
    }
    const isolated = m.nodes.filter((n) => degree[n.id] === 0 && !n.central);
    return {
      ok: true,
      result: {
        nodeCount: m.nodes.length,
        edgeCount: m.edges.length,
        avgDegree: m.nodes.length > 0 ? Math.round((m.edges.length * 2 / m.nodes.length) * 100) / 100 : 0,
        mostConnected: hub ? { label: hub.label, degree: degree[hub.id] } : null,
        isolatedNodes: isolated.length,
      },
    };
  });

  registerLensAction("graph", "graph-dashboard", (ctx, _a, _params = {}) => {
  try {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const maps = gphMaps(s, gphActor(ctx));
    return {
      ok: true,
      result: {
        // Legacy fields: these count the caller's MAPS only (the
        // field names predate the convergence and are kept for
        // existing consumers; `source` names the universe).
        source: "user-maps",
        maps: maps.length,
        totalNodes: maps.reduce((n, m) => n + m.nodes.length, 0),
        totalEdges: maps.reduce((n, m) => n + m.edges.length, 0),
        // #1715 S4: the single counting source — substrate counts
        // under source-named fields, from lib/substrate-counts.js.
        counts: substrateCounts(globalThis._concordSTATE, gphActor(ctx)),
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ─────────────────────────────────────────────────────────────────
  // Feature-parity backlog (vs Obsidian graph view / Kumu)
  // ─────────────────────────────────────────────────────────────────

  // Build an undirected adjacency map over a stored map's nodes/edges.
  function buildAdjacency(m) {
    const adj = new Map();
    for (const n of m.nodes) adj.set(n.id, new Set());
    for (const e of m.edges) {
      if (adj.has(e.from)) adj.get(e.from).add(e.to);
      if (adj.has(e.to)) adj.get(e.to).add(e.from);
    }
    return adj;
  }

  /**
   * local-graph
   * Return the neighborhood of a single node up to an adjustable depth
   * (Obsidian's "Local graph" pane). params: { mapId, nodeId, depth }
   */
  registerLensAction("graph", "local-graph", (ctx, _a, params = {}) => {
  try {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.mapId);
    if (!m) return { ok: false, error: "map not found" };
    const root = m.nodes.find((n) => n.id === params.nodeId);
    if (!root) return { ok: false, error: "node not found" };
    convergeMaps(ctx);
    const depth = Math.max(1, Math.min(6, parseInt(params.depth, 10) || 1));
    const adj = buildAdjacency(m);

    // BFS outward to `depth`, tracking the shortest hop count for each node.
    const hops = new Map([[root.id, 0]]);
    let frontier = [root.id];
    for (let d = 0; d < depth; d++) {
      const next = [];
      for (const id of frontier) {
        for (const nb of adj.get(id) || []) {
          if (!hops.has(nb)) { hops.set(nb, d + 1); next.push(nb); }
        }
      }
      frontier = next;
    }

    const idSet = new Set(hops.keys());
    const nodes = m.nodes
      .filter((n) => idSet.has(n.id))
      .map((n) => ({ ...n, hops: hops.get(n.id) }));
    const edges = m.edges.filter((e) => idSet.has(e.from) && idSet.has(e.to));

    return {
      ok: true,
      result: {
        rootId: root.id,
        depth,
        nodeCount: nodes.length,
        edgeCount: edges.length,
        nodes,
        edges,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * filter-save — persist a named saved filter / query (Obsidian filter groups).
   * A filter is a set of predicates evaluated against map nodes:
   *   { labelContains, tag, central (bool), minDegree, hopWithinOf }
   * params: { name, query }
   */
  function gphFilters(s, userId) {
    if (!(s.filters instanceof Map)) s.filters = new Map();
    if (!s.filters.has(userId)) s.filters.set(userId, []);
    return s.filters.get(userId);
  }

  registerLensAction("graph", "filter-save", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = gphClean(params.name, 80);
    if (!name) return { ok: false, error: "filter name required" };
    const q = params.query && typeof params.query === "object" ? params.query : {};
    const query = {
      labelContains: gphClean(q.labelContains, 120) || "",
      tag: gphClean(q.tag, 60) || "",
      central: q.central === true || q.central === "true" || null,
      minDegree: Number.isFinite(+q.minDegree) ? Math.max(0, parseInt(q.minDegree, 10)) : null,
    };
    const arr = gphFilters(s, gphActor(ctx));
    const existing = arr.find((f) => f.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      existing.query = query;
      existing.updatedAt = new Date().toISOString();
      saveGraph();
      return { ok: true, result: { filter: existing, updated: true } };
    }
    const filter = { id: gphId("ft"), name, query, createdAt: new Date().toISOString() };
    arr.push(filter);
    saveGraph();
    return { ok: true, result: { filter, updated: false } };
  });

  registerLensAction("graph", "filter-list", (ctx, _a, _params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const filters = gphFilters(s, gphActor(ctx));
    return { ok: true, result: { filters, count: filters.length } };
  });

  registerLensAction("graph", "filter-delete", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = gphFilters(s, gphActor(ctx));
    const i = arr.findIndex((f) => f.id === params.id);
    if (i < 0) return { ok: false, error: "filter not found" };
    arr.splice(i, 1);
    saveGraph();
    return { ok: true, result: { deleted: params.id } };
  });

  /**
   * filter-apply — run a saved (or inline) filter against a map and return
   * the matching node ids. params: { mapId, filterId } OR { mapId, query }
   */
  registerLensAction("graph", "filter-apply", (ctx, _a, params = {}) => {
  try {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.mapId);
    if (!m) return { ok: false, error: "map not found" };

    let query = params.query && typeof params.query === "object" ? params.query : null;
    if (!query && params.filterId) {
      const f = gphFilters(s, gphActor(ctx)).find((x) => x.id === params.filterId);
      if (!f) return { ok: false, error: "filter not found" };
      query = f.query;
    }
    if (!query) return { ok: false, error: "provide a filterId or an inline query" };

    const degree = {};
    for (const n of m.nodes) degree[n.id] = 0;
    for (const e of m.edges) { degree[e.from] = (degree[e.from] || 0) + 1; degree[e.to] = (degree[e.to] || 0) + 1; }

    const lc = (query.labelContains || "").toLowerCase();
    const tag = (query.tag || "").toLowerCase();
    const matched = m.nodes.filter((n) => {
      if (lc && !String(n.label || "").toLowerCase().includes(lc)) return false;
      if (tag && !(Array.isArray(n.tags) ? n.tags : []).some((t) => String(t).toLowerCase().includes(tag))) return false;
      if (query.central === true && !n.central) return false;
      if (query.minDegree != null && (degree[n.id] || 0) < query.minDegree) return false;
      return true;
    });

    return {
      ok: true,
      result: {
        mapId: m.id,
        matchedIds: matched.map((n) => n.id),
        matchCount: matched.length,
        totalNodes: m.nodes.length,
        query,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * group-rules-set — define color-grouping rules for a map.
   * A rule colors any node whose label/tag matches its predicate.
   * params: { mapId, rules: [{ name, color, labelContains?, tag? }] }
   */
  registerLensAction("graph", "group-rules-set", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.mapId);
    if (!m) return { ok: false, error: "map not found" };
    if (!Array.isArray(params.rules)) return { ok: false, error: "rules array required" };
    const HEX = /^#[0-9a-fA-F]{3,8}$/;
    const rules = [];
    for (const r of params.rules.slice(0, 24)) {
      const name = gphClean(r?.name, 60);
      const color = gphClean(r?.color, 12);
      if (!name || !HEX.test(color)) continue;
      rules.push({
        id: gphId("gr"),
        name,
        color,
        labelContains: gphClean(r?.labelContains, 120) || "",
        tag: gphClean(r?.tag, 60) || "",
      });
    }
    m.groupRules = rules;
    saveGraph();
    return { ok: true, result: { mapId: m.id, rules, count: rules.length } };
  });

  /**
   * group-rules-get — return a map's color rules and the node→color
   * assignment they produce (first matching rule wins).
   */
  registerLensAction("graph", "group-rules-get", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.id);
    if (!m) return { ok: false, error: "map not found" };
    const rules = Array.isArray(m.groupRules) ? m.groupRules : [];
    const assignments = {};
    for (const n of m.nodes) {
      const label = String(n.label || "").toLowerCase();
      const tags = (Array.isArray(n.tags) ? n.tags : []).map((t) => String(t).toLowerCase());
      for (const r of rules) {
        const lcOk = !r.labelContains || label.includes(r.labelContains.toLowerCase());
        const tagOk = !r.tag || tags.some((t) => t.includes(r.tag.toLowerCase()));
        if ((r.labelContains || r.tag) && lcOk && tagOk) { assignments[n.id] = r.color; break; }
      }
    }
    return { ok: true, result: { mapId: m.id, rules, assignments, groupedCount: Object.keys(assignments).length } };
  });

  /**
   * timeline — animate graph growth over time. Returns the subset of
   * nodes/edges that existed at-or-before a given timeline index, derived
   * from real createdAt timestamps. params: { mapId, index? }
   */
  registerLensAction("graph", "timeline", (ctx, _a, params = {}) => {
  try {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.id || params.mapId);
    if (!m) return { ok: false, error: "map not found" };

    // The central node carries the map's createdAt; nodes without a
    // timestamp inherit the map birth so the timeline always anchors.
    const birth = m.createdAt || new Date(0).toISOString();
    const stamps = [...new Set([
      birth,
      ...m.nodes.map((n) => n.createdAt || birth),
      ...m.edges.map((e) => e.createdAt || birth),
    ])].sort();

    const total = stamps.length;
    const idx = params.index == null
      ? total - 1
      : Math.max(0, Math.min(total - 1, parseInt(params.index, 10) || 0));
    const cutoff = stamps[idx];

    const nodes = m.nodes.filter((n) => (n.createdAt || birth) <= cutoff);
    const visibleIds = new Set(nodes.map((n) => n.id));
    const edges = m.edges.filter(
      (e) => (e.createdAt || birth) <= cutoff && visibleIds.has(e.from) && visibleIds.has(e.to),
    );

    return {
      ok: true,
      result: {
        mapId: m.id,
        frameCount: total,
        index: idx,
        cutoff,
        frames: stamps,
        nodeCount: nodes.length,
        edgeCount: edges.length,
        nodes,
        edges,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * layout — compute node positions for a map using a chosen algorithm
   * beyond force: hierarchical | radial | circular.
   * params: { mapId, algorithm, width?, height? }
   */
  registerLensAction("graph", "layout", (ctx, _a, params = {}) => {
  try {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.mapId || params.id);
    if (!m) return { ok: false, error: "map not found" };
    const algorithm = String(params.algorithm || "radial").toLowerCase();
    if (!["hierarchical", "radial", "circular"].includes(algorithm)) {
      return { ok: false, error: "algorithm must be hierarchical, radial or circular" };
    }
    const width = Math.max(200, Math.min(4000, parseInt(params.width, 10) || 900));
    const height = Math.max(200, Math.min(4000, parseInt(params.height, 10) || 600));
    const cx = width / 2;
    const cy = height / 2;
    const adj = buildAdjacency(m);
    const positions = {};

    if (algorithm === "circular") {
      const n = m.nodes.length || 1;
      const radius = Math.min(width, height) * 0.4;
      m.nodes.forEach((nd, i) => {
        const a = (2 * Math.PI * i) / n;
        positions[nd.id] = { x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius };
      });
    } else {
      // BFS-level layering rooted at the central node (or first node).
      const root = m.nodes.find((nd) => nd.central) || m.nodes[0];
      const level = new Map();
      if (root) {
        level.set(root.id, 0);
        let frontier = [root.id];
        while (frontier.length) {
          const next = [];
          for (const id of frontier) {
            for (const nb of adj.get(id) || []) {
              if (!level.has(nb)) { level.set(nb, level.get(id) + 1); next.push(nb); }
            }
          }
          frontier = next;
        }
      }
      // Unreached nodes form a trailing ring/row.
      let maxLevel = 0;
      for (const v of level.values()) if (v > maxLevel) maxLevel = v;
      const orphanLevel = maxLevel + 1;
      for (const nd of m.nodes) if (!level.has(nd.id)) level.set(nd.id, orphanLevel);

      const byLevel = new Map();
      for (const [id, lv] of level) {
        if (!byLevel.has(lv)) byLevel.set(lv, []);
        byLevel.get(lv).push(id);
      }
      const depthCount = Math.max(1, byLevel.size);

      for (const [lv, ids] of byLevel) {
        ids.forEach((id, i) => {
          if (algorithm === "radial") {
            if (lv === 0) { positions[id] = { x: cx, y: cy }; return; }
            const ring = (Math.min(width, height) * 0.42 * lv) / Math.max(1, orphanLevel + 1);
            const a = (2 * Math.PI * i) / ids.length;
            positions[id] = { x: cx + Math.cos(a) * ring, y: cy + Math.sin(a) * ring };
          } else {
            // hierarchical: rows top→bottom, evenly spaced within a row
            const rowY = ((lv + 0.5) / (depthCount + 0.0)) * height;
            const colX = ((i + 1) / (ids.length + 1)) * width;
            positions[id] = { x: colX, y: rowY };
          }
        });
      }
    }

    // Persist positions on the map so layout survives a reload.
    m.layout = { algorithm, width, height, positions, computedAt: new Date().toISOString() };
    saveGraph();
    return {
      ok: true,
      result: { mapId: m.id, algorithm, width, height, positions, nodeCount: m.nodes.length },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * sync-to-dtu — bidirectional sync: push a node's edited label/notes
   * back to its underlying DTU so graph edits update the substrate.
   * params: { mapId, nodeId } — node must carry a dtuId reference.
   */
  registerLensAction("graph", "sync-to-dtu", (ctx, _a, params = {}) => {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return { ok: false, error: "STATE unavailable" };
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.mapId);
    if (!m) return { ok: false, error: "map not found" };
    const node = m.nodes.find((n) => n.id === params.nodeId);
    if (!node) return { ok: false, error: "node not found" };
    if (!node.dtuId) return { ok: false, error: "node has no linked DTU to sync" };
    // Duck-type, not `instanceof Map`: STATE.dtus is a write-through store
    // object (server.js `createDTUStore`), not a literal Map, once wired —
    // an `instanceof Map` guard here always short-circuited to this branch
    // instead of ever reaching the real lookup below. Matches the duck-typed
    // checks already used for this same store elsewhere in server.js
    // (e.g. `typeof STATE.dtus?.get === "function"`).
    if (typeof STATE.dtus?.get !== "function") return { ok: false, error: "DTU store unavailable" };
    const dtu = STATE.dtus.get(node.dtuId);
    if (!dtu) return { ok: false, error: "linked DTU not found" };
    if (!gphOwns(dtu, gphActor(ctx))) return { ok: false, error: "you can only sync to a DTU you made" };

    // Apply the graph-side edits to the DTU's human-readable layers.
    dtu.title = node.label;
    if (node.notes) {
      dtu.content = node.notes;
      if (dtu.human && typeof dtu.human === "object") dtu.human.summary = node.notes;
    }
    dtu.updatedAt = new Date().toISOString();
    node.syncedAt = dtu.updatedAt;
    gphPersist(dtu);
    saveGraph();
    return {
      ok: true,
      result: { mapId: m.id, nodeId: node.id, dtuId: node.dtuId, syncedAt: dtu.updatedAt },
    };
  });

  /**
   * link-node-dtu — attach a DTU reference to a graph node so it can be
   * bidirectionally synced. params: { mapId, nodeId, dtuId }
   */
  registerLensAction("graph", "link-node-dtu", (ctx, _a, params = {}) => {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.mapId);
    if (!m) return { ok: false, error: "map not found" };
    const node = m.nodes.find((n) => n.id === params.nodeId);
    if (!node) return { ok: false, error: "node not found" };
    const dtuId = gphClean(params.dtuId, 80);
    if (!dtuId) return { ok: false, error: "dtuId required" };
    // Validate at link time (F9): a bogus id used to link happily and
    // only failed later, at sync time. When the DTU store is readable,
    // reject a nonexistent DTU right here. Duck-typed, mirroring
    // sync-to-dtu's store access; when the store is unavailable the
    // link proceeds — validation degrades, it does not fabricate.
    const linkState = globalThis._concordSTATE;
    // Someone's private DTU answers exactly like a missing one: no probe.
    if (typeof linkState?.dtus?.get === "function" && !gphCanSee(linkState.dtus.get(dtuId), gphActor(ctx))) {
      return { ok: false, error: "That DTU doesn't exist — check the id and try again." };
    }
    node.dtuId = dtuId;
    saveGraph();
    return { ok: true, result: { nodeId: node.id, dtuId } };
  });

  /**
   * verify-dtu — run the real DTU integrity check (lib/dtu-integrity)
   * for one DTU and report its honest state (F9): "verified" (hash +
   * signature chain match), "tampered" (a check failed), or
   * "unanchored" (no integrity record exists yet — the third state,
   * never dressed up as verified). The integrity system is otherwise
   * only constructed into app.locals at startup and never called;
   * this builds it from the same STATE.db handle startup uses.
   * params: { dtuId }
   */
  let gphIntegritySystem = null;
  registerLensAction("graph", "verify-dtu", (ctx, _a, params = {}) => {
    const STATE = globalThis._concordSTATE;
    const dtuId = gphClean(params.dtuId, 80);
    if (!dtuId) return { ok: false, error: "dtuId required" };
    if (typeof STATE?.dtus?.get !== "function") return { ok: false, error: "DTU store unavailable" };
    const dtu = STATE.dtus.get(dtuId);
    if (!dtu) return { ok: false, error: "DTU not found" };
    const db = STATE.db || globalThis._concordDB;
    if (!db) return { ok: false, error: "integrity store unavailable" };
    try {
      if (!gphIntegritySystem) {
        initIntegrityTable(db);
        gphIntegritySystem = createIntegritySystem(db);
      }
      const v = gphIntegritySystem.verify(dtu);
      if (!v || !v.ok) return { ok: false, error: "integrity check unavailable" };
      const status = v.isValid ? "verified" : (v.reason === "no_integrity_record" ? "unanchored" : "tampered");
      return { ok: true, result: {
        dtuId, status, isValid: !!v.isValid,
        contentMatch: v.contentMatch ?? null,
        signatureValid: v.signatureValid ?? null,
        contentHash: v.contentHash || null,
        checkedAt: new Date().toISOString(),
      } };
    } catch (_e) {
      return { ok: false, error: "integrity check failed" };
    }
  });

  /**
   * export-view — export a map (optionally a filtered subset) as JSON or
   * SVG with the current view state (zoom/pan/layout) baked in.
   * params: { mapId, format ('svg'|'json'), zoom?, panX?, panY?, nodeIds? }
   */
  registerLensAction("graph", "export-view", (ctx, _a, params = {}) => {
  try {
    const s = getGraphState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const m = findMap(s, ctx, params.mapId || params.id);
    if (!m) return { ok: false, error: "map not found" };
    const format = String(params.format || "json").toLowerCase();
    if (!["json", "svg"].includes(format)) return { ok: false, error: "format must be json or svg" };

    const zoom = Number.isFinite(+params.zoom) ? Math.max(0.1, Math.min(8, +params.zoom)) : 1;
    const panX = Number.isFinite(+params.panX) ? +params.panX : 0;
    const panY = Number.isFinite(+params.panY) ? +params.panY : 0;

    const idFilter = Array.isArray(params.nodeIds) && params.nodeIds.length
      ? new Set(params.nodeIds.map(String))
      : null;
    const nodes = idFilter ? m.nodes.filter((n) => idFilter.has(n.id)) : m.nodes;
    const visible = new Set(nodes.map((n) => n.id));
    const edges = m.edges.filter((e) => visible.has(e.from) && visible.has(e.to));

    // Resolve positions: persisted layout > stored node x/y > circular fallback.
    const layoutPos = m.layout?.positions || {};
    const pos = {};
    nodes.forEach((n, i) => {
      if (layoutPos[n.id]) pos[n.id] = layoutPos[n.id];
      else if (Number.isFinite(n.x) && Number.isFinite(n.y)) pos[n.id] = { x: n.x, y: n.y };
      else {
        const a = (2 * Math.PI * i) / Math.max(1, nodes.length);
        pos[n.id] = { x: 450 + Math.cos(a) * 300, y: 300 + Math.sin(a) * 300 };
      }
    });

    const viewState = { zoom, panX, panY, layout: m.layout?.algorithm || "force" };

    if (format === "json") {
      return {
        ok: true,
        result: {
          format: "json",
          mapId: m.id,
          viewState,
          export: {
            title: m.title,
            viewState,
            nodes: nodes.map((n) => ({ id: n.id, label: n.label, central: !!n.central, ...pos[n.id] })),
            edges: edges.map((e) => ({ from: e.from, to: e.to, label: e.label || "" })),
          },
        },
      };
    }

    // SVG — bake the view transform into a <g transform="...">.
    const W = 900;
    const H = 600;
    const esc = (v) => String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const ruleColor = (() => {
      const rules = Array.isArray(m.groupRules) ? m.groupRules : [];
      return (n) => {
        const label = String(n.label || "").toLowerCase();
        const tags = (Array.isArray(n.tags) ? n.tags : []).map((t) => String(t).toLowerCase());
        for (const r of rules) {
          const lcOk = !r.labelContains || label.includes(r.labelContains.toLowerCase());
          const tagOk = !r.tag || tags.some((t) => t.includes(r.tag.toLowerCase()));
          if ((r.labelContains || r.tag) && lcOk && tagOk) return r.color;
        }
        return n.central ? "#a855f7" : "#00d4ff";
      };
    })();

    const edgeSvg = edges.map((e) => {
      const a = pos[e.from];
      const b = pos[e.to];
      if (!a || !b) return "";
      return `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="#475569" stroke-width="1.5"/>`;
    }).join("");
    const nodeSvg = nodes.map((n) => {
      const p = pos[n.id];
      if (!p) return "";
      const r = n.central ? 14 : 9;
      return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r}" fill="${ruleColor(n)}"/>`
        + `<text x="${p.x.toFixed(1)}" y="${(p.y + r + 12).toFixed(1)}" font-size="11" fill="#cbd5e1" text-anchor="middle">${esc(String(n.label).slice(0, 28))}</text>`;
    }).join("");

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`
      + `<rect width="${W}" height="${H}" fill="#0a0e14"/>`
      + `<g transform="translate(${panX.toFixed(1)},${panY.toFixed(1)}) scale(${zoom})">`
      + edgeSvg + nodeSvg
      + `</g></svg>`;

    return {
      ok: true,
      result: {
        format: "svg",
        mapId: m.id,
        viewState,
        nodeCount: nodes.length,
        edgeCount: edges.length,
        svg,
      },
    };
    } catch (e) { return handlerFailure(e); }
});
}
