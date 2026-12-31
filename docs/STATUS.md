# What works today

**Checked 24 December 2026.** This is the one page that says where Concord stands. If another file disagrees with it, trust this page, and trust the running code over both.

## In one paragraph

Concord is live at [concord-os.org](https://concord-os.org): 83 apps under one free account, sharing the same records. A little over half have been rebuilt end to end. The rest work, but still have their older look and have had less attention. No money changes hands on the site yet. Few people outside the team have used it, so expect rough edges.

## Apps

| | Count | Which |
|---|---:|---|
| **Rebuilt end to end** | 44 | Accounting, Animation, Art, Auction House, Board, Bounties, Calendar, Carbon, Chat, Code, ConKay, Crypto, DTUs, Darkroom, Earth, Education, Engineering, Film Studios, Finance, Food, Graph, Healthcare, Home, HR, Insurance, Lab, Legal, Marketing, Marketplace, Messages, Mind, Music, News, Operations, Podcast, Projects, Real estate, Research, Retail, Social, Sports, Studio, Trades, Writing |
| **Working, waiting for a rebuild** | 37 | Agents, Agriculture, Analytics, App Maker, AR, Sky, Atlas, Automotive, Aviation, Council, Creator, Daily, Database, Defense, Docs, Eco, Events, Experience, Fashion, Fitness, Game Design, Government, History, Language, Mind of Concord, Mine, Nonprofit, Observe, Productivity, Public Safety, Security, Sim, Telecom, Travel, Vault, Voice, Whiteboard |
| **Not its own page yet** | 1 | Restaurant (its tools are inside Food) |
| **In development** | 1 | Concordia, the 3D world. Parts of it run in the browser; the full Unity version is not on the live site |

"Rebuilt" means one clear screen, buttons that all do something, saving that was confirmed in a real browser on a computer and a phone, and tests. It does not mean finished forever.

## Turned off on purpose

- **Money.** You cannot buy, sell, withdraw, tip, stake or trade for real money. Marketplace, Finance, Accounting, Insurance, Crypto, Bounties, Marketing and Real Estate run without it, and say so on screen.
- **Self-running background features.** Many are built and tested, but switched off or slowed down on the current server because of its size.
- **Letters in Death Insurance** stay closed until the server has its encryption key.

## Known weak spots

- **Little outside testing.** The checks here are automated tests and our own browser walks. That is not the same as many people using it.
- **One server.** The site runs on one small machine and has not been tested with a large crowd.
- **AI replies go to an outside provider.** When an app uses Concord's own AI, your request is sent to a third-party inference provider. Nothing else you do on the site is. AI has a daily limit; every app works without it, and you can use your own key instead.
- **Reference data has gaps.** Live feeds (weather, papers, recalls, scores) depend on free public sources, and an app says so when one is unreachable.
- **Built but unreachable code.** A large share of the backend has no button leading to it. We are going through it app by app: use it, merge it, or retire it.
- **A very large `server/server.js`.** Most routes live in one file. It works and is tested, but it is hard to read.
- **The phone app is not released.** The website works on phones.

## Computed answers

Beam deflection, unit conversion, algebra and a range of engineering, chemistry and finance sums are worked out by solvers, not by a language model. Each answer carries its inputs, units, method and limits.

Two honest limits:

- A solver is only as good as the model it is given. The deflection check assumes a slender, straight, elastic beam, and says so.
- Nothing here is certified. It does not replace a licensed engineer, doctor, lawyer or accountant.

## Check it

```bash
cd server
node --test tests/engineering-question-extract.test.js tests/fea-frame-element.test.js tests/fea-reactions.test.js
```

To run everything, install first (`npm ci` in `server/` and in `concord-frontend/`), then `npm test` in `server/` and `npm run test:run` in `concord-frontend/`. The whole server suite takes a while. The [checks on `main`](https://github.com/ConcordDev/concord-cognitive-engine/actions) run both on every change.

Raw counts (lines, routes, tables) are in [`WIRING.md`](WIRING.md), which is generated. They tell you how big the code is, not how good it is.

## Claims this project no longer makes

Older files say some of these. They were wrong or are out of date.

| Old claim | What is true |
|---|---|
| "267 apps", "260+ apps" | 83 apps. The code has about 267 screens, which it calls lenses; most belong inside an app. |
| "33:1" or "122×" compression | About 1.2× measured on real records. |
| "Runs on its own five AI models" | That was the previous server. Concord's AI now runs at an outside provider. |
| "1.46% fee" | Nothing is charged today. The rates the code would use are set in `server/economy/fees.js`, and no fee is final until payments open. |
| "Every record is signed" | The code for it is built and tested, but was not writing any records when last checked in October 2026. |
