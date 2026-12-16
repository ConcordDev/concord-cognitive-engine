# Concord Code dogfood benchmark (CC-MET-02)

**Status: NOT RUN.** This page is the method and the empty results table. The run is a HUMAN-Dutch step. No number below has been measured. Nothing should quote this page as a result until the table is filled in from real run receipts.

## Question
Does Concord Code turn Concord's own OPEN tickets into **VERIFIED** fixes, and at what cost, compared with the fleet baseline?

**Fleet baseline (plan §1):** about **72 FIXED_PENDING_VERIFY per 5 hours, 0 VERIFIED.** The fleet produces candidate fixes, but nothing confirms them.

## Method
1. **Pick the tickets.** Take 50 OPEN tickets from `audit/fix-list/` with a fixed random seed, stratified by severity. Write down the seed and the ticket ids before the run starts. Exclude held tickets and Unity, Concordia and ConKay tickets, which are out of scope for this product.
2. **Run them through the product** with these settings:
   - the flags the run needs: `CONCORD_CODE_PIPELINE`, `_PLANNER`, `_LANES`, `_REVERIFY`, `_RUNNER`, and `_METRICS`;
   - the member's own model access (BYO or high-power), recorded per tier;
   - tests run on the operator's device ("ran on your device", `DEVICE_EXECUTED`), never on a Concord server.
3. **Collect** the ledger events (`cc_ticket_events`) and the signed change receipts (CC-RV-04).
4. **Compute** the numbers with `computeMetrics(events, { prices })` from `server/lib/concord-code/metrics.js`, using the price table the member actually paid. Write that table into the report.
5. **Reopen window.** Re-run each VERIFIED fix's pin tests 7 days later. A fix whose pin fails then counts as reopened.

## What counts
- **VERIFIED.** The ticket's pin tests ran on the device and passed, with a receipt. A model saying "fixed" does not count. Neither does a typecheck alone (TYPECHECKED / NOT EXECUTED).
- **Cost per VERIFIED fix.** Model tokens × the tier prices paid, divided by VERIFIED count. Device minutes are listed separately at **$0 to Concord**, because they ran on the member's machine. If any tier's price is unknown, `metrics.js` returns `null` rather than a guess.
- **Throughput.** VERIFIED and FPV per 5 hours of wall-clock span, from first event to last.
- **FPV→VERIFIED lag.** Median and p90.

## Results (empty until the run)
| Measure | Concord Code | Fleet baseline |
|---|---|---|
| Tickets attempted | — | — |
| VERIFIED | — | 0 |
| FPV | — | ~72 per 5 h |
| Reopen rate (7-day) | — | — |
| Cost per VERIFIED fix (USD, prices listed) | — | n/a |
| Throughput per 5 h (VERIFIED / FPV) | — / — | 0 / ~72 |
| FPV→VERIFIED lag (median / p90) | — | n/a |
| Device minutes ($0 to Concord) | — | n/a |

Attach these to the report: ticket ids and seed, flag set, model and tier per call, the price table, the receipt bundle, and the `computeMetrics` output JSON.

## Known limits of this benchmark
- A green pin test is not proof the fix is right. It only shows the pin passes on that device. Reopen rate is the check on that.
- 50 tickets from one codebase measures Concord on Concord. It says nothing about other repos.
- The runner covers JS/TS and Python only. Tickets that need a native toolchain are "not on device" and count as not attempted, not as failures.
