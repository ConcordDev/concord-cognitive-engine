# Handoff: Events, the Box Office

**Status:** built end to end from the first draft. Money is off: no tickets are sold.

- What it is, its records and what became of every old action: `docs/lens-dossiers/events.md`
- Screens: `concord-frontend/components/events/` (`TheBoxOffice.tsx` and `box/`), and the public pages in
  `concord-frontend/app/e/`
- Records: `server/lib/events/box.js`, the kinds of event `kinds.js`, the sample `sample.js`
- Links: `?event=` an event, `?room=` a room, `?open=` a guest or supplier. `/e/<name>` is the page guests
  see, `/e/<name>#r=` a ticket, `/e/door#` a helper's door

**For an agent.** `events.box-board` reads an event with its checks and the next thing to do. Ask the person
before `box-publish`, `box-message-send`, `box-door-link` or putting something on a calendar.

**Not built, on purpose or for now:** selling tickets, picking a seat as a guest, texts to guests, repeating
events other than by copying one.
