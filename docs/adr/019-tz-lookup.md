# ADR 019: `tz-lookup` as a direct server dependency

| Field      | Value                                          |
|------------|------------------------------------------------|
| Status     | Accepted                                       |
| Date       | 2026-12-25                                     |
| Authors    | Travel redesign                                |
| Scope      | server runtime dependency                      |

## Context

An airline prints the local time at each end. A flight that leaves Newark at 21:55 and lands in Lisbon at 09:50
is under seven hours, not twelve. To say how long it is, to spot a connection that is too tight and to write a
correct calendar file, Travel needs the time zone of a place from its position.

## Decision

Declare **`tz-lookup`** (CC0) in the server's `dependencies`. `server/lib/travel/geo.js` is the only file that
loads it, for one call: latitude and longitude in, a zone name such as `Europe/Lisbon` out. Node's own `Intl`
does the rest.

## Why not the alternatives

- **A web service:** it would send where someone is going to another company, and fail when it is offline.
- **A table for airports only:** hotels, stations and activities are pins on a map, not airports.
- **`geo-tz`:** more exact near borders, but tens of megabytes. This one is under 200 KB with no dependencies
  of its own.

## Consequences

The answer can be wrong within a few kilometres of a zone border. The times themselves are always the ones on
the booking; only the length and the checks depend on the zone.
