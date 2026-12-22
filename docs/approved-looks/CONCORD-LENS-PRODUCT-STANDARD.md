# CONCORD LENS PRODUCT STANDARD

Founder-directed (Ramaj, 2026-12-07). Formal companion to the Lens Redesign
Playbook (`LENS-REDESIGN-PLAYBOOK.md`, 2026-11-18) — not a replacement. The
playbook governs how a redesign is executed; this standard governs what the
finished lens must be. Every future lens has a defined destination before
implementation starts.

## The central test

If someone opened this lens without knowing Concord existed, could they
understand it, accomplish their goal, manage their work, and return tomorrow
without needing another product to complete the experience?

## The two questions — not interchangeable

1. **Did we execute the redesign correctly?** (the playbook)
2. **Did we actually build a complete product?** (this standard)

A beautiful, well-tested redesign can still be functionally incomplete. And a
functionally complete product can still have poor design. Every lens needs
both.

## The 12 requirements

1. **Complete core workflows** — the user completes the primary job from
   beginning to end, not just isolated actions. (Accounting means recording
   transactions, reconciling, reporting, and managing books.)
2. **Independent product identity** — its own visual language, terminology,
   navigation, workspace, and interaction patterns. It shouldn't feel like a
   generic Concord template.
3. **Complete workspace management** — create, edit, organize, duplicate,
   archive, restore, and manage projects or records as appropriate.
4. **Inputs, outputs, and portability** — import, export, download, share,
   and retrieve work. Users shouldn't be trapped inside the lens.
5. **Discovery and organization** — search, filtering, sorting, tagging,
   categorization, and useful history wherever relevant.
6. **Collaboration and sharing** — appropriate multi-user workflows,
   permissions, invitations, sharing, and ownership controls. Not every
   product needs every collaboration feature.
7. **Lifecycle management** — drafts, versions, status, history, recovery,
   and completion states where the product needs them.
8. **Accessibility and device readiness** — responsive desktop and mobile
   experiences, keyboard navigation, understandable errors, and accessible
   controls.
9. **Automation and integrations** — relevant connections to other services,
   repeatable workflows, and automation. Avoid integrations that add
   complexity without real value.
10. **AI as an operational assistant** — chat understands the lens, can
    discover its actions, invoke appropriate workflows, interpret results,
    and request confirmation for consequential operations.
11. **Trust and reliability** — persistence, privacy boundaries, permissions,
    validation, error recovery, auditability, and predictable behavior.
12. **A complete value proposition** — a clear audience, a meaningful
    problem, and enough depth that someone has a reason to return.

## Not every lens needs the same features

The standard evaluates whether each product has the capabilities its actual
audience needs, not whether it has accumulated the same number of features as
every other lens.

| Product | What makes it standalone |
|---|---|
| Music | Creation, recording, editing, projects, releases |
| Podcasting | Recording, editing, episodes, show management, publishing |
| Accounting | Books, transactions, reconciliation, reporting |
| Classroom | Lessons, curriculum, students, participation, assessment |
| Social | Identity, content creation, publishing, audience, interaction |
| Engineering | Inputs, validated solvers, analysis, reports, project management |
| Code | Editing, execution, debugging, project organization, versioning |

## Classification — per requirement, per lens

Each requirement is classified for each lens. This prevents feature bloat and
keeps the standard meaningful.

- **Required** — essential to that product's purpose.
- **Conditional** — required when relevant to its intended audience.
- **Not applicable** — genuinely unnecessary.

Examples: accounting needs reconciliation and audit trails. Music needs
project management, recording, editing, and release workflows. Classroom needs
lesson planning, assessment, and student management. A calculator doesn't
necessarily need collaboration, version history, or automation.

## The five gates

Each gate needs product-specific acceptance criteria and live evidence before
the lens earns its standalone designation.

- **Identity gate** — is this recognizable as its own product?
- **Completeness gate** — can users accomplish the primary job from beginning
  to end?
- **Depth gate** — does it handle meaningful real-world scenarios, including
  non-happy paths?
- **Trust gate** — are its workflows, permissions, persistence, and outputs
  verified?
- **Independence gate** — can someone use it as a complete product without
  needing another paid service to finish its central job?

## The five layers

1. **Product definition** — what audience does it serve? What job does it
   own? What makes it competitive?
2. **Functional completeness** — the 12 requirements, translated into
   product-specific capabilities and acceptance tests.
3. **Design execution** — the existing seven-step redesign playbook:
   identity, references, implementation, macros, visual system, and user-day
   experience.
4. **Verification** — product-specific tests, adversarial scenarios,
   persistence, permissions, device coverage, and live re-verification.
5. **Ecosystem integration** — complete independently, enhanced by Concord's
   shared identity, AI, publishing, marketplace, and other lenses.

## Ecosystem advantage

The product must be excellent independently, but become more valuable inside
Concord. An artist should be able to create and release music in the music
lens. But inside Concord, they can also use Studio, Social, publishing, and
other connected capabilities without assembling another software stack.

A standalone product shouldn't be incomplete because it's part of a larger
platform. It should be complete on its own and enhanced by everything around
it. Standalone quality, ecosystem-level opportunity — across all 200+
products.

## Status

Companion to `LENS-REDESIGN-PLAYBOOK.md` (2026-11-18). Establishing the
execution-vs-completeness distinction now, before the standard repeats across
200+ products, saves an enormous amount of rework later.

## Where the classification lives

Each lens's dossier (`docs/lens-dossiers/<lens>.md`) carries a Product
Standard section — section 8 of the dossier template, added 2026-12-07. It
records, for that lens: the 12 requirements classified Required / Conditional
/ Not applicable; the five gates with pass state and live evidence; and the
ecosystem note (what Concord adds beyond the standalone product). The dossier
is the per-lens record of this standard.

## What this builds

When all 270 lenses have completed this standard, Concord is something
considerably different from today: a unified platform containing roughly 270
independently usable, purpose-built products, rather than 270 interfaces that
happen to live under one website.

**1. A portfolio of actual products.** Each lens has its own identity,
audience, and purpose; complete primary workflows, not isolated features;
enough depth to do its central job; its own workspace and lifecycle where
appropriate; import/export, organization, collaboration, and integrations
where its category requires them; a clear reason someone would use it
independently. A person could arrive for Accounting and use Accounting.
Someone else could arrive for Music and make music. Neither has to
understand the other 268 lenses.

**2. One shared foundation.** One account and navigation. One underlying
platform. Shared infrastructure and security boundaries. Concord Coin and the
creator economy. Chat and optional AI assistance. A common way to discover
and move between products. Independent products without having to manage 270
separate accounts, subscriptions, and vendors.

**3. A much stronger quality argument.** Not just a claim that 270 products
exist, but a record of their redesign, functional coverage, failure handling,
persistence, security boundaries, and verification. The claim becomes: these
products were individually built, tested, and evaluated against their own
requirements, then integrated into one platform. That is a much stronger
statement than saying you have 270 lenses.

**4. An ecosystem with multiple entry points.** A creator arrives through
Music, makes something, publishes it, and potentially sells it through
Concord. A developer arrives through Code, builds software, runs it, and
uses other tools without leaving the ecosystem. A teacher arrives through
Classroom, plans lessons, teaches, manages participation, and tracks
learning. A business owner arrives through Accounting, handles financial
work, and can discover other business tools. Each product can acquire users
independently, while the shared ecosystem gives those users reasons to
explore further.

**The bigger picture.** Three things built simultaneously: a software
portfolio (270 distinct products); a platform (the common infrastructure
that connects them); an ecosystem (creation, distribution, discovery, and
commerce operating together).

**What it doesn't prove.** Finishing the plan proves product readiness to
the defined standard. It doesn't automatically prove market adoption,
retention, or commercial success. Those become the next things to measure.
But imagine reaching that point before seriously marketing Concord: you
wouldn't be launching a promise that 270 products are coming. You'd be
opening the doors to a platform where the products are already there.
Concord stops being a collection of potential products and becomes a
finished, interconnected software portfolio.
