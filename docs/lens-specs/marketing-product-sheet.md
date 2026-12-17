# Marketing — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** market a small business honestly: collect sign-ups from people who asked to hear from you, email them with a working unsubscribe, run campaigns you can tell paid off, and keep an eye on competitors.

## 0. Intake

Lenses merged in: `marketing` (home). Nothing folds in through `docs/SHELF_LIST.md`, and there is no `marketing-folds.md`. One piece came in earlier by the owner's decision (2026-11-19): the market-research panels from the old Market lens, which run the `market` domain's macros (`components/marketing/MarketResearchSection.tsx`). `lib/lenses/lens-status.ts:914` still says Marketing becomes a "mode" of Creator; the sort and the shelf keep Marketing as its own app, and this sheet agrees: a business marketing to customers and a person growing an audience have different jobs. That line should change. App count unchanged.

The walk dossier (`docs/lens-dossiers/marketing.md`, 2026-11-29) is older background: it walked campaigns, export, delete, the email editor, scoring and Quick Analysis, and found the budget "abc" bug and the unexplained scoring, both fixed locally and not re-walked. It did not reach sending, workflows, pages or research, where the problems below are.

| Domain or surface | Actions | Keep / merge / move / drop |
|---|---|---|
| marketing · campaigns and metrics (`campaign-*`, `metric-log/history`, `campaign-kpis`, `channel-performance`, `budget-pacing`, `marketing-dashboard`) | 11 | Keep. Metrics are typed by hand; add CSV import of ad-platform reports |
| marketing · Gmail send (`campaign-send-gmail`, `campaign-gmail-send-history`) | 2 | Keep as the one send path, after the consent fixes |
| marketing · email builder and SMTP send (`email-create/update/list/delete/send`) | 5 | Keep the builder; merge sending into the Gmail path. `email-send` stops using the platform's SMTP |
| marketing · leads (`lead-*`, `attribution-report`) | 6 | Merge into one contact store with contacts |
| marketing · contacts (`contact-upsert/list/delete/sync`) | 4 | Keep as the one store; drop `contact-sync`, which only copies between the two internal lists |
| marketing · scoring models (`scoring-model-*`) | 4 | Keep |
| marketing · content and A/B (`content-*`, `abtest-*`) | 8 | Keep; replace the winner rule with a real significance test |
| marketing · segments (`segment-*`) | 3 | Keep |
| marketing · landing pages (`page-*`) | 6 | Keep; build a public page address |
| marketing · workflows (`workflow-*`) | 6 | Keep the editor; `workflow-enroll` must be rebuilt (below) |
| marketing · social (`social-*`) | 4 | Keep as drafts with a copy button; no provider is connected |
| marketing · SEO (`seo-audit*`) | 3 | Keep; fetch the page through the guarded path |
| marketing · calendar (`campaign-calendar`) | 1 | Keep |
| marketing · calculators (`campaignROI`, `abTestAnalysis`, `funnelOptimize`, `audienceSegment`) | 4 | Merge into the rooms that own each number; drop the separate Quick Analysis bench |
| market · research (`competitor-*`, `competitorMatrix`, `battlecard-*`, `winloss-*`, `page-snapshot`, `page-watch-*`, `change-alerts`, `alert-mark-read`, `market-sizing`, `sizing-scenarios`, `landscape-quadrant`, `trendAnalysis`, `priceElasticity`, `market-dashboard`) | 23 | Keep as the Research room |
| market · `sector-performance`, `quotes-batch` (SPDR sector quotes from Yahoo Finance) | 2 | Move to Finance (waits on money work). Stock prices are not marketing, and `markets` already calls `quotes-batch` |
| Reddit feed (`MarketingFeed`, off unless `NEXT_PUBLIC_COMMUNITY_REDDIT` is on) | 0 | Keep behind the flag in Research |

Marketing has 67 actions; 65 have a caller (`campaign-detail` and `metric-history` have none; the campaign view should use them). With the research half, the app runs 90.

**Fix before ship:**
- **Email goes to anyone, with no consent and no way out.** `email-send` sends through the platform's own SMTP to up to 500 typed strings (not checked as addresses), and `campaign-send-gmail` sends up to 20 through the user's Gmail. Neither records consent, adds an unsubscribe link or the sender's postal address, or keeps a suppression list. That breaks CAN-SPAM, CASL and GDPR for commercial email and puts Concord's own sending reputation at risk. Every contact gets a consent source and date; sends skip contacts without consent; every email carries a working unsubscribe link and the sender's address; unsubscribes are honoured at once. One send path: the user's own Gmail.
- **Workflow runs are made up.** `workflow-enroll` walks every step at once, never waits out a delay, never sends the "send email" steps, and picks each branch with a hash coin flip (`strHash01 < 0.5`), then saves a run trace and counts "completed". Run history shows this as what happened. Hide enrolment, or build a real scheduler that waits, sends and branches on real events.
- **Page watch can reach inside the network.** `market.page-snapshot` fetches any typed URL with a bare `fetch`: no guard against `localhost`, `169.254.169.254` or private ranges, and no size cap. Route it through the SSRF-guarded `connectorFetch`.
- **Landing pages have no public address.** `page-submit` only finds pages owned by the caller, so no visitor can ever fill one in; only the owner can type a "submission". Build a public route with a rate limit and a spam trap, and carry the campaign's code onto the lead (today page leads get `campaignId: null`, so attribution never credits them).
- **A/B "winners" from two visitors.** `abtest-list` names a winner on any difference and reports 100% lift when the other side is 0; `abTestAnalysis` calls anything over 1,000 visitors and 5% lift "statisticallySignificant". `abtest-record` lets conversions exceed visitors. Use a two-proportion test with a minimum sample and say "not enough data yet".
- **"Simulated" over the user's own work.** The manifest marks Marketing `SIM_GRADE_A`, so a "Simulated · Not real data" chip sits over real campaigns. Set `REAL_WORKSPACE`.
- **Misleading send results.** `email-send` sets the email to `sent` even when every recipient failed, and with no provider it returns ok with `queued_no_provider`, which reads as "will go later"; nothing ever will.
- **Labels that promise more.** "CRM contact sync" syncs with nothing outside; "multi-touch attribution" (capability map) is one campaign tag per won lead; "Publish" on a social post saves a draft.
- **Stat cards disagree with the list** (dossier: "0 CAMPAIGNS" above one listed campaign).
- **Shared chrome in the body.** `NorthStarFrame`, `RealtimeDataPanel` and `DepthBadge` sit inside the lens (playbook rule 1).

User id is always taken from the session (`mkAid` and `mkActor` read `ctx.actor`); no action reads a user id from input. Google News RSS for `competitor-news` needs no key and fails in words when unreachable.

Duplicates: two send paths, two people stores (leads and contacts), the Quick Analysis bench beside the rooms that hold the same numbers, and two calendars (content and campaign).

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Small-business owner | Mailchimp | Send the monthly newsletter | 300 customers who signed up in the shop | The email in their inboxes; one unsubscribes and never gets another | Sent and failed counts per address; the unsubscribed address is skipped next time |
| Small-business owner | Mailchimp, Carrd | Collect sign-ups from a page | A new product | Strangers sign up on their phones | A visitor signed out submits; the contact lands with consent and the campaign's code |
| Marketing manager | HubSpot Marketing Hub | Run a campaign and know if it paid | A $2,000 budget across search and social | A one-page result for the owner | Spend, revenue and ROAS from imported reports; pacing says over or under |
| Marketing manager | HubSpot | Hand qualified leads to sales | 200 new contacts | Sales has a list it can call | Scoring model applied; qualified contacts exported as CSV that opens in Excel and a CRM |
| Marketing manager | Optimizely, Mailchimp A/B | Test two subject lines or pages | Two versions | A decision the numbers support | The test says "not enough data" until it has enough, then names a winner with its confidence |
| Product marketer | Crayon, Klue | Watch a competitor's pricing page | A rival changed prices last month | Sales hears about the next change the same day | Page watch shows the diff and the date |
| Product marketer | Klue | Arm sales for a deal | A rival in the deal | A battlecard PDF in the rep's hands | Battlecard exports; win/loss shows why deals were lost |

Real devices and outside services: the user's Gmail (owner tests with a real account and a second inbox, including the unsubscribe link); a phone at 390 px for the public sign-up page; ad-platform report CSVs from Google Ads and Meta.

Won't do: bulk sending at email-service scale (Gmail has daily limits; "This sends from your Gmail, a few hundred a day at most; large lists need an email service, not built"); email anyone without recorded consent, or import bought lists; post to social networks ("No network is connected; copy your post"); pull ad spend automatically (each platform needs API approval; import the report); pay for ads (money work: payments wait).

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Contacts · in | Contact import with consent | Must | CSV with column map, consent source and date required, duplicates by lower-cased email | sample CSV | `contact-upsert` plus **to build** `contact-import` | 300 rows in, none without consent marked sendable |
| Contacts · one list | One contact store | Must | lifecycle stage (subscriber, lead, qualified, customer), score, source, campaign code | none | `contact-*` absorbs `lead-*` | a lead and a contact with one email show once |
| Capture · page | Public sign-up page | Must | fields, consent checkbox with its wording, thank-you text, spam trap, rate limit | two starter layouts | `page-*` plus **to build** public route | a signed-out phone submits; the contact has consent and the code |
| Email · build | Email editor | Must | heading, text, image, button, divider, spacer, preview, plain-text version | two starter emails | `email-create/update` | preview equals what arrives |
| Email · send | Send through Gmail | Must | segment or list, test send to self, skip no-consent and unsubscribed, footer with address and unsubscribe | none | `campaign-send-gmail` plus **to build** suppression and unsubscribe route | an unsubscribed address gets nothing on the next send |
| Campaign · money | Budget, metrics, ROAS, pacing | Must | budget, dates, channel, daily metrics, report CSV import | column maps for Google Ads and Meta | `campaign-*`, `metric-log`, `campaign-kpis`, `budget-pacing` | ROAS = revenue / spend to 2 places |
| Campaign · code | Campaign code on every link | Must | code per campaign, link builder with UTM tags, code carried to the contact | none | **to build** `campaign-link` | a page sign-up from a coded link credits that campaign |
| Leads · score | Scoring models | Must | rules, points, threshold, apply, explanation in words | one starter model | `scoring-model-*`, `lead-score` | score equals the sum the panel explains |
| Leads · hand off | Export qualified | Must | filter by stage and score, CSV | none | contact list plus CSV | CSV opens in Excel |
| Test · A/B | A/B test | Must | two variants, visitors, conversions, minimum sample, confidence | none | `abtest-*` (fix the verdict) | 2 visitors gives "not enough data" |
| Report · results | Campaign report | Expected | spend, revenue, ROAS, contacts by code, PDF and CSV | none | `marketing-dashboard`, `attribution-report` | PDF totals equal the list |
| Plan · calendar | One calendar | Expected | campaigns, emails, content, drafts; .ics | none | `campaign-calendar`, `content-*` | .ics opens in Google Calendar |
| Research · rivals | Competitors, battlecards, win/loss | Must | rival profile, battlecard, deal outcome and reason | none | `market.competitor-*`, `battlecard-*`, `winloss-*` | win/loss reasons add up to the deals logged |
| Research · watch | Page watch | Must | URL, snapshot, diff, alert | none | `market.page-snapshot` (guarded), `page-watch-*`, `change-alerts` | a localhost URL is refused |
| Social · draft | Post drafts | Expected | per network length check, copy button, date | none | `social-*` | copy puts the exact text on the clipboard |
| Automate · nurture | Workflows | Later | after a real scheduler | none | `workflow-*` | a delay really waits |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and every sheet in this PR: not The Galley's proof strips, not The Pneumatic Tube's office mail, not The Cork Wall's pinned paper, not The Box Office's tickets.

**A. The Clip-Out Coupon (recommended).** A direct-response ad from an old magazine: a bold headline, a dashed "clip and mail" coupon in the corner, and a key code in the return address ("Dept. 12") so the advertiser knew which ad brought each reply. That is attribution done by hand, which is the whole job: every campaign gets its code, every page and link carries it, and every reply arrives with it.
- **Signature: the reply comes in.** When the server records a real sign-up on a published page (`page-submit` returns a contact) or Gmail confirms a delivered message (`campaign-send-gmail` result `sent`), a clipped coupon with that campaign's key code drops into the reply tray and the tray's count is the server's. Typed metrics never drop a coupon.
- **Palette family:** coated catalogue white, carbon-black dashed cut lines, off-white reply-card stock, a scissors-steel grey, and carmine (the blue-leaning red of a "SAVE" price burst) as the only action colour.
- **Type:** Fjalla One for headlines and room titles (a condensed ad headline face), Funnel Sans for controls, BIZ UDGothic for key codes, counts and rates (its Latin letters and digits are fixed-width, and it was drawn for legibility).
- **Check at pitch:** carmine against Language's berry raspberry (keep it redder), The Booth's tape red and The Cork Wall's pushpin red (keep it bluer and deeper), and App Maker's vermilion, which leans the other way, to orange. BIZ UDGothic is a Japanese family, so load the Latin subset only.

**B. The Show Floor.** A trade-show stand: carpet tiles, a pop-up banner, lanyards and a fishbowl of business cards. Signature: a card drops into the fishbowl on a real sign-up. Risk: it is one channel (events) standing for all of marketing, and it crowds The Box Office's event world.

**C. The Billboard Yard.** A roadside billboard pasted up strip by strip. Signature: the last strip goes on when Gmail confirms a send. Risk: it needs wide images and reads poorly at 390 px; paper on a wall sits near The Cork Wall.

## 4. First ten minutes and defaults

First open asks three things before any send: business name, the postal address that goes in every email's footer, and **Connect Gmail** (skippable; sending stays off until it is connected). Then three buttons: **Import contacts**, **Make a sign-up page**, **Start a campaign**. No sample contacts, campaigns or numbers are shown as if they were the user's.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Start a campaign | name typed | draft, code given (C01, C02, ...) | Campaigns | budget field |
| Make a sign-up page | "<business> sign-up" | email field and consent box | Pages, draft | the consent wording |
| New email | "Newsletter, <month>" | starter layout, footer filled | Email | subject line |
| Import contacts | the file's name | preview with consent column | Contacts | Save button (disabled until consent is mapped) |
| Add a competitor | name typed | none | Research | pricing page URL field |

Empty states: Contacts says "Import people who asked to hear from you, or publish a sign-up page." Sending with no Gmail says "Connect Gmail to send. Nothing has been sent." Campaign results say "Log daily numbers or import your ad report. Nothing is pulled live." A/B under the minimum says "Not enough data yet: n more visitors per version."

Selection rules: the open campaign stays selected across rooms; sending never starts from a single click (a review screen shows count, skipped and why); scroll stays put after save.

## 5. Data, in and out, edges

Save: a small business holds about 5,000 contacts, 50 campaigns and 200 sends a year, a few MB. Sends run one by one with per-address results saved as they go, so a busy server or a closed tab never loses which addresses already got the email.

| In / out path | Round-trip test |
|---|---|
| Contacts CSV in and out | 5,000 rows, consent fields intact |
| Ad report CSV in (Google Ads, Meta) | spend and clicks equal the file's totals |
| Public page to contact | signed-out submit appears with consent and code |
| Email out through Gmail | arrives in a second inbox; unsubscribe link works signed out |
| Qualified list out as CSV | opens in Excel and imports into a CRM |
| Battlecard and campaign report out as PDF | opens on a phone |
| Calendar out as .ics | opens in Google Calendar |

| Job | Edge case | Test or reason |
|---|---|---|
| Send | Gmail daily limit hit mid-send | stops, saves who got it, resumes on request |
| Send | same address twice in the list | sent once |
| Send | address unsubscribed after the review screen | skipped at send time |
| Page | 50 submissions a minute from one place | rate limited, none saved |
| Import | consent column missing | saves nothing sendable; says why |
| A/B | conversions more than visitors | refused in words |
| Watch | URL resolves to a private address | refused before fetching |
| Accounts | second account asks for the first's contacts | refused; every macro reads `ctx.actor` |

## Build plan

1. Owner picks the identity and approves the roles and Musts.
2. Safety first: consent on every contact, unsubscribe link and suppression, sender address footer, one Gmail send path, `email-send` off the platform SMTP, the SSRF guard on page watch.
3. Honesty: hide workflow enrolment until a real scheduler exists, the A/B verdict, send statuses, tier `REAL_WORKSPACE`, relabel "sync", "attribution" and "publish", one source for the stat cards.
4. One contact store (leads merge in); the public page route with campaign codes; report CSV import.
5. Rooms: Contacts, Pages, Email, Campaigns, Research, Calendar. Move the sector heatmap to Finance. Thin page mount, one token file, chrome out of the body.
6. Builder walk at 390, 1280, 1440 and 1920 px, then a role walk as a shop owner who publishes a sign-up page, signs up from a phone, sends a newsletter and unsubscribes from the second inbox.

Reuse: the Gmail sender (`writeGmailMessage`, `getValidAccessToken`), the email block editor, scoring models, KPIs and pacing, the 23 research macros, and the dossier's fixed budget validation.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
