# Travel: The Steamer Trunk

## 1. Identity

Approved look 2026-12-22: a steamer trunk in khaki canvas, cognac leather and brass, with cream booking
labels on the lid. Deco jade is the only action colour. Fonts: Abril Fatface and Alegreya Sans. The canvas,
straps, buckles, lock and frame are ray-traced (`concord-frontend/public/travel/`). Colours and sizes live in
`components/travel/trunk/trunk.module.css`.

**Signature moment.** A label is glued to the lid only once the server has saved a booking with its
confirmation code. Without the code it is a dashed outline that says "Needs its code". A refused save puts
nothing on the lid.

Rooms, once each: **Trunk, Days, Bookings, Papers, Pack, Money, Before you go.**

## 2. What it does

The record of a trip booked elsewhere, and the plan around it.

- **Paste the email.** Flights, hotels, trains, cars, activities and boats are read from pasted words, a PDF,
  a calendar file, a saved email or Gmail (`server/lib/travel/read-confirmation.js`). What was read is shown
  first, with anything it could not find named. A CSV or a trip downloaded from here comes in as rows.
- **It checks the trip adds up.** Nights without a bed, bookings without a code, clashes, connections that
  are too tight, and papers that run out. The Next bar names one thing to do.
- **Times are local to each place**, worked out from the airport or pin (`tz-lookup`, ADR 019).
- **Planned together.** An invitation lets someone else plan. They see codes and costs, never papers.
- **For people at home.** A page with days and flights. No codes, costs or papers. It can be switched off.
- **Money.** A plan, what was spent, and who owes whom, kept by currency. It is a record; nothing is paid.

Concord never sells, books or prices travel. There are no fares, buy buttons or card fields, and card details
in an import are never read. No supplier or companion is contacted.

## 3. Records

`trunk-*` actions in `server/lib/travel/trunk.js`, on the travel domain's own stores, so trips made in the old
screens open here. A small document per person holds companions, notes, spending and calendar receipts.

- Paper and membership numbers are masked everywhere. `trunk-number` returns one, to its owner, when asked.
- Every trip action goes through one access check: owner, editor or viewer.
- Weather is Open-Meteo, asked for once a trip is within 16 days. Currency is the European Central Bank rate,
  with its date. Country facts are the `countries` dataset (ODbL, credited on the page and in
  `docs/LICENSING.md`). Places are OpenStreetMap, and the person picks which one is meant.
- Visa, health and safety rules are never stated. The page links to the governments that set them.

## 4. The old actions: used, merged or retired

| | Actions |
|---|---|
| **Used** | paper attachments, `currency-convert`, Gmail lookup, shared trips and memberships (now with buttons in the trunk) |
| **Merged** | `trip-*`, `itinerary-*`, `booking-*`, `inbox-sync`, `checklist-*`, `budget-*`, `loyalty-*`, `travel-doc-*`, `country-info`, `weather-forecast`, `travel-dashboard`: the trunk does each job. The old names still answer, for agents that use them |
| **Retired** | `tripBudget` (one price for anywhere), `packingList`, `jetlagCalc`, `visaCheck` (gave wrong answers), `price-watch-*` (advice from numbers typed in) |
| **Held** | `place-*` public reviews need moderation; `flight-search` and `flight-status` belong to Sky and Aviation; `hotel-search`; parks need a key; `feed` has lost its source |

## 5. Connections

- A trip or a booking goes on the **Calendar** in one action, from its button, the thread or an agent
  (`trip-calendar`, `travel-calendar` in `server/lib/handoff/steps.js`). It can be undone, and a second press
  adds nothing.
- The trip can also leave as a calendar file, a page that opens with no signal, or JSON.

## 6. Without an account

The Lisbon and Sintra sample runs the real actions on a made-up trip and saves nothing
(`server/lib/travel/sample.js`, `server/lib/app-sample.js`).

**Worth recording:** open the sample, press "Paste a confirmation", "Try it with a sample email", "Put it on
the trunk". The label lands, and the missing night leaves the "Doesn't add up yet" list. Under 20 seconds.

## 7. Limits

- Emails in unusual layouts may need a field filled in by hand. Nothing is guessed silently.
- No live flight status, gates or delays. The free sources can't be relied on for that.
- The forecast reaches 16 days. Driving distance between stops is not worked out.
- Gmail lookup needs the operator's Google client, and says so when it is missing.

## 8. Tests

`server/tests/travel-trunk.test.js`, `travel-read-confirmation.test.js`, `depth/travel-behavior.test.js`,
`concord-frontend/tests/travel-trunk.test.tsx` and `tests/components/MapView.test.tsx`.
