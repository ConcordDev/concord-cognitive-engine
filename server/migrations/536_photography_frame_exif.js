// photography-007: roll frames keep the EXIF the client read from
// the real file (camera, lens, ISO, aperture, shutter, focal
// length, capture date) so photo details survive a restart.
export function up(db) {
  const cols = db.prepare("PRAGMA table_info(photography_roll_frames)").all();
  if (cols.length && !cols.some((c) => c.name === "exif_json")) {
    db.exec("ALTER TABLE photography_roll_frames ADD COLUMN exif_json TEXT");
  }
}
