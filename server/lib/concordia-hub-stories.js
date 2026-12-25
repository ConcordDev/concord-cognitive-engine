
// AD-A16 Hub stories. Registry derives ONLY from authored quest
// rows (content/quests/*.json): a story is a chain connected by
// prerequisites / follow_up_quest_ids / next_quest_id. Authored
// quests carry NO world_id (counted in pin), so hub membership is
// never asserted from nothing: a story is hub-attributed only when
// an authored tag names the hub, otherwise it is listed as
// unattributed-in-authored-data. No story prose is generated.
// AD-A14 (editor story authoring) is proof-blocked-editor.
// Behind cf.quest.hubStories (default OFF).
export function buildStoryRegistry(quests = []) {
  const rows = (Array.isArray(quests) ? quests : [])
    .filter((q) => q?.id);
  const ids = new Set(rows.map((q) => q.id));
  const parent = new Map(rows.map((q) => [q.id, q.id]));
  const find = (x) => { while (parent.get(x) !== x) {
    parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const brokenLinks = [];
  let linkCount = 0;
  for (const q of rows) {
    const refs = [...(q.prerequisites ?? []),
      ...(q.follow_up_quest_ids ?? []),
      ...(q.next_quest_id ? [q.next_quest_id] : [])];
    for (const ref of refs) {
      linkCount += 1;
      if (!ids.has(ref)) { brokenLinks.push({ from: q.id, to: ref }); continue; }
      parent.set(find(q.id), find(ref));
    }
  }
  const groups = new Map();
  for (const q of rows) {
    const root = find(q.id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(q);
  }
  const stories = [...groups.values()].map((members) => {
    const questIds = members.map((q) => q.id).sort();
    const hubTagged = members.some((q) =>
      (q.tags ?? []).some((t) => /hub/i.test(String(t))));
    const withWorld = members.filter((q) => q.world_id || q.world);
    return { storyId: questIds[0], questIds, questCount: members.length,
      titles: members.map((q) => q.title ?? null),
      hubAttribution: hubTagged ? "authored-tag"
        : withWorld.length ? "authored-world-field"
        : "unattributed-in-authored-data",
      moralBranches: members.filter((q) => q.moral_branch).length };
  }).sort((a, b) => b.questCount - a.questCount
    || (a.storyId < b.storyId ? -1 : 1));
  return { stories, brokenLinks,
    counts: { quests: rows.length, stories: stories.length,
      links: linkCount, brokenLinks: brokenLinks.length,
      hubAttributed: stories.filter(
        (s) => s.hubAttribution !== "unattributed-in-authored-data").length,
      questsWithWorldField: rows.filter((q) => q.world_id || q.world).length },
    honestEmpty: rows.length === 0,
    editorAuthoring: "proof-blocked-editor (AD-A14)",
    note: "no authored world_id on quests; hub membership never invented" };
}
