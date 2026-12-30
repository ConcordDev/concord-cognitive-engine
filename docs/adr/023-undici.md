# ADR 023: `undici` as a frontend devDependency

| Field      | Value                                          |
|------------|------------------------------------------------|
| Status     | Accepted                                       |
| Date       | 2026-12-29                                     |
| Scope      | frontend devDependency (tests only)            |

## Context

Frontend tests run real server domain actions in-process. Those actions import
`server/lib/airgap.js`, which dynamically imports `undici` for resolve-pinned
fetching. Vite resolves dynamic imports statically at transform time, so the
suite fails to load ("Failed to resolve import undici") when the frontend
install cannot reach the server's dependency, even though the tests never dial.

## Decision

Declare **`undici`** ^8.12.3 (MIT; already present in the frontend lockfile as
a transitive dev dependency) in the frontend's `devDependencies`, plus an
exact-match `undici` alias in `concord-frontend/vitest.config.ts` pointing at
the package entry. The alias is required: the importing server module lives
outside the frontend package, so bare resolution from the importer cannot
reach this devDependency. No frontend runtime code imports it.

## Why not the alternatives

- **Mocking `airgap.js` in each affected test:** hides the real module graph
  the in-process server actions run against, and every future test importing
  a domain that touches air-gap would need the same mock.
- **Removing the dynamic import server-side:** the pinned-dispatcher fetch is
  a security control; test resolution is not a reason to weaken it.
