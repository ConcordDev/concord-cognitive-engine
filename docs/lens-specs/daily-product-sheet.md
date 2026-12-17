# Daily — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** keep your days: write a few lines or a few pages, add a photo, a voice note or a place, and every morning see what you wrote on this date in earlier years, with everything private to you and yours to take with you.

## 0. Intake

Lenses merged in: `daily` (home), `reflection`, `cognitive-replay` (per `docs/STANDALONE_APPS_SORT.md`). The merge map has no row for Daily, and nothing in it sends pieces here or takes pieces from here. Action counts below are the unique names I found in the domain files and `server.js`; the sort counts 38, 50 and 15 (it may include generic registrations).

| Domain | Actions | Keep / merge / move / drop |
|---|---|---|
| daily (journal substrate, `server/domains/daily.js`) | 26 | **Keep as the base store:** journals, entries, on-this-day, search, tags, templates, heatmap, export, lock. Habits (`habit-*`, 5) **move** to Productivity, which the sort gives habits |
| daily (Today panel, `feed` and `server.js`) | 4 compute + `feed` + 4 in `server.js` + `live_quote` | **Drop or move.** The Today panel is titled "Production Journal" (`DailyTodayPanel.tsx:667`): focus sessions, pomodoros and a `productivityScore` belong in Productivity. `summarize`, `analyze`, `detect_patterns`, `generate_insights` **drop** (see fix 1). Quotes and the ZenQuotes `feed` **drop** |
| reflection (journal, `server/domains/reflection.js`) | 42 + `live_quote` | **Merge into daily's store.** Its features are the richest: media on the upload path, place and weather (Open-Meteo), voice entries, calendar, timeline, map, year in review, prompt library, JSON/Markdown/text export. `insightExtraction`, `growthMetrics`, `habitTracking` work only on data the caller pastes in: **drop**. `device-checkin` and `sync-status` are a self-reported device list, not sync: **drop** |
| reflection (Self-Critique Log tab) | REST (`apiHelpers.reflection.status/recent/selfModel`) | **Move to Mind of Concord.** It is the engine's own quality loop; the page itself says "not your personal journal" |
| cognitive-replay (moments) | 5 (`moment-*`) | **Merge** as "Keep this line": pin a line from a Chat conversation into today's entry. Its SQLite table becomes a migration source |
| cognitive-replay (activity stats) | 10 (`stats`, `filter`, `wrapped`, `heatmap`, `event`, `compare`, `snapshot-*`) | **Move to Mind of Concord.** Turns, brains used, tokens and citations describe Concord's work, not the member's days |

**Count change: none.** reflection and cognitive-replay were already counted as merges in the sort, and the self-critique log and chat stats move parts, not lenses.

**Daily versus Mind (decision).** Daily is the **one journal**; Mind owns the **one mood store**. Day One's job (keep my life: photos, places, trips, kids, "on this day", a year to print) is not Mind's job (notice how I'm doing, practise, get help), and putting a family travel diary inside an app with a crisis button on every screen would make people avoid it. So: Mind's planned "Journal" place opens the same entry store, filtered to a journal book called "Mind" and using Mind's prompts, with no second editor or table. A mood chosen on a Daily entry is saved through Mind's `mood-log-tagged` with `source: "daily"` and the entry id, and Daily reads it back; Daily keeps no mood numbers of its own. Mind's `gratitude-add` writes a "Three good things" entry into the same store. **If the owner prefers fewer apps,** Daily folds into Mind as its Journal place: the shelf drops by one (74 to 73 in the sort's count, 76 to 75 with the map's proposals), and memory-keeping features (map, year in review, printing) become Mind's lowest room.

**Fix before ship:**
1. **Private entries pooled across members.** `daily detect_patterns` and `generate_insights` (`server.js:54568`, `54615`) read `_lensDomainArtifacts("daily")`, which returns every member's daily artifacts with no owner filter, then write tag and mood "insights" drawn from other people's journals into the caller's artifact. Remove both.
2. **Encryption claims are false.** Reflection's "End-to-end encryption" (`components/reflection/JournalStudio.tsx:456`) sends the passphrase to the server, which runs a repeating-key XOR (`reflection.js:1102`). Daily's "journal lock" is a 32-bit unsalted FNV hash (`daily.js` `dyHash`) that only hides the Studio in the browser; `entry-list` returns entries whether locked or not. All entries sit as plain text in the state snapshot (`lens-state-persistence.js` lists `dailyLens`, `reflectionLens`). Until real client-side encryption exists, say "Private to you. Stored on Concord's server, not encrypted" and call the lock "Hide on this device".
3. **Server-wide data on a personal page.** The Today panel's daily notes come from `/api/daily/list` (`server.js:66103`): one note per date for the whole server, on the public-read list (`server.js:8687`) and broadcast. "Generate Digest" summarizes every DTU on the server that day. "Add reminder" also posts `{title, dueAt}` to `/api/reminders`, which expects `dtuId, reminderAt, message` and keeps one unowned map for everyone, so it fails every time with only a console log.
4. **No risk check on free text.** Nothing in daily, reflection or moments checks for words like "hopeless" or "better off without me". Use the one shared check Mind's dossier asks for (blocker 1).
5. **Five journal stores and three mood scales.** `dailyLens.entries`, daily lens artifacts (Today panel), `reflectionLens` entries, cognitive-replay moments (STATE and SQLite), global daily-note DTUs. Moods: 0–4 "Frustrated…On fire", 1–5 "Difficult…Great", and "great…rough", besides Mind's store. Two exports in daily alone (`export-archive` leaves out Today entries).
6. **Streak pressure.** A flame "Streak N days" (`DailyTodayPanel.tsx:648`), a "Streaks" tab, "Longest streak" with a flame, habit status "broken" (`daily.js:61`), "create one to start a streak", and reflection's weekly goal percentage.
7. **Photos and audio inside STATE.** `entry-attach-media` and `voice-entry-create` accept data URLs up to 8 MB each and keep them in the entry (`reflection.js:1139`, `1393`), so they ride every state snapshot. Store media through the private upload path.
8. **Private media filter can be skipped (check).** `/api/media/author/:authorId` takes `viewerId` from the query when no user is signed in, and `getMediaByAuthor` drops the private filter when no viewer is given (`routes/media.js:907`, `lib/media-dtu.js:1093`). Daily's voice notes rely on that filter. Confirm the route always requires sign-in and uses only `req.user`.
9. **Sharing from a journal.** `JournalActionPanel` publishes a public "gratitude DTU" and DMs entry text, and a Reddit community feed sits under the private journal (`ReflectionFeed`). Drop the feed; keep share only with a preview of the exact text and a yes.
10. **AI reads entries without saying so.** `reflect-deepen`, `entry-summarize` and voice cleanup send entry text to the model when one is available. Make each one a button that says the text goes to the model.
11. **UTC days.** `entry-heatmap` builds its cells in UTC, `entry-create` and `habit-checkin` default to the UTC day, and reflection's reminders compute in UTC, so an evening entry west of UTC can land on tomorrow.
12. `lens-status.ts` marks daily as deprecated into whiteboard (the page's FIX-daily-010 comment); the sort makes it a Product.

Duplicates: five journal stores; four mood stores counting Mind's; three template and prompt lists (daily 5 templates and 10 prompts, reflection 6 and 20, Mind's `journalPrompt`); two `JournalStudio` components (daily, reflection); three quote surfaces plus two `live_quote` registrations; three reminder systems (Today artifacts, `/api/reminders`, `reminder-set`) plus Mind's; habits in daily, Mind and Productivity; four exports.

Surfaces: **keep** reflection's compose and enrich flow (media, place, voice) as the editor, `RfOnThisDayPanel`, `RfPromptsPanel`, `RfEntriesPanel`, `RfEntryDetailModal`, daily's `EntryHeatmap` (as days written, no streak) and `DraftedTextarea`; **merge** daily's `JournalStudio` and `JournalLock` into it; **move** `HabitBuilder` to Productivity; **drop** `DailyTodayPanel`'s production parts, `QuotablePanel`, `DailyInspiration`, `ReflectionFeed`, and the unmounted `DailyJournal` and `DailyNotes`.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Memory keeper | Day One | Keep today | A good day at the beach | Remembers it in a year | Entry with two photos, place and weather saved, private |
| Memory keeper | Day One "On This Day" | Look back | Morning coffee | Smiles at last year's entry, maybe texts the friend in it | Today's page shows every earlier year's entry for this date in the member's time zone |
| Evening reflector | Stoic | End the day on purpose | 10 pm, in bed, phone | Sleeps with tomorrow's one priority decided | Evening template filled in under 5 minutes; draft survives the phone locking |
| Morning writer | Stoic, Journey | Set an intention | Before work | Starts the day with one intention | Morning template; prompt changes daily |
| Person switching apps | Day One export, Journey | Bring years of entries in, and be free to leave | A Day One JSON export zip | Every entry here with dates and photos; later, a full export opens elsewhere | Import keeps dates, tags, photos; export round-trips |
| Person on a walk | Day One audio entries | Talk instead of type | Walking home | A voice entry with words to search later | Recording plays after reload; transcript searchable when present |
| Person writing on a bad night | Mind's crisis card | Write it out, and find help if needed | Writes "I feel hopeless" | Reaches a person if they choose | The shared risk check shows the crisis card at once; nothing is reported to anyone |

Real devices: a phone at 390 px in bed at night (dark, one hand), the phone's camera roll and microphone, location only when asked (Open-Meteo weather); a laptop for long entries and the import.

Won't do: therapy or diagnosis (that is Mind, and Mind does not diagnose either); show, share or publish any entry by default; a public feed of journals; read entries with AI unless asked each time; streaks that break. Printed books (Day One sells them) and any paid tier wait, because money work is off for now.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Keep · write | Entry editor | Must | title, body, date and time (backdate), journal, tags, template, autosaved draft | none | `entry-create/update/delete` on **one** store | draft survives tab switch, reload and a locked phone |
| Keep · prompt | Prompts and templates | Must | morning, evening, gratitude, travel, weekly review; one prompt a day; shuffle | one merged list of about 30 prompts and 8 templates | `prompt-today`, `prompt-library`, `templates-list` (one) | template fills the editor, never saves on its own |
| Keep · photo | Photos on an entry | Must | up to 12, caption, reorder, remove | none | `entry-attach-media` rebuilt on the private upload path | signed-out fetch of a photo is refused |
| Keep · voice | Voice entry | Expected | record, pause, play, length, transcript (typed or browser speech where available) | none | `voice-entry-create` rebuilt on private media | plays after reload; no audio in STATE |
| Keep · place | Place and weather | Expected | opt-in per entry, place name, weather from coordinates | Open-Meteo | `entry-set-place` | nothing stored when not asked |
| Keep · mood | Mood on an entry | Expected | five faces with labels, optional | Mind's scale | Mind's `mood-log-tagged` with `entryId` | a mood set here shows once in Mind's history |
| Look back · this day | On this day | Must | every earlier year for today's date, open the entry | none | `on-this-day` | a 2025-12-17 entry shows on 2026-12-17 in New York at 11 pm |
| Look back · browse | Calendar, timeline, map | Must | month grid, timeline by month, map of places | none | `calendar-month`, `entry-timeline`, `entry-map` | entries on the map only when a place was given |
| Look back · year | Year in review | Expected | entries, words, months, places, top tags | none | `year-in-review` | numbers match a hand count |
| Find · search | Search and tags | Must | words, tags, journal, date range | none | `entry-search`, `tags-list` | finds a word in an entry migrated from each old store |
| Organize · journals | Several journals | Must | create, rename, colour, delete (entries kept, unfiled) | "Journal" by default | `journal-create/list/delete` | deleting a journal keeps its entries |
| Privacy · honest | Privacy screen and hide on this device | Must | plain statement of where entries live; device lock that says it is not encryption | copy | `lock-*` | copy reviewed; API still owner-only |
| Privacy · encrypt | Real encryption | Later | client-side AES-GCM, key never sent; lost key means lost entries, said plainly | none | **to build** | server holds only ciphertext |
| Out · export | One full export | Must | JSON, Markdown, PDF, photos and audio in a zip; by journal or year | none | `export-journal` and `journal-export` merged | export, import into a fresh account, compare counts and dates |
| In · import | Day One import | Must | Day One JSON zip: text, dates, tags, photos, places | none | **to build** | a sample Day One export lands complete |
| Safety · risk | Shared risk check | Must | on every save of free text; calm crisis card with the safety plan and country lines | Mind's crisis list | **shared module, to build** with Mind | 10+ phrasings open the card; the phrase list is shared with Mind and reviewed |
| Leave · delete | Delete everything | Must | confirm, then remove entries, media and moods from Daily | none | **to build** | nothing returns after delete |
| Remind · write | Reminder to write | Later | one time, days of week, off by default | none | `reminder-set` | waits until delivery exists; until then not shown |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and every A in `docs/lens-specs/*-product-sheet.md` as of this writing: no notebook (Chat), galley (Writing), cairn (Mind), almanac (Calendar), margin (Research), reading room, darkroom, ribbon or recipe card.

**A. The Five-Year Diary (recommended).** A line-a-day memory book: a cloth-bound diary where each page is one date of the year, with five ruled slots for five years running, so writing today means reading what you wrote on this date before. Faded cornflower cloth cover, cream deckle-edged pages, pale grey rules, a small brass clasp, sepia-black ink, one moss green.
- **Signature: the page fills.** When the server confirms an entry is saved, its first line is inked into this year's slot on today's page, under the same date's lines from earlier years. An empty slot is just a blank line: no mark for a missed day, no count to lose. The month view shows "days written this month".
- **Palette family:** cornflower cloth, cream page, rule grey, sepia ink, brass; moss green is the only action colour (Write, Save, Import).
- **Type:** EB Garamond for dates, titles and entry text, Kumbh Sans for controls, Xanh Mono for years, times and counts.
- **Why it fits every role:** the memory keeper and the switcher get years on one page; the evening and morning writers get one small slot to fill; the page never punishes a gap.
- **Check at pitch:** moss green against Mind's sage, Writing's proofing green and Education's lamp green (keep moss darker and yellower); cream pages and dates against The Almanac's buff paper (no moon phases, no month-of-days grid on the main page).

**B. The Letter to Myself.** Each entry is sealed in an envelope and postmarked when saved; on this day you open last year's letter. Risk: envelopes and capsules sit close to Messages' Pneumatic Tube, and a sealed letter suggests encryption we don't have.

**C. The Scrapbook.** Kraft pages, photo corners, ticket stubs; a photo corner presses down when an upload is confirmed. Risk: crowded by The Cork Wall, The Steamer Trunk's labels and The Darkroom, and it favours photo people over writers.

## 4. First ten minutes and defaults

First open: today's page with the date and one line, "What do you want to remember about today?", under the day's prompt. Three buttons: **Write**, **Add a photo**, **Bring in my Day One journal**. A small note: "Private to you. Stored on Concord's server, not encrypted yet." No streak, no score, no quote panel.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Write | first line becomes the title | free entry, journal "Journal" | today's page, this year's slot | the editor, cursor in the body |
| Use a template | template name + date | morning, evening, gratitude, travel, weekly | today | first blank line |
| New journal | typed name | colour from a set of six | journal list | the empty journal |
| Keep this line (from Chat) | "From a conversation" | quote block in today's entry | today | the entry |

Empty states: On this day with no earlier years says "Next year, this page will show what you write today." Search with no results says what was searched and offers to clear filters. Map with no places says "Add a place to an entry and it shows here."

Selection rules: an open entry never closes on a save or autosave; switching journals keeps the draft; the risk card opens over the editor and closing it returns to the same cursor. Site music, toasts and banners stay quiet while the editor has focus.

## 5. Data, in and out, edges

Save: a daily writer makes 1–2 entries of 1–3 KB text a day, with 0–3 photos of 2–5 MB each through the upload path, never inside STATE. Drafts save locally every few seconds and to the server on pause; when the server is busy the draft stays on the device, marked "waiting to save", and retries with back-off. Old entries from all five stores migrate once into the one store, each keeping its date, mood (sent to Mind's store) and source.

| In / out path | Round-trip test |
|---|---|
| Day One JSON zip in | sample export: entry count, dates, tags, photos match |
| Full export (JSON + Markdown + PDF + media zip) | import the JSON into a fresh account; counts and dates match |
| Keep this line from Chat | line, conversation link and date land in today's entry |
| Mood to Mind | mood set in Daily appears once in Mind; deleting the entry asks whether to keep the mood |

| Job | Edge case | Test or reason |
|---|---|---|
| Write | 11:30 pm west of UTC | entry files on the member's date, not tomorrow |
| Write | very long entry (20,000 characters) | saves; over the limit says so before losing text |
| Write | two tabs editing one entry | later save warns, never overwrites silently |
| Look back | 29 February | shows on 28 February in other years, labelled |
| Privacy | second account asks for an entry id | refused |
| Safety | risk words in a voice transcript or a pasted Chat line | same card as typed text |
| Import | Day One zip with missing photos | entries import, missing photos listed |

## Build plan

1. Owner picks the identity and decides Daily versus folding into Mind (recommended: keep Daily, one shared store and Mind's mood store).
2. Privacy fixes first: remove the pooled `detect_patterns` and `generate_insights`, take the server-wide daily notes, digest and broken reminder call off the page, rename the "encryption" and the lock honestly, confirm the media route uses only the signed-in user.
3. The shared risk check, built once with Mind and called on every free-text save here.
4. One entry store built from reflection's richer model; migrate daily's two stores, reflection and moments; moods into Mind's store; voice audio out of STATE.
5. Move habits and the focus log to Productivity, the self-critique log and chat stats to Mind of Concord; drop quotes, feeds and the Reddit slot; fix `lens-status.ts`.
6. Rooms: Today (the diary page), Browse (calendar, timeline, map, search), Year, Settings (journals, privacy, import, export, delete).
7. Day One import and the one export with round-trip tests; time-zone fixes.
8. Builder walk on a phone in the dark, then a role walk by an outside tester as a memory keeper and an evening reflector.

Reuse: reflection's compose and enrich flow, `RfOnThisDayPanel`, `RfPromptsPanel`, `RfEntriesPanel`, `RfEntryDetailModal`, `year-in-review`, `entry-set-place` with `openMeteoJson`, daily's `EntryHeatmap` and `DraftedTextarea`, Mind's `CrisisPanel`, the private upload path (`POST /api/artifact/upload`).

## Folded lenses

### reflection (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Entries: `entry-create`, `entry-update`, `entry-delete`, `entry-detail`, `entry-list` | Today, the diary page and its editor (the one entry store, built from reflection's model) |
| Prompts and templates: `prompt-today`, `prompt-library`, `prompt-random`, `templates-list`, `entry-from-template` | Today, the day's prompt and "Use a template" (one merged list) |
| Photos, place and voice: `entry-attach-media`, `entry-remove-media`, `entry-set-place`, `voice-entry-create` | Today editor (media rebuilt on the private upload path) |
| On this day: `on-this-day` | Today, earlier years under today's slot |
| Browse: `calendar-month`, `entry-timeline`, `entry-map`, `entry-search`, `tags-list` | Browse (calendar, timeline, map, search) |
| Year and counts: `year-in-review`, `journal-stats`, `reflection-dashboard`, `journal-streak` | Year; the streak becomes "days written", with no streak count |
| Mood over time: `mood-trend` | Year, read from Mind's one mood store |
| Ask the model: `reflect-deepen`, `entry-summarize` | Today editor, as buttons that say the text goes to the model |
| Journals: `journal-create`, `journal-list`, `journal-delete` | Settings (journals); journal picker on Today |
| Export: `journal-export`, `export-history` | Settings, the one full export |
| Reminder to write: `reminder-set`, `reminder-status` | Settings, Later and off by default |
| Self-Critique Log tab (`apiHelpers.reflection.status`, `recent`, `selfModel`) | Moves to Mind of Concord (the engine's own quality loop) |

Dropped: `insightExtraction`, `growthMetrics`, `habitTracking` (work only on pasted data); `device-checkin`, `sync-status` (a self-reported device list, not sync); `entry-encrypt`, `entry-decrypt` (repeating-key XOR, not encryption; real client-side encryption is Later); `reflection-goal-set`, `reflection-goal-status` (weekly goal percentage, streak pressure); `live_quote` and the Reddit feed.

### cognitive-replay (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Moments: `moment-choose`, `moment-list`, `moment-detail`, `moment-update`, `moment-delete` | Today, as short one-line entries and "Keep this line" from Chat; listed in Browse (SQLite table migrates into the one store) |
| Chat activity stats: `stats`, `filter`, `wrapped`, `heatmap`, `event`, `compare`, `snapshot-create`, `snapshot-list`, `snapshot-get`, `snapshot-delete` | Moves to Mind of Concord (turns, brains, tokens and citations describe Concord's work, not the member's days) |

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
