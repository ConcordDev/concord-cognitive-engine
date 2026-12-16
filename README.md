# Concord

**A place to create, share, and trade — and when a number matters, you can see how it was worked out.**

Concord is a free platform for making things, working with other people, and (when this part is switched on) trading them. Underneath is a simple rule: **where the software can compute an answer exactly, it computes it**, shows a check you can follow, and keeps a record. It does not invent the number.

**Live now:** [concord-os.org](https://concord-os.org) · [Try it in 5 minutes](#try-it-in-5-minutes) · [Answers you can check](#answers-you-can-check) · [Creating and trading](#creating-and-trading) · [Where we are](#where-we-are) · [Contact](#contact)

```text
You:      A simply supported steel beam 20 ft long carries a 1000 lb point load
          at midspan. E = 29,000,000 psi, I = 200 in^4. What is the maximum deflection?

Concord:  Routed to the beam engine (not guessed by the language model).
          δ = 0.04966 in (1.261 mm)
          Hand check: PL³/48EI = 1000 × 240³ / (48 × 29,000,000 × 200) = 0.04966 in  ✓
```

That exact question and answer are pinned by a test on `main` ([`server/tests/engineering-question-extract.test.js`](server/tests/engineering-question-extract.test.js)).

---

## Answers you can check

A number you cannot check is hard to trust, and a general chat AI can produce numbers that look right and sometimes aren't. Concord's approach is to show its work.

When a computed answer is possible, you get:

- the solver that produced it
- the inputs, units, and stated assumptions (for example: Euler–Bernoulli beam theory, linear-static, small deflection)
- a closed-form hand check where one exists
- what is out of scope (for example: shell or solid elements, modal analysis, plasticity), so the result isn't over-read
- a stored record that reproduces the same result from the same inputs

The person using it stays in the loop and signs off. Concord makes the check fast and something you can file.

**Engineering is the clearest proof**, because a beam either matches the textbook formula or it doesn't. Chat routes written beam problems (simply supported, cantilever, and fixed-fixed; imperial and SI) to a deterministic engine instead of the language model, and it discloses assumed values such as steel's modulus of elasticity. Tests assert the textbook PL³/48EI, PL³/3EI, and PL³/192EI results.

The [Engineering lens](https://concord-os.org/lenses/engineering) is a frame, FEA, and multi-discipline calc desk, with a 2D/3D frame solver ([`server/lib/simulation/fea-solver.js`](server/lib/simulation/fea-solver.js)) and 42 engineering operations — including beam studies, column buckling, connection checks, thermal and circuit checks, materials, tolerance stacks, and transformer sizing.

What these checks are: verification against published closed-form solutions, with a person making the call. What they are not: a certification, or a claim that software makes a structure safe on its own. Concord's value is a receipt a professional can check.

## Creating and trading

Concord is free to sign up for and use. There are no ads, and you do not need a subscription to get started.

A creator economy is planned. The goal is to keep the platform free to use and inexpensive to run, so a high share of each sale can go to the person who made the work.

This part of the product is still an MVP and is **not switched on yet**. Money features turn on after the current redesign and functionality checks. Payments are not live today.

When they do turn on, fees are charged only at the transaction:

- a **1.46% Concord Coin fee**
- a **4% marketplace fee**

Everything else is free.

## More than engineering

The same idea — compute where possible, check, keep the record — already runs across **267 lenses in 13 categories**. A lens is a focused workspace on the same backend. For example:

- **Accounting:** trial balance, profit and loss, invoices, payroll summaries, and runway forecasts.
- **Science and technical:** symbolic math, physics, chemistry, materials, electrical systems, and aviation weight-and-balance.
- **Trades and creative work:** construction and trades calculators, game design, and music tools.
- **Social and markets:** places to share work and, when the economy is switched on, to trade.

These show how far the engine reaches. Engineering remains the strongest, easiest-to-check proof.

**Concordia** is a persistent Unity world on the same backend (200 C# files, 64,103 lines): characters with memory, factions, quests, and a game economy. You can come in through play, and the same account lands in Concord, where the receipts are.

## Try it in 5 minutes

1. Create a free account at [concord-os.org/register](https://concord-os.org/register).
2. Open **Chat** and paste the beam question from the top of this page. Compare the answer with PL³/48EI on a calculator.
3. Open the **Engineering** lens ([concord-os.org/lenses/engineering](https://concord-os.org/lenses/engineering)) to build a frame and run the solver.
4. Developers can run the checks themselves. No install is needed for these tests:

```bash
git clone https://github.com/ConcordDev/concord-cognitive-engine.git
cd concord-cognitive-engine/server
node --test tests/engineering-question-extract.test.js tests/fea-frame-element.test.js tests/fea-reactions.test.js
```

## Where we are

The product is live at [concord-os.org](https://concord-os.org) and free to try: chat with deterministic engineering compute, the Engineering lens and FEA solver, 267 lenses, and the wider workspace described above.

The creator economy described above is planned, not live. There is no paid plan to subscribe to, and paid transactions are not running yet.

What this is not: a certification service, a claim that the software itself makes a design safe, or a marketplace that is already taking payments.

## How it works

```text
Your question (plain English)
        │
        ▼
Intent routing ── exact solution exists? ──► Deterministic engine (FEA, physics, …)
        │                                          │
        │ needs interpretation                     ▼
        ▼                                   Check (hand calc / closed form)
Language model reasons and explains                │
        │                                          ▼
        └──────────────────────────────►  Stored, reproducible record
```

The language model is one component. It reads the question, picks the engine, and explains the result. It is not the source of truth for arithmetic, physics, or stored state. More detail: [`ARCHITECTURE.md`](ARCHITECTURE.md).

## By the numbers

Measured on `main` (commit `1d40d94fd4`) on 2026-12-02, from git, so anyone can re-run the commands [below](#reproduce-the-numbers).

| What | Count |
|---|---:|
| Commits | 11,820 |
| Test files / behavioral depth tests | 6,130 / 331 |
| Backend domain modules | 463 |
| Lenses (13 categories) | 267 |
| Engineering operations | 42 |
| Database migrations | 514 |
| CI workflows | 57 |
| API route files | 149 |
| Frontend components / app pages | 3,667 / 363 |
| Unity C# (Concordia) | 200 files, 64,103 lines |

## Repository map

| Path | What it is |
|---|---|
| `server/` | Node.js backend: domain modules, solvers, tests |
| `concord-frontend/` | Next.js web app: lenses, chat, the Engineering lens |
| `apps/concordia-living-world/` | Concordia, the Unity world |
| `concord-mobile/` | Mobile app |
| `sdk/`, `concord-vscode/`, `concord-jetbrains/`, `concord-lsp/` | Developer SDK and editor integrations |
| `docs/` | Plans, specs, and status documents |

Local development setup: [`docs/contributing/CONTRIBUTING.md`](docs/contributing/CONTRIBUTING.md).

## Reproduce the numbers

Every count above was measured on `main` (commit `1d40d94fd426d10662b043293b61250c8437b828`) on 2026-12-02. Run these from the repo root:

| Number | Command |
|---|---|
| Commits | `git rev-list --count origin/main` |
| Test files | `git ls-tree -r --name-only origin/main \| grep -cE '\.(test\|spec)\.(js\|mjs\|cjs\|ts\|tsx\|jsx)$'` |
| Depth tests | `git ls-tree -r --name-only origin/main \| grep -cE '^server/tests/depth/[^/]+\.test\.js$'` |
| Domain modules | `git ls-tree -r --name-only origin/main \| grep -cE '^server/domains/[^/]+\.js$'` |
| Migrations | `git ls-tree -r --name-only origin/main \| grep -cE '^server/migrations/[0-9][^/]*\.js$'` |
| Lenses | `git ls-tree -r --name-only origin/main \| grep -cE '^concord-frontend/app/lenses/[^/]+/page\.tsx$'` |
| Lens categories | keys of `LENS_CATEGORIES` in [`concord-frontend/lib/lens-registry.ts`](concord-frontend/lib/lens-registry.ts) |
| Engineering operations | `git grep -E "registerLensAction\('engineering'" origin/main -- server/domains/engineering.js \| wc -l` |
| CI workflows | `git ls-tree -r --name-only origin/main \| grep -cE '^\.github/workflows/[^/]+\.ya?ml$'` |
| API route files | `git ls-tree -r --name-only origin/main \| grep -cE '^server/routes/[^/]+\.(js\|ts)$'` |
| Frontend components | `git ls-tree -r --name-only origin/main \| grep -cE '^concord-frontend/components/.*\.(tsx\|jsx)$'` |
| App pages | `git ls-tree -r --name-only origin/main \| grep -cE '^concord-frontend/app/.*/page\.tsx$'` |
| Unity C# files | `git ls-tree -r --name-only origin/main \| grep -cE '^apps/concordia-living-world/.*\.cs$'` |
| Unity C# lines | `git grep -I --count -E '^' origin/main -- 'apps/concordia-living-world/**/*.cs' \| awk -F: '{s+=$NF} END {print s}'` |

## License

Source-available under the Concord Source License, Community Edition (CSL-CE 1.0): free for non-commercial personal, research, and educational use. Commercial use requires a commercial license. See [`LICENSE.txt`](LICENSE.txt).

## Contact

**Dutch (Ramaj Duncan), founder**
- Email: [Dutchtropez@gmail.com](mailto:Dutchtropez@gmail.com)
- X: [@revie9858](https://x.com/revie9858)
- LinkedIn: [linkedin.com/in/dizzy-review-48979b176](https://www.linkedin.com/in/dizzy-review-48979b176)
