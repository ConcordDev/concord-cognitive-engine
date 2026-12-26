
// AD-A22 authored dialogue trees (+ S24). Compiler/validator over
// the real authored dialogue shape: quest nodes, moral_branch
// option edges, breadcrumb clue nodes (unlocks_after), and quest
// links (prerequisites/follow_up/next). Broken links, duplicate
// ids, orphan options (no trigger and no consequence), and
// follow-up cycles are NAMED, never smoothed. CP-03 Grok content
// slices were NOT FOUND (B3 audit): labelled missing, no dialogue
// is generated to fill them. Behind cf.quest.dialogueTrees (OFF).
export function compileDialogueTrees(quests = []) {
  const rows = (Array.isArray(quests) ? quests : []).filter((q) => q?.id);
  const ids = new Set(); const duplicates = [];
  for (const q of rows) {
    if (ids.has(q.id)) duplicates.push(q.id); ids.add(q.id);
  }
  const nodes = [], edges = [], brokenLinks = [], orphanOptions = [];
  for (const q of rows) {
    nodes.push({ nodeId: q.id, kind: "quest",
      hasDialogue: Boolean(q.description || q.moral_branch
        || (q.breadcrumbs ?? []).length) });
    for (const ref of [...(q.follow_up_quest_ids ?? []),
        ...(q.next_quest_id ? [q.next_quest_id] : [])]) {
      edges.push({ from: q.id, to: ref, kind: "follow-up" });
      if (!ids.has(ref)) {brokenLinks.push({ from: q.id, to: ref,
        kind: "follow-up" });}
    }
    for (const ref of q.prerequisites ?? []) {
      edges.push({ from: ref, to: q.id, kind: "prerequisite" });
      if (!ids.has(ref)) {brokenLinks.push({ from: q.id, to: ref,
        kind: "prerequisite" });}
    }
    for (const opt of q.moral_branch?.options ?? []) {
      nodes.push({ nodeId: `${q.id}:${opt.id}`, kind: "branch-option" });
      edges.push({ from: q.id, to: `${q.id}:${opt.id}`, kind: "branch" });
      if (!opt.trigger && !opt.consequence)
        {orphanOptions.push({ questId: q.id, optionId: opt.id });}
    }
    const objectiveIds = new Set((q.objectives ?? []).map((o) => o.id));
    for (const b of q.breadcrumbs ?? []) {
      if (!b?.id) continue;
      nodes.push({ nodeId: b.id, kind: "clue" });
      edges.push({ from: q.id, to: b.id, kind: "breadcrumb" });
      if (b.unlocks_after && !objectiveIds.has(b.unlocks_after))
        {brokenLinks.push({ from: b.id, to: b.unlocks_after,
          kind: "unlocks_after" });}
    }
  }
  // Cycle detection over follow-up edges only (prereq edges point
  // backward by design and would false-positive).
  const adj = new Map();
  for (const e of edges) {if (e.kind === "follow-up" && ids.has(e.to)) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    adj.get(e.from).push(e.to);
  }}
  const cycles = []; const state = new Map();
  const visit = (n, stack) => {
    state.set(n, 1); stack.push(n);
    for (const m of adj.get(n) ?? []) {
      if (state.get(m) === 1) cycles.push([...stack, m]);
      else if (!state.get(m)) visit(m, stack);
    }
    stack.pop(); state.set(n, 2);
  };
  for (const id of ids) if (!state.get(id)) visit(id, []);
  return { nodes, edges, brokenLinks, duplicates, orphanOptions, cycles,
    counts: { quests: rows.length, nodes: nodes.length,
      edges: edges.length, brokenLinks: brokenLinks.length,
      moralQuests: rows.filter((q) => q.moral_branch).length,
      branchOptions: nodes.filter((n) => n.kind === "branch-option").length,
      clues: nodes.filter((n) => n.kind === "clue").length },
    valid: brokenLinks.length === 0 && duplicates.length === 0
      && cycles.length === 0,
    cp03: "missing-labelled: CP-03 Grok slices NOT FOUND (B3); no dialogue generated",
    honestEmpty: rows.length === 0 };
}
