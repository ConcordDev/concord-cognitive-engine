// GB-1748 (the hold on PR #2825): the creator index exists, under the
// desk's name, in the migration idiom — driven against a stub db (no
// sqlite driver in the builder tree; the RS-12 pattern). On base code
// the migration does not exist and this suite fails at import.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { up } from "../migrations/530_dtus_creator_index.js";

describe("migration 530 — idx_dtus_creator", () => {
  it("creates the index idempotently, creator_id leading, on dtus", () => {
    const sql = [];
    up({ exec: (s) => sql.push(s) });
    assert.equal(sql.length, 1);
    assert.match(sql[0], /CREATE INDEX IF NOT EXISTS idx_dtus_creator ON dtus\(creator_id, type\)/);
  });
});
