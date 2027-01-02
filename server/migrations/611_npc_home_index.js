// Who lives in a house. Giving one person a home counted every person in the world for every house in it.
export function up(db) {
  const has = db.prepare("SELECT 1 FROM pragma_table_info('world_npcs') WHERE name = 'home_building_id'").get();
  if (has) db.exec("CREATE INDEX IF NOT EXISTS idx_world_npcs_home ON world_npcs(home_building_id) WHERE home_building_id IS NOT NULL");
}

export function down(db) {
  db.exec("DROP INDEX IF EXISTS idx_world_npcs_home");
}
