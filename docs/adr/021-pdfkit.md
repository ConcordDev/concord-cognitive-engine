# ADR 021: `pdfkit` as a frontend devDependency

| Field      | Value                                          |
|------------|------------------------------------------------|
| Status     | Accepted                                       |
| Date       | 2026-12-29                                     |
| Authors    | Main-branch test repair                        |
| Scope      | frontend devDependency (tests only)            |

## Context

The engineering workshop test (`concord-frontend/tests/engineering-deterministic.test.tsx`) runs the real
server domain actions in-process. Those actions import the calc-sheet PDF renderer, which imports
`pdfkit`. The server declares `pdfkit`, but the frontend test install does not, so the suite crashes at
import time before any test runs.

## Decision

Declare **`pdfkit`** ^0.21.0 (MIT, same range the server already uses) in the frontend's
`devDependencies`, plus an exact-match `pdfkit` alias in `concord-frontend/vitest.config.ts` pointing at
the package's Node build. The alias is required, not redundant: the importing server modules live
outside the frontend package, so bare resolution from the importer cannot reach this devDependency.
No frontend runtime code imports it; it exists so the test runner can resolve the server module graph
it exercises.

## Why not the alternatives

- **Mocking `pdfkit` in the test:** the suite asserts a real signed PDF download; a stub would stop
  proving the renderer works end to end.
- **Skipping the PDF assertion:** same loss of coverage, and the import crash would remain for the
  rest of the suite.
- **Lazy-loading `pdfkit` in the renderer:** the download path still needs the library when the test
  clicks it, so the crash would only move.

## Consequences

Frontend test installs grow by the pdfkit tree (fontkit and friends). Production frontend bundles are
unaffected because it is a devDependency with no runtime import.
