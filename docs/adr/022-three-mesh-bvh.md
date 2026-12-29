# ADR 022: `three-mesh-bvh` as a direct frontend dependency

| Field      | Value                                          |
|------------|------------------------------------------------|
| Status     | Accepted                                       |
| Date       | 2026-12-29                                     |
| Authors    | Model editor                                   |
| Scope      | frontend runtime dependency                    |

## Context

Sculpting in the model editor raycasts the pointer against the mesh on every move. Three.js tests a ray
against every triangle, which is far too slow on the dense meshes the editor accepts; the brush would lag
behind the pointer.

## Decision

Declare **`three-mesh-bvh`** ^0.8.3 (MIT) in the frontend's `dependencies`. The editor builds a
bounding-volume hierarchy per edited mesh (`new MeshBVH(geometry)`) and assigns `acceleratedRaycast` to
that mesh only, refitting the hierarchy as sculpting changes vertices. Nothing patches Three.js
prototypes, so meshes outside the editor keep their stock behaviour.

## Why not the alternatives

- **Stock Three.js raycasting:** linear in triangle count; unusable for a sculpt brush on dense meshes.
- **Patching the prototypes globally:** faster everywhere, but it would change raycast behaviour for
  every scene in the app, not just the editor.
- **A hand-written spatial index:** the refit-on-edit behaviour is the hard part to get right.

## Consequences

Only the model editor imports it, and each edited mesh carries its hierarchy in memory while editing. It
declares `three` >= 0.159.0 as a peer dependency, which the frontend already satisfies.
