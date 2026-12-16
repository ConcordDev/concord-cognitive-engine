# Lens identity art

One image per lens, stored once here and referenced by path from the lens's
registry entry (`identity.art` in `lib/lens-registry.ts`). Every surface that
shows a lens (hub, search results, recommended, rows, chips) reads the same
metadata through `getLensWorld()` / `<LensIdentityCard />`, so changing it in
one place changes it everywhere.

## Add real art for lenses
1. Put ~1024x576 images (no text or logos) in `~/.zuko/hub-art/lenses/<lensId>.jpg`
   with a `manifest.json` there: `[{ "lensId", "name", "file", "atmosphere", "alt" }]`.
   lensId = the lens `id` in `lib/lens-registry.ts` (also its route folder).
2. From `concord-frontend/` run `node scripts/import-lens-art.mjs [dir]`. It writes
   `public/lens-identity/<lensId>.webp` (640px, ~20-50 KB) and records
   `{ art, alt, atmosphere }` in `lib/lens-identity-art.generated.ts`. Safe to re-run.
3. Commit both. Every surface picks the art up by lens id.

For a one-off, you can instead set `identity: { art: '/lens-identity/<id>.webp', alt }`
on the registry entry; it wins over the imported map. `identity.mood` is the
one-line "what you can do"; `identity.palette` / `identity.atmosphere` override
the derived look.

## No art yet?
Nothing to do. The lens gets a generated atmosphere (see `lib/lens-world.ts`:
a family chosen from its category/id, with its own gradient, light direction,
pattern and glow). The same fallback shows if an image fails to load.
To move a lens to another family, add it to `ATMOSPHERE_OVERRIDES` or set
`identity.atmosphere` on its registry entry.
