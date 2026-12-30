# Design Standards

The design language for Concord lenses. Standardize the language, not
the experiences: every lens is designed around its own work, with its
own identity, and shares the foundations below. A lens must stand alone
for someone who has never heard of Concord.

## Principles

1. **Purpose before pattern.** Start from the job the lens does end to
   end. Shared components are used only where they belong; no lens
   inherits another lens's layout as a template.
2. **Real data or an honest empty state.** Numbers, names, dates and
   states come from a record, a calculation, or an action the user
   took. Illustrative material is labelled illustrative. Missing data
   is shown as missing — never filled with an invented value, a
   default that looks like a result, or a completed state nobody
   earned.
3. **Nothing moves before the server confirms.** Success motion,
   counts and checkmarks appear only after the write is accepted.
   Refusals are shown inline, in plain words, next to the control
   that caused them.
4. **One primary action per room.** Each room has one obvious next
   step. Rooms live in exactly one place in the navigation.
5. **Consistency without uniformity.** Type, spacing, states and
   honesty rules are shared; identity, layout and signature moments
   belong to the lens.

## Typography

- Display / room titles: the lens's identity face, used sparingly,
  26–32 px, line-height 1.2. One display face per lens.
- Body and controls: a legible sans (Atkinson Hyperlegible where the
  lens adopts it), 16 px / 24 px. Body text never below 14 px;
  phone body text never below 16 px for primary content.
- Counts, deadlines, codes and receipts: a mono face, 13–14 px,
  tabular figures so numbers do not jitter as they change.
- Sentence case for headings and buttons. No all-caps body copy;
  short eyebrow labels may be uppercase with letter-spacing.
- New font faces are registered in the frontend test setup list in
  the same change that introduces them.

## Spacing and grid

- 4 px spacing scale: 4, 8, 12, 16, 24, 32, 48, 64.
- Lens content fills the product area except slim top/side bars.
  No redundant masthead inside the lens.
- Desktop (1440 px): content max-width per lens (typically
  1120–1280 px), 12-column mental grid, 24 px gutters. Detail
  panels sit beside lists and stay sticky where the list scrolls.
- Phone (390 px): single column, 16 px page padding, rooms in a
  bottom bar or a single stacked nav, header actions in an overflow
  menu. No horizontal scroll at 390 px, ever. Floating controls
  never cover the room bar or the primary action.
- Tap targets at least 44 px on touch layouts; primary action rows
  at least 48 px.

## Colour and contrast

- Each lens owns a small identity palette (see
  `design-tokens/`): paper/surface, ink, secondary text, border,
  and one action colour. The action colour is reserved for the
  primary action and true alerts.
- Text contrast meets WCAG AA: 4.5:1 for body text, 3:1 for large
  text and essential UI boundaries, in both light and dark modes.
- Colour is never the only signal: state also carries a label,
  icon, or position (for example "Present", "Voted", "Absent" as
  words beside any fill).
- Components use tokens, not scattered literals. Identity colours
  live in the token files; a lens may add its palette there.

## States

Every surface designs and implements all of these:

- **Empty:** says why it is empty and what to do next, with the
  action present. No fake members, sample rows, or placeholder
  counts. Starter content, where offered, is labelled as a starter.
- **Loading:** skeletons sized to the content they replace; no
  layout jump when data lands; no spinner-only screens for lists.
- **Error / refusal:** inline, plain words, what happened and what
  to change. Raw error codes never reach the user.
- **Partial / unavailable:** when a source is down, show what did
  load and name what is unavailable. Never substitute a stale or
  invented value.
- **Success:** confirmed by the server first, then shown; the thing
  the user just made stays on screen.
- **Dirty / unsaved:** forms guard navigation while dirty; seeded
  edit forms change only the fields the user changed.
- **Guest / not a member:** say what joining enables and offer the
  join action instead of a form that will refuse.
- **Offline / reconnecting:** one truthful status, reflecting real
  save state.

## Accessibility

- Full keyboard path: every action reachable and operable by
  keyboard, visible focus ring (2 px, offset, token colour),
  Escape closes dialogs and menus, shortcuts never eat keystrokes
  meant for text fields.
- Landmarks and labels: one `h1` per lens view, rooms as labelled
  navigation, form fields with persistent labels (not placeholder
  only), errors associated with their fields.
- Live regions announce saved/refused outcomes; counts that tick
  do not spam announcements.
- Motion respects `prefers-reduced-motion`: signature animation
  becomes an instant state change. Nothing essential is conveyed
  by motion alone.
- Charts and gauges carry a text equivalent: the same values in a
  table or list, with units and datum stated.
- Images and icons that carry meaning have text alternatives;
  decorative marks are hidden from assistive tech.

## Public copy rules

- Plain words first. Explain a term the first time it appears;
  no unexplained jargon, raw paths, or internal identifiers in
  user-facing copy.
- Say what the product will not do, with the reason, where a user
  would expect it to.
- Dates, times and units follow the viewer's locale and timezone,
  labelled where ambiguity matters. Currency follows the user's
  locale; never hard-code a symbol from a concept image.
- Privacy copy states the actual behaviour in one sentence, for
  example: "Ballot recorded — your choice is never shown."
- Concept-board names, dates and amounts are illustrative and are
  never reproduced as if real. Copy is written from real state:
  headline, button and status must agree with each other.
- No claim the product cannot back: no "live", "saved", "synced"
  or "verified" unless that is the measured state.

## Concept boards and specs

- Each lens keeps a concept board (SVG or Excalidraw, text only in
  Git) and a component spec in this folder. Boards show desktop
  and 390 px layouts, the room list, palette, type, and the states
  above, with illustrative material labelled.
- Screenshots and walk evidence live outside the repository; the
  board and spec are the durable design record.
- Design tokens are the source of truth in Git (`design-tokens/`):
  JSON for tools, CSS custom properties for the frontend. External
  design tools mirror the tokens; they never gate a build.
