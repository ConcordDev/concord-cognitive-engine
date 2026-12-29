// server/domains/local-business.js
// Owner-scoped local-business site configs. In-memory substrate (same
// pattern as byo-keys parity state); durable storage needs a migration
// slot from the branch coordinator — named, not faked.
import { normalizeSite, siteSections } from "../lib/local-business-site.js";
import { actorId, guardAnonWrites } from "../lib/lens-authz.js";

function store() {
  globalThis._concordSTATE ||= {};
  globalThis._concordSTATE.localBusiness ||= new Map(); // slug -> {ownerId, site}
  return globalThis._concordSTATE.localBusiness;
}

export default function registerLocalBusiness(register) {
  register = guardAnonWrites(register);
  register("local_business", "save", (ctx, _artifact, params = {}) => {
    const ownerId = actorId(ctx);
    if (!ownerId) return { ok: false, reason: "auth_required" };
    const norm = normalizeSite(params.site || params);
    if (!norm.ok) return { ok: false, reason: "invalid_site", errors: norm.errors };
    const existing = store().get(norm.site.slug);
    if (existing && existing.ownerId !== ownerId) {
      return { ok: false, reason: "slug_taken" };
    }
    store().set(norm.site.slug, { ownerId, site: norm.site });
    return { ok: true, site: norm.site, sections: siteSections(norm.site) };
  }, { note: "Save the caller's local-business site config (owner-scoped by slug)." });

  register("local_business", "get", (ctx, _artifact, params = {}) => {
    const row = store().get(String(params.slug || ""));
    if (!row) return { ok: false, reason: "not_found" };
    return { ok: true, site: row.site, sections: siteSections(row.site),
      mine: actorId(ctx) === row.ownerId };
  }, { note: "Read a published local-business site by slug." });

  register("local_business", "mine", (ctx) => {
    const ownerId = actorId(ctx);
    if (!ownerId) return { ok: false, reason: "auth_required" };
    const sites = [...store().values()]
      .filter((r) => r.ownerId === ownerId).map((r) => r.site);
    return { ok: true, sites };
  }, { note: "List the caller's own local-business sites." });

  register("local_business", "remove", (ctx, _artifact, params = {}) => {
    const ownerId = actorId(ctx);
    const slug = String(params.slug || "");
    const row = store().get(slug);
    if (!row) return { ok: false, reason: "not_found" };
    if (row.ownerId !== ownerId) return { ok: false, reason: "forbidden" };
    store().delete(slug);
    return { ok: true, removed: slug };
  }, { note: "Remove the caller's own local-business site." });
}
