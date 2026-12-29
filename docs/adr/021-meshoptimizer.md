# ADR 021: `meshoptimizer` as a direct frontend dependency

| Field      | Value                                          |
|------------|------------------------------------------------|
| Status     | Accepted                                       |
| Date       | 2026-12-29                                     |
| Authors    | Model editor                                   |
| Scope      | frontend runtime dependency                    |

## Context

The model editor can simplify a mesh: reduce its triangle count while keeping its shape. Doing that well
needs a real decimation algorithm that respects borders and error bounds; a naive vertex-clustering pass
visibly tears seams and collapses thin parts.

## Decision

Declare **`meshoptimizer`** ~1.1.1 (MIT) in the frontend's `dependencies`.
`lib/model-editor/simplify.ts` is the only file that loads it, through a dynamic `import()` when someone
actually runs simplify, so its WebAssembly module downloads on demand and no other page pays for it.

## Why not the alternatives

- **Hand-written decimation:** the error metric and border handling are the hard part; getting them wrong
  corrupts saved models quietly.
- **Simplifying on the server:** it would upload the whole mesh for an operation the browser can do
  locally, and fail with no signal.

## Consequences

It is loaded on demand, so pages that don't simplify pay nothing for it. It has no dependencies of its
own. The `~` pin keeps the WebAssembly build on the 1.1.x line the editor was tested against.
