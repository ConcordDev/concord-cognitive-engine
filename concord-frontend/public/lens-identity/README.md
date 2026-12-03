# Lens identity art

One image per lens, stored once here and referenced by path from the lens's
registry entry (`identity.art` in `lib/lens-registry.ts`). Every surface that
shows a lens (hub, search results, recommended, rows, chips) reads the same
metadata through `getLensWorld()` / `<LensIdentityCard />`, so changing it in
one place changes it everywhere.

## Add real art for a lens
1. Make a ~1024x576 image with no text or logos. Resize to ~640px wide and
   export as webp (about 40-70 KB): `cwebp -q 72 art.jpg -o <lensId>.webp`.
2. Drop it here as `public/lens-identity/<lensId>.webp` (lensId = the lens `id`
   in the registry, which is also its route folder).
3. On the lens's registry entry add:
   `identity: { art: '/lens-identity/<lensId>.webp', alt: 'what the picture shows', mood: 'one-line mood' }`
   Optional: `palette: { primary, secondary, glow }` and `atmosphere` to pick
   a different family than the one derived from its category.

## No art yet?
Nothing to do. The lens gets a generated atmosphere (see `lib/lens-world.ts`:
a family chosen from its category/id, with its own gradient, light direction,
pattern and glow). The same fallback shows if an image fails to load.
To move a lens to another family, add it to `ATMOSPHERE_OVERRIDES` or set
`identity.atmosphere` on its registry entry.
