// GB-1729's index leg (the GB-1748 hold on PR #2825): the NPC-sprawl
// fix's reads are creator-shaped — buildStructure's per-NPC cap counts
// a creator's concordia_creation rows before every emission, and the
// desk's sprawl audit reads by creator — over a dtus table past a
// million rows with no creator index, each is a full scan. Leading
// column creator_id serves creator lookups outright; the type column
// rides for the cap's exact filter.
export function up(db) {
  db.exec("CREATE INDEX IF NOT EXISTS idx_dtus_creator ON dtus(creator_id, type)");
}
