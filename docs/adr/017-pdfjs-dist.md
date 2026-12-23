# ADR 017: `pdfjs-dist` as a direct frontend dependency

| Field      | Value                                          |
|------------|------------------------------------------------|
| Status     | Accepted                                       |
| Date       | 2026-12-22                                     |
| Authors    | Research rebuild (PR #3343)                    |
| Scope      | concord-frontend runtime dependency            |

## Context

Research needs to open a paper, let someone highlight a sentence and keep the
page it came from. The old reader put the PDF's outside address in a frame, which
our content security policy blocks, so people saw an empty box.

## Decision

Declare **`pdfjs-dist`** (Mozilla PDF.js, Apache-2.0) in `dependencies`, pinned to
`4.10.38`. `components/research/desk/pdf.ts` is the only file that loads it. PDFs
come from our own server route, and `isEvalSupported` is off, so the content
security policy stays as strict as it was.

## Why not the alternatives

- **The browser's own PDF viewer in a frame:** the page can't see what was
  selected in it, so no highlight can be tied to a page. Phones often download the
  file instead of showing it.
- **Drawing pages on the server:** every page turn would cost a round trip and
  server time, and text selection would still need a separate text layer.
- **A React wrapper such as `react-pdf`:** it adds a second package on top of this
  one and we use only a few calls.

## Consequences

The library and its worker (about 1.7 MB before compression) load only when
someone opens or adds a PDF. Its small viewer stylesheet loads with Research.
Moving to a new major version means rechecking the highlight positions.
