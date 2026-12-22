# Operations — capability map (Make, Stock, Buy, Ship)

Manufacturing, Supply Chain and Logistics now open one app, "The Departure Board"
(`concord-frontend/components/operations/OperationsApp.tsx`). The three routes stay;
each opens the app on its own place. The older maps (`manufacturing-`, `supplychain-`,
`logistics-capability-map.md`) still describe the individual panels.

## What changed (dossier build steps 1–12)
| Step | Result |
|---|---|
| 1 | Map and tracker fall back to a plain message when WebGL is missing |
| 2 | Andon, NCR, allocation and work-order release save explicitly |
| 3 | Simulated banners and parity claims removed; handler-less actions removed |
| 4 | One stock store (`server/lib/ops-stock.js`); add, count, move |
| 5 | Bills of materials with versions (`ops-bom.js`) |
| 6 | Work orders reserve, release and produce against stock (`ops-production.js`) |
| 7 | PO receiving into stock and lots; reorder suggestions; approver and stage dates |
| 8 | One shipments store (`ops-shipments.js`); inbound from a PO, outbound takes stock off |
| 9 | Tracking updates the saved shipment; "by hand" vs "from carrier" flag; GPS from a shipment |
| 10 | MRP net requirements and suggested POs (`ops-mrp.js`) |
| 11 | Departure Board app, flap status, detail drawer; labels, downtime logging, form clear |
| 12 | Packing slip and PO PDFs (`ops-documents.js`); route planner says its 10-stop limit and shows refusals |

## Deliberately not built
- Live carrier rates need `SHIPENGINE_API_KEY` or `EASYPOST_API_KEY`; without one the rate panel shows a straight-line estimate labelled "not a carrier quote".
- Carrier labels and customs documents: the PDFs say they are printouts, not labels.
- Routes beyond 10 addressed stops (free geocoder allows one lookup a second).
- Phone bottom tab bar from the dossier: the site's own bottom bar owns that edge, so the app uses one top strip.
- Money features (payments, invoicing) are off.
