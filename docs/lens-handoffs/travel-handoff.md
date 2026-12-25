# Handoff: Travel, the Steamer Trunk

**Status:** built end to end from the first draft. Money is off: nothing is sold, booked, priced or paid.

- What it is, its records and what became of every old action: `docs/lens-dossiers/travel.md`
- Screens: `concord-frontend/components/travel/` (`TheTrunk.tsx` and `trunk/`)
- Records: `server/lib/travel/trunk.js`, the email reader `read-confirmation.js`, the sample `sample.js`
- Links: `?trip=` a trip, `?room=` a room, `?open=` a booking, plan or paper, `?at=` the page for people at
  home, `?join=` an invitation

**For an agent.** `travel.trunk-board` reads a trip with its checks. `trunk-read` turns an email into booking
rows without saving; `trunk-booking-save` saves one. Ask the person before `trunk-share`, `trunk-invite` or
putting something on a calendar.

**Not built, on purpose or for now:** live flight status, driving routes between stops, public place reviews,
flight and hotel search, park listings.
