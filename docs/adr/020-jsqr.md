# ADR 020: `jsqr` as a direct frontend dependency

| Field      | Value                                          |
|------------|------------------------------------------------|
| Status     | Accepted                                       |
| Date       | 2026-12-25                                     |
| Authors    | Events redesign                                |
| Scope      | frontend runtime dependency                    |

## Context

The door in Events reads the code on a guest's ticket with a phone's camera. Chrome on Android can read QR
codes by itself (`BarcodeDetector`). Safari on iPhones and Firefox can't.

## Decision

Declare **`jsqr`** 1.4.0 (Apache-2.0) in the frontend's `dependencies`. `components/events/box/scan.ts` is the
only file that loads it, and only after someone presses "Scan tickets" on a browser that has no reader.

## Why not the alternatives

- **A web service:** it would send pictures from someone's door to another company, and fail with no signal.
- **ZXing builds:** they read many kinds of code. Tickets only use one.
- **Typing the code:** it still works, and is the fallback when there is no camera.

## Consequences

It is loaded on demand, so pages that don't scan pay nothing for it. It has no dependencies of its own. Its
last release was in 2021, but the QR format it reads does not change.
