# What the quiet systems really do

An audit of the mesh, signal, identity, feeling and initiative systems, made on
2026-12-24 by reading the code, following every caller, and running the phone's
real mesh code with real encryption. It says what works, what doesn't, and
where each piece has a use in Threads (`docs/PRODUCT_CONNECTIONS_PLAN.md`).

"Works" here means it was run or its caller was followed to the end. A test
that only passes against a stand-in is called that.

## In short

| System | State | Use |
| --- | --- | --- |
| Affect engine, and the assistant's lasting mood per person | On and moving | Decides when a nudge should wait |
| Initiative engine: limits, quiet hours, backing off | On | Carries a thread's real next step to the person |
| Signed history (`lib/consensus/hash-dag.js`) | Works, used by one screen | Proof of what was done on a thread, and by whom |
| Browser offline store and queue | The queue empties itself, but nothing adds to it | Threads that open and queue without a connection |
| Browser calls (WebRTC) | Works for voice and video | The honest route for one device to hand another a record |
| Signal Tomography | Works, on Concordia's world only | Maps from real sensor readings in Lab, Agriculture and HVAC |
| Want engine | On, with nothing feeding it | Hold until it is per person |
| Atlas, Sense, Spectrum, Energy | On, with no readings arriving | Need a sensor or a feed first |
| Phone mesh: Bluetooth, WiFi Direct, NFC, LoRa, radio, phone line | Never starts | A project of its own, after the phone app |

## The phone app

`concord-mobile/App.tsx` shows "Starting mesh network…" while it starts. That
step is a comment. No code outside the tests creates the mesh controller, the
transports, the record store, the peer list, the relay, the local wallet or the
local AI router.

None of the radio libraries is ever loaded. `react-native-ble-plx`,
`react-native-nfc-manager`, `react-native-wifi-p2p`, `react-native-sensors` and
`react-native-sqlite-storage` are in `package.json` and no file outside the
tests imports them. The start-up also marks Bluetooth as available without
looking, reads device details nobody sets, and needs a crypto provider nobody
sets, so a phone can't create its identity.

What works today is the web view, the screens that call the server, and secure
storage. The offline loader would ask the server for
`/api/genesis/manifest`, `/api/genesis/chunk` and
`/api/users/me/subscriptions`. The server has none of the three.

### Each way of sending

| Way | What is there | What happened when it ran |
| --- | --- | --- |
| Bluetooth | Send and receive code | It sends 7 packets and never listens. The biggest is 735 bytes where the limit is 512. The library in `package.json` can only look for devices and can't announce one, so two phones can't find each other with it alone. |
| WiFi Direct | Finding, connecting, messages | Android only. Copies are sent without their signature, and the other phone isn't checked. |
| NFC | Wrap and unwrap | The packing works: 324 bytes. It has never met an NFC library. |
| LoRa | Meshtastic's Bluetooth addresses | A 600-byte note became one 256-byte packet holding 230 bytes of it, with no warning. |
| Radio and phone line | Sound encoders | 15 seconds of sound for 46 characters. It decodes when clean or noisy, and fails when recording starts late, as a real microphone does. Nothing plays or records sound. |
| Internet | Screens call the server | Works. This isn't the mesh. |

### Three faults to fix before any of it is switched on

1. **Encryption can't be opened.** Each side mixes its own private key with the
   other's public key by hashing the two together, so the two sides get
   different keys. Encrypting to Bob and decrypting as Bob gives nothing. The
   test for it says so in a comment and doesn't check the answer. Nothing calls
   this code, so a transport would send plain text.
2. **Nothing is passed on.** The controller marks a record as seen, then hands
   it to the relay, which skips anything seen. A record from A reaches B and
   goes no further, and B's own messages aren't kept for people met later.
3. **Nothing received is checked.** Records are accepted, and their sender
   earns standing, without testing the signature or the content's fingerprint.

## The server side

**Mesh (`lib/concord-mesh.js`).** It keeps a peer list, a queue and a log.
"Sending" writes the log entry and stops: no packet leaves the server, though
the answer says it was sent. Internet is marked available without a check and
the other six are fixed at off. Nothing but tests calls `receiveDTU`. The Mesh
page sits among the system pages and isn't one of the 83 products.

**Foundation Atlas and Signal Cortex.** The arithmetic is honest: a missing
reading stays missing. But nothing calls `collectSignal`, so the map is empty,
and `classifySignal` runs only when someone types a signal in.

**Sense, Energy, Spectrum, Archive, Market, Synthesis, Neural.** All start with
the server and none receives a reading. `recordReading` is imported and never
called. The weather and seismic helpers are averages and thresholds with no
published basis, and shouldn't be shown as forecasts.

**Signal Tomography (`lib/signal-tomography.js`).** This one is alive. It turns
scattered readings into a map and marks each square as measured or filled in.
Its readings come from Concordia's world, not from physical radio.

**Foundation Identity.** It tells radios apart by their signal quirks, which
needs radio hardware that can measure them. The Ed25519 signing in
`lib/consensus/hash-dag.js` does the job today without any.

**Foundation Protocol.** Makes and reads compact radio frames. Its tests pass
and nothing uses it.

## How a record would move, and where it stops

1. A record is made on a server screen and saved there.
2. The phone's own store could keep it, but is never given a database.
3. The mesh controller could send it, but is never created.
4. A second phone would receive it, but nothing is listening.
5. The two would compare notes by a short checksum (CRC-32), which can collide.
6. Clashes are settled by `sync-resolver.ts`, reached only by tests.

The website is ahead of the phone here. It keeps notes and chats in the browser
and has a queue that empties itself when the connection returns. No screen puts
anything into that queue. `lib/p2p-dtu.ts` can't run: it imports a package that
isn't installed and calls three addresses that don't exist.

## What the tests prove

The phone's 1,000 or so unit tests pass against stand-ins: a pretend Bluetooth
manager, a pretend relay, pretend encryption. They show the packing and the
bookkeeping are right. That is why the relay fault passes: the test checks that
the relay was called, not that anything came out. The "three phones" journey
tests need real devices and no workflow runs them.

On the server, 871 Foundation and tomography tests pass and prove the
arithmetic. Four tests in `prompts/brain-want-engine.test.js` fail because the
prompts they describe have moved on. The file sits outside the folder the test
run looks in, so nobody was told.

## The systems with feeling and drive

"Emotional OS" is a name in Concordia's design notes for three parts that work
together: the affect engine, drives, and an interrupt for what matters most.

**Affect engine.** On. Seven levels move with what happens and drift back over
time. The assistant has one lasting state per person, moved by each chat, and
that state is told to the AI. From the levels it works out settings such as how
cautious or brief to be.

**Initiative engine.** On. Every 15 minutes, and in a slower second pass, it
looks for a reason to write to someone. It respects daily limits and quiet
hours. Its weak point is what it has to say: it knows how long someone has been
away and how many drafts they have, and nothing about their work.

**Want engine.** On, with checks against wants it must never have. Nothing
creates a want except a direct call, so the store stays empty. Wants belong to
the whole site and not to one person, so feeding it from people's work would
mix them together.

**Qualia.** Labels for the state above, and nine "senses" that wait for signals
the Foundation systems never get. Useful as words for a mood. It isn't evidence
of a mood.

**Forward prediction.** On, off to one side. Its guesses can reach a person
only if they pass a confidence line.

## Older ideas from the novelty inventory

All 326 entries in `docs/NOVELTY_INVENTORY.md` were read. The ones that looked useful to
Threads were then run with real input, and so were sixteen of the calculators, on small
problems whose answers can be worked out by hand. The rest have not been run, so nothing
is claimed about them here.

| System | What happened | Verdict |
|---|---|---|
| Critical path (`domains/timeline.js`) | Right order, length and slack on a small job | In use now |
| Personal rules (`emergent/user-constitution.js`) | Matches keywords, forgets on restart, and no screen or agent asks it | The idea is in use now, rebuilt to last |
| Small language (`lib/dsl.js`) | Chains two actions and stops at 100 calls. Can't read names with a hyphen, no loops | Good base for "save this chain as a button" |
| Messaging (`lib/messaging/`) | Six services and a settings screen exist. Not run: each needs the owner's account | Good for texting your agent |
| Flashcards (`domains/srs.js`) | Decks and spaced review work | Good next way in, from research notes |
| Hypotheses (`emergent/hypothesis-engine.js`) | Takes claims and evidence, forgets on restart. Its confidence number was not checked | Good for Research, once it lasts |
| Freshness (`lib/freshness-engine.js`) | Ages news and money figures sensibly | Good for a "this may be old" mark |
| Ghost threads (`emergent/ghost-threads.js`) | Found nothing in six related records | Leave |
| Thinking style (`emergent/cognitive-fingerprint.js`) | Nearly always says "Balanced" | Leave |
| What-if engine (`emergent/scenario-engine.js`) | Runs, forgets on restart | Leave |
| Goal seek (`domains/sim.js`) | "How many hours reaches 1,000?" gave 7.99995 for 8 | Good for quotes and projects, once it rounds |
| Decision matrix (`domains/ethics.js`) | Scored two options on weighted points correctly | Good for a "which one?" card on a page |
| Clause splitter (`domains/law.js`) | Split a short contract into its clauses, but listed no obligations in "Pay within 30 days" | Good for contracts into Docs, not for finding duties |
| Quantum circuits, sequence matching, acidity, wire fill, queue waits, aircraft balance, deadlocks, chance runs | Right on every problem tried | Sound. Already in their own apps |
| Fact check (`domains/grounding.js`) | Matches words. Read "pine does not last longer than oak" as against "oak lasts longer than pine" | Don't rely on it yet |
| Fractal dimension (`domains/fractal.js`) | Gave a solid square 1.58 with "high confidence". It is 2 | Needs fixing |
| Plausibility (`domains/commonsense.js`) | Called a 12 foot oak board weighing 2 pounds "highly plausible" after checking nothing | Needs fixing before anyone relies on it |

## What this changes in Threads

Built now:

- **The initiative engine speaks for threads** (`server/lib/handoff/nudge.js`).
  Instead of "you have 2 drafts", it can say the Henderson job is finished and
  not billed, because the thread knows. The limits and quiet hours stay in
  charge.
- **The affect state decides when to hold back.** After a chat that went badly,
  a nudge about work waits.
- **Every record has a card** (`handoff.card`, "Copy a summary"). A small, plain
  summary that fits in any of the ways above: the thing a phone would hand over
  once the phone can.
- **House rules last and are obeyed** (`server/lib/handoff/rules.js`). The idea is
  the personal rules engine's, below. What it checks is days and hours, because
  those can be checked for certain.
- **A project says what decides its finish.** The Timeline's critical path, run
  on the project's own tasks, dates and "blocks" links.

Kept for later, in this order:

1. Signed history on a thread, using the signing that already works.
2. The browser queue, so a step pressed without a connection is taken later.
3. Handing a card to a nearby device from the website, over the same browser
   link the calls use.
4. Tomography's measured-or-filled-in map for real readings in Lab,
   Agriculture and HVAC.
5. The phone mesh: replace the encryption with real X25519, fix the relay,
   check what arrives, add a library that can announce a phone, and test on two
   phones before any screen says "mesh".

Left alone: radio fingerprints, the phone-line sound encoder, and forecasts
from Sense.
