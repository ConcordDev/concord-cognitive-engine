# Concord Coin money spec (founder-locked 2026-12-10, updated for Dutch's 22:36–22:38 ET calls and 22:43 ET locks)

Owner of the work: **Claude (Stripe/money lane)**. Written by Zuko. This is a docs-only spec, not a code change.
Baseline: `origin/main` = live = `d04af5b998` (#3157 merged, and #3158 reverted the card-fee commit `90e284bb11`). `server/` on `d04af5b998` is identical to the reviewed `63438ef1ad`. All file:line refs below are on `d04af5b998`.
Supersedes the earlier draft `~/.zuko/quality/COIN-MONEY-SPEC-2026-12-10.md` on the Mac (22:24 ET), which was written against `a676d19624` before the revert.

---

## 0. Founder decisions — locked 2026-12-10 22:30 ET (amended 22:31 ET and 22:36–22:38 ET; refunds and chargebacks locked 22:43 ET)

| # | Decision (final) |
|---|---|
| D0 | **(Updated 22:36–22:38 ET.)** The coin fee is **2%** everywhere the earlier 1.46% applied: transfers, cash-out of earned coin, royalties, lens payments (retail, services, accounting), and the coin fee on marketplace sales. |
| D1 | The purchase fee = **Stripe's processing (2.9% + 30¢) + 10¢ for Concord** on every deposit (22:31 ET amendment). The buyer pays `ceil_to_cent((coins + $0.10 + $0.30) / 0.971)`. Concord nets `coins + ≥ $0.10`, and the buyer is credited **exactly** the coins. **No coin fee (1.46% then, 2% now) on the way in.** The deposit formula is unchanged by the 22:36–22:38 ET calls. Locked prices: **5 coin = $5.57, 20 coin = $21.01, 100 coin = $103.40**. It is one all-in price, identical for debit and credit, shown before payment. The fee line is labeled **"Processing & service fee"** (not "card fee", and it is not claimed to be only Stripe's cost). The 10¢ is platform revenue: book it to `__PLATFORM__`, not as backing for the buyer's coin. |
| D2 | **(Locked 22:43 ET.)** Unspent bought coin is refundable within 14 days. The refund is the **full coin value**, and the deposit fee line is kept: **$5.00** back on a $5.57 purchase of 5 coin, **$20.00** on $21.01, **$100.00** on $103.40 (§4.2). |
| D3 | **14-day hold** before earned coin can be cashed out (was 48h). |
| D4 | **No promo or admin coin grants at all.** Remove or disable every admin mint/credit path, except what tests need behind a non-prod guard. See §5.9 for the list. |
| D5 | **(Updated 22:36–22:38 ET.)** Marketplace sale = 4% marketplace fee + 2% coin fee = **6%** total. Royalties = **2% only**, with no marketplace fee. Transfers between users = **2%**. |
| D6 | Lens payments (retail, services, accounting) stay in **USD through the owner's Stripe Connect account**, and **Concord takes a 2% application fee** for facilitating **(updated 22:36–22:38 ET)**. Healthcare co-pays and government payments carry **no processing pass-through to the buyer**, and **(locked 22:36–22:38 ET) NO Concord fee** at all. |
| D7 | One price only works "as long as we're not losing money". One price loses money on international cards, so **US cards only at launch**: block a non-US card country at checkout with a clear message. Revisitable later. |
| D8 | **(Locked 22:36–22:38 ET.)** The minimum cash-out is **15 coin**, replacing the old 10. Concord absorbs the Connect payout cost from the 2% fee. At 2%, one payout breaks even at about **14.25 coin** (§4.3), so 15 clears it. Still worth verifying the real Connect cost and pricing model in test mode. |
| D12 | **(22:36–22:38 ET.)** Collected fees keep the existing proportional split, about **80% treasury / 10% operating / 10% payroll**. On a 2.00 fee (100-coin cash-out) that is **1.60 / 0.20 / 0.20**. Rounding: treasury and operating are rounded to the cent, and payroll takes the remainder, so the parts always add up to the fee (§3.1). |
| CB | **(Locked 22:43 ET.)** On a chargeback, claw back the disputing account's coin first, then **Concord covers any remainder**, including **both** Stripe's kept processing fee and the **$15 dispute fee** (§5.7). |
| D9 | **Bought coin is spent before earned coin.** |
| D10 | Dormant balances are **logged and escheated per law** (NY unclaimed property and others). Add a dormancy log and report. **No forfeiture to Concord.** |
| D11 | Coin purchases are capped at **$2,000 per user per day**. |

**P0 (must land first, in this order of risk):**
1. Cash-out of bought coin through the shadowed withdraw route (`server.js:70928`).
2. Separate purchased and earned balances.
3. Atomic mint/burn.
4. The $5 minimum on server, web and mobile.
5. Treasury false drift on payouts.
6. The legacy `/api/economic/marketplace/buy` taking the buyer id from the body.
7. The 100,000-coin checkout cap vs the $2,000/day limit.

**Instruction for Claude on `0d37f56d9b`** ("Pay gameplay rewards in Sparks; test card fees at checkout", on `claude/wizardly-wright-00nnhj`): that commit is built on the reverted card-fee model (`90e284bb11`). **Re-cut it onto current main `d04af5b998` to this spec.** Its checkout change only moves the card-fee lines; drop that part and implement §5.2 instead. **Send the Sparks gameplay-reward change (`server/lib/world-events.js`, `server/lib/contribution-quests.js` and its tests) as its own PR.** It also helps D4, because those two paths call the treasury mint today.

---

## 1. Rules (from the locked decisions)

| # | Rule |
|---|------|
| R1 | Every transaction on Concord is in Concord Coin (CC), except lens payments (D6), which stay in USD. |
| R2 | Minimum coin purchase is **$5 (5 CC)**. 1 CC = $1, backed 1:1. Cap **$2,000 per user per rolling 24h**. |
| R3 | The buyer pays one all-in price = coin value + "Processing & service fee" (Stripe gross-up + 10¢). Same for debit and credit, shown before payment, itemized on the receipt. US cards only. |
| R4 | No coin fee (2%) on the way in. Concord's deposit revenue is the 10¢ (plus any rounding cent). |
| R5 | Cash-out of earned coin: **2%**. Minimum cash-out **15 coin**. Collected fees split about 80/10/10 (D12). |
| R6 | No sales tax when coin is bought. Tax applies when coin is spent on taxable items. |
| R7 | Closed loop: bought coin can never be withdrawn. Only earned coin (marketplace sales, royalties) cashes out, via Stripe Connect, minus 2%, after a 14-day hold. Bought coin is spent first. |
| R8 | Guardrails: no fee depends on card type or funding, and debit is never surcharged. Fees are disclosed before payment and itemized on the receipt. Healthcare and government payments carry no pass-through to the buyer and no Concord fee. |
| R9 | The treasury reconciles to cash received net of Stripe fees. Coin is never minted without matching cash. Refunds and chargebacks claw coin back. Purchased and earned balances are tracked separately. Amounts round to cents with no drift. No grants (D4). |

---

## 2. Current vs required (on `d04af5b998`)

Status key: ✅ matches · ⚠️ partial · ❌ mismatch

| Rule | Current behavior (file:line) | Status | Required change |
|---|---|---|---|
| R2 min $5 (P0) | `server/economy/stripe.js:27` `MIN_PURCHASE_TOKENS = 1`. `server.js:70772,70817` allow 1..1,000,000. `server/routes/mobile-checkout.js:18` min $1. `concord-frontend/components/wallet/PurchaseFlow.tsx:34` `MIN_PURCHASE = 1` | ❌ | One constant `MIN_COIN_PURCHASE = 5`, enforced in `createCheckoutSession` and mirrored on web and mobile. Reject 1-4 with `below_minimum_purchase`. |
| R2 $2k/day (P0) | `stripe.js:28` `MAX_PURCHASE_TOKENS = 100_000`. Routes allow up to 1,000,000 | ❌ | `MAX_COIN_PURCHASE_PER_DAY_CENTS = 200_000`, checked per user over a rolling 24h on completed + open sessions. Error `daily_purchase_cap`. |
| R2 1 CC = $1 | `stripe.js:26`, `mobile-checkout.js:20` default 1. **`server/lib/stripe.js:31` defaults `TOKENS_PER_USD = 100`** | ⚠️ | Hard-code `CENTS_PER_COIN = 100` in one module. Remove `TOKENS_PER_USD`. |
| R3/D1 all-in price | Checkout charges exactly the coin price: `stripe.js:199-207` has one line item. No fee line | ❌ | Compute the quote per §3. Add the "Processing & service fee" line. |
| R3 shown before payment | `PurchaseFlow.tsx` shows `$N` and redirects to Stripe. Mobile has no price screen | ❌ | `GET /api/economy/coin-quote?coins=N` returns `{coinCents, processingServiceFeeCents, totalCents, taxCents:0}`. The UI shows "5 CC: **$5.57 total**" with the breakdown before Buy. |
| R3 label/receipt | No Concord coin-purchase receipt | ⚠️ | Store the breakdown on the purchase. Receipt lines: Coin (N × $1.00), Processing & service fee, Sales tax $0.00, Total charged. |
| R3/D7 US cards only | No card-country check | ❌ | After payment, read `charge.payment_method_details.card.country`. If it is not `US`, **refund in full automatically (including the fee), credit no coin**, and tell the buyer: "Concord Coin purchases accept US-issued cards only for now." Also show that message on the quote screen. If Stripe can restrict by country before capture on the account, do it there too. |
| R4 no % in | `transfer.js:157` `executePurchase` applies `FEES.TOKEN_PURCHASE` = 1.46% (`fees.js:5`). 5 CC → buyer 4.93 | ❌ | `FEES.TOKEN_PURCHASE = 0`. Credit the full coin count. |
| D1 10¢ revenue | Does not exist | ❌ | Book Concord's deposit revenue (`cashNet − coinCents`, normally 10-11¢) to `__PLATFORM__` as `FEE` with `sourceType COIN_DEPOSIT_FEE`, then `distributeFee` (80/10/10). |
| R5 cash-out 2% | `withdrawals.js:121`, `server.js:70955` use `FEES.WITHDRAWAL` = 1.46% | ❌ | Set to **2%** through one constant `COIN_FEE_RATE = 0.02`, integer-cent math. `stripe.js:29` and `server.js:70937` set `MIN_WITHDRAW_TOKENS` = 10 → **15** (D8). |
| D5 marketplace 6% | `fees.js:8,16,75-77`: 4% + 1.46% = 5.46% | ❌ | `UNIVERSAL_FEE_RATE` 1.46% → **2%**, so 4% + 2% = **6%**. Update the frontend copy that shows 1.46% / 5.46% (`WithdrawFlow.tsx`, `TransferFlow.tsx`, `WalletCashOutPanel.tsx`, `BillingWorkbench.tsx`). |
| D5 transfers 2% | `fees.js:6` TRANSFER 1.46% (`fees.js:9` EMERGENT_TRANSFER 1.46%) | ❌ | Set to **2%**. |
| D5 royalties 2% | `fees.js:10` `ROYALTY_PAYOUT: 0`. `royalty-cascade.js:399,418` writes royalty rows "fee-free" | ❌ | Charge **2%** on each royalty payout: recipient gets `amount − round(amount × 2%)`, and the fee goes to `__PLATFORM__`. No marketplace fee. |
| D3 14-day hold | `withdrawals.js:23` `WITHDRAWAL_HOLD_HOURS = 48` | ❌ | 14 days (`EARNED_HOLD_DAYS = 14`). |
| R7 closed loop, live route (P0) | `server.js:70928-71000` registers `POST /api/economy/withdraw` **before** `registerEconomyEndpoints` (`server.js:73506`), so it wins. It checks only the **total** balance (`server.js:70944`) and never calls `requestWithdrawal`/`earnedWithdrawableBalance` (`withdrawals.js:89-131`). The frontend posts here (`WithdrawFlow.tsx:180`, `StripeConnectPanel.tsx:110`, `OverviewPanel.tsx:126`) | ❌ | Delete the inline handler (move its daily-cap check into `requestWithdrawal`). Re-check the earned balance in `processStripeWithdrawal` (`stripe.js:915-917` re-checks the total balance only) and `processWithdrawal` (`withdrawals.js:177`). |
| R7 separate balances (P0) | No pockets. "Earned" is derived (`withdrawals.js:58-87`) and not reduced by spending. Leak: earn 100 → spend 100 → buy 100 → withdraw 100 | ❌ | Two pockets, §5.4. Bought coin spent first (D9). |
| R7 legacy marketplace (P0) | `server.js:89928` `/api/economic/marketplace/buy` takes the **buyer `odId` from the body**. It credits the seller via `creditWallet` as `TRANSFER` (`server.js:90001`, `89626`), so legacy sales never count as earned | ❌ | Retire it (410) or route it to `executeMarketplacePurchase` with `req.user.id`, crediting the seller as `MARKETPLACE_PURCHASE`. |
| R7 alt-account wash | Same-account self-buy is blocked (`routes.js:276-278`, `transfer.js:235`) | ⚠️ | Connect KYC on payout, review flags (§5.10), 14-day hold. |
| D6 lens payments | Destination charge to the owner. `lib/stripe.js:115` `LENS_PLATFORM_FEE_RATE = 0`. `application_fee_amount` = Stripe fee only (`lib/stripe.js:143-151`) | ⚠️ | Retail/services/accounting: `application_fee_amount = stripeFee(price) + round(price × 2%)`. The payer pays exactly the price. Healthcare/government: payer pays exactly the price, with **no pass-through** and **no Concord fee** (locked); `application_fee_amount = stripeFee(price)` only (hard guard). |
| D4 no grants | See §5.9: admin mint, test credit (in production for test accounts), make-good, positive adjustments, world-event and quest mints, learning credits | ❌ | Remove or disable them. |
| R9 atomic mint (P0) | `stripe.js:377-415`: `executePurchase` commits, then `await netCashCents`, then a separate `mintCoins`. A mint failure is only audited and the event is still marked processed | ❌ | Read the balance transaction first, then write buyer credit, fee and treasury mint in one `db.transaction`. On failure return `ok:false` so Stripe retries. |
| R9 refunds/chargebacks | Fixed in #3157: `charge.refunded`, dispute clawback, won-dispute restore (`purchase-clawback.js`) | ✅ (notes) | Clawback rows and the treasury burn are separate transactions; merge them. Claw back from the purchased pocket first. Refund policy per D2 (§5.7). |
| R9 treasury drift on payouts (P0) | `treasury-reconciliation.js:185-188` subtracts the **gross** `WITHDRAWAL.amount`, but the payout burns only `wd.net` (`stripe.js:1032`) | ❌ | Subtract the net paid out. The fee coin stays circulating in `__PLATFORM__`. |
| R9 rounding | Floats rounded per step. `transfer.failed` uses `parseInt(ccAmount)` (`stripe.js:525`), which truncates | ⚠️ | Integer cents in new code. Fix `parseInt`. |
| Old: placeholder key | `lib/stripe.js:68-75` | ✅ | – |
| Old: Connect webhook | `lib/stripe.js:83-87`, refresh from Stripe | ✅ | `transfer.paid`/`transfer.failed` (`stripe.js:503-530`) are likely never sent for Connect transfers on current API versions. Verify in test mode. `_reverseFailedWithdrawal` would re-credit the gross with no treasury re-mint. |
| Old: mobile params | `mobile-checkout.js:52-64` passes `successUrl`, `cancelUrl`, `metadata.source`, but `createCheckoutSession` (`stripe.js:173`) drops them | ❌ | Accept and whitelist them (same origin; source enum). Move the JWT out of the query string. |
| Other: Stripe API version | `lib/stripe.js:164` sends `Stripe-Version: 2025-09-30.acacia`, which may be invalid | ⚠️ | Verify with one test-mode call and pin a valid version. |
| D10 dormancy | No dormancy tracking for coin | ❌ | §5.11. |

---

## 3. Formulas (integer cents)

```
CENTS_PER_COIN                   = 100
MIN_COIN_PURCHASE                = 5
MAX_COIN_PURCHASE_PER_DAY_CENTS  = 200_000
DEPOSIT_SERVICE_FEE_CENTS        = 10          // Concord's 10¢ per deposit (D1)
STRIPE_PCT = 0.029, STRIPE_FIXED = 30          // estimate; balance_transaction is truth
COIN_FEE_RATE                    = 0.02        // cash-out, transfers, royalties, coin leg of marketplace, lens (retail/services/accounting)
MARKETPLACE_FEE_RATE             = 0.04
LENS_PLATFORM_FEE_RATE           = 0.02        // retail, services, accounting; 0 for healthcare/government
EARNED_HOLD_DAYS                 = 14
REFUND_WINDOW_DAYS               = 14
MIN_WITHDRAW_COINS               = 15          // D8, locked
FEE_SPLIT                        = { TREASURY: 0.80, OPERATING: 0.10, PAYROLL: 0.10 }   // D12

stripeFee(c)   = min(c, round(c × 0.029) + 30)
total(coins)   = ceil_to_cent( (coins×100 + 10 + 30) / 0.971 )      // D1, locked
feeLine        = total − coins×100                                   // "Processing & service fee"
concordDeposit = total − stripeFee(total) − coins×100                // ≥ 10 (11 at 5 coin)
```
Implementation note: `ceil_to_cent` is the locked formula. For every coin amount from 5 to 2,000 it gives a total where `total − stripeFee(total) ≥ coins + 10`, so Concord never nets less than the 10¢. Do **not** use the old "smallest charge" walk-down from the reverted commit. It would price 5 coin at $5.56, which is not the locked $5.57.

Booking on `checkout.session.completed` (US card; `cashNet` = `balance_transaction.net`):
```
require session.payment_status == "paid" and session.amount_total == total(coins)
if card.country != "US": full refund, no credit, stop
buyer.purchased  += coins×100                    // TOKEN_PURCHASE, fee 0
__PLATFORM__     += cashNet − coins×100          // FEE, sourceType COIN_DEPOSIT_FEE (≥ 10)
treasury.usd     += cashNet
treasury.coins   += cashNet                      // coins == USD always
```
Payout of `A` earned coin (A ≥ minimum withdrawal):
```
require A ≥ MIN_WITHDRAW_COINS (15)
fee = round(A×100 × 0.02); net = A×100 − fee
user.earned −= A×100;  __PLATFORM__ += fee (FEE, sourceType WITHDRAWAL) → distributeFee
Connect transfer = net to the creator's account
treasury.usd −= net; treasury.coins −= net
Connect payout cost → __OPERATING__ (Concord absorbs it from the 2% fee)
```
Refund of an unspent purchase within 14 days (D2):
```
refund to card = coinCents                     // D2, locked 22:43 ET: full coin value; fee line kept
buyer.purchased −= coins×100
treasury burns coins×100 and usd = refund
Concord keeps the deposit fee line; Stripe keeps its processing cost on the original charge, so Concord's net on the deposit is lost
```

---

### 3.1 Fee split (D12), integer cents

```
fee_c      = collected fee in cents
treasury_c = round(fee_c × 0.80)
operating_c = round(fee_c × 0.10)
payroll_c  = fee_c − treasury_c − operating_c      // remainder: parts always sum to the fee
```
This is what `fee-split.js:128-131` already does. Examples: fee 2.00 → 1.60 / 0.20 / 0.20. Fee 0.30 (15-coin cash-out) → 0.24 / 0.03 / 0.03. Fee 0.15 → 0.12 / 0.02 / 0.01. The $150,000/year payroll cap still redirects overflow to treasury.

---

## 4. Worked examples

### 4.1 Coin purchases (US card, 2.9% + 30¢)

| Coins | Buyer pays (all-in) | Processing & service fee line | Stripe keeps | Concord nets on the deposit | Coin credited | Treasury entry |
|---|---|---|---|---|---|---|
| 5 | **$5.57** | $0.57 | $0.46 | **+$0.11** | 5.00 CC (purchased) | MINT +$5.11 coins / +$5.11 USD: buyer 5.00, `__PLATFORM__` 0.11 |
| 20 | **$21.01** | $1.01 | $0.91 | **+$0.10** | 20.00 CC | MINT +$20.10 / +$20.10: buyer 20.00, platform 0.10 |
| 100 | **$103.40** | $3.40 | $3.30 | **+$0.10** | 100.00 CC | MINT +$100.10 / +$100.10: buyer 100.00, platform 0.10 |
| 2,000 (daily cap) | $2,060.14 | $60.14 | $60.04 | +$0.10 | 2,000.00 CC | MINT +$2,000.10 / +$2,000.10 |

The 5-coin case nets 11¢ because `ceil_to_cent` rounds $5.5613 up to $5.57.

Today on `d04af5b998`: the buyer pays $5.00 / $20.00 / $100.00 and Stripe keeps $0.45 / $0.88 / $3.20, so cash is $4.55 / $19.12 / $96.80. The buyer is credited 4.93 / 19.71 / 98.54 CC, and 5 / 20 / 100 coins are minted against that smaller cash. That is under-backed by the Stripe fee, and the 1.46% is taken on the way in.

International cards (about +1.5%) would lose money at one price, for example 100 coin: Stripe $4.85 against a $3.40 fee line. That is why D7 blocks them at launch.

### 4.2 Refund of unspent bought coin within 14 days (D2, locked 22:43 ET)

The refund is the **full coin value**, and the deposit fee line is kept.

| Coins | Buyer paid | Fee line kept by Concord | Refund to card | Concord's net on that deposit after refund |
|---|---|---|---|---|
| 5 | $5.57 | $0.57 | **$5.00** | −$0.46 (Stripe keeps its $0.46) |
| 20 | $21.01 | $1.01 | **$20.00** | −$0.91 |
| 100 | $103.40 | $3.40 | **$100.00** | −$3.30 |

The buyer's purchased pocket loses the refunded coins. Concord's loss on a refunded deposit is Stripe's kept processing fee.

### 4.3 Creator cash-out of 100 earned CC at 2%

| Step | Value |
|---|---|
| Earned pocket debited (settled ≥ 14 days) | 100.00 CC |
| Cash-out fee 2% | **2.00 CC** → `__PLATFORM__` → split 80/10/10 = **1.60 treasury / 0.20 operating / 0.20 payroll** (payroll gets the remainder) |
| Connect transfer to creator | **$98.00** |
| Treasury | BURN 98.00 coins, −$98.00 USD. The 2.00 fee coin stays backed in `__PLATFORM__`. |
| Reconciliation | expected treasury **−$98.00** (net). Today it subtracts the gross 100.00 and reports false drift equal to the fee. |
| Stripe Connect cost (US list price, "platform handles pricing": 0.25% + 25¢ per payout, plus $2 per monthly active account) | about **$0.50** per payout (+$2/month per creator paid out). Concord keeps 2.00 − 0.50 = **$1.50** per 100-coin cash-out before the $2. |

**Minimum cash-out (D8, locked at 15 coin):** at 2%, the fee on a cash-out of `A` coin is `0.02 × A`, and one Connect payout costs about `0.25% × (0.98 × A) + $0.25`. Setting them equal gives `0.01755 × A = 0.25`, so the break-even is **about 14.25 coin** (matches the desk's estimate).

| Cash-out | Fee (2%) | Connect transfer | Payout cost (list) | Margin per payout (before $2/month) |
|---|---|---|---|---|
| 14 coin | $0.28 | $13.72 | $0.28 | $0.00 (break-even after cent rounding) |
| **15 coin (minimum)** | **$0.30** | **$14.70** | **$0.29** | **+$0.01** |
| 20 coin | $0.40 | $19.60 | $0.30 | +$0.10 |
| 100 coin | $2.00 | $98.00 | $0.50 | +$1.50 |

The $2 monthly active-account fee is per creator per month, not per payout, so it is not charged against a single cash-out. Verify the real Connect cost and pricing model in test mode.

### 4.4 Other fees at 2%

| Transaction | Amount | Fee | Recipient gets |
|---|---|---|---|
| Marketplace sale | 100.00 CC | 6.00 (4% + 2%) | seller 94.00, before royalties |
| Royalty payout | 10.00 CC | 0.20 (2%) | creator 9.80 |
| Transfer between users | 100.00 CC | 2.00 (2%) | recipient 98.00 |
| Lens payment, retail/services/accounting, $100 | $100.00 | application fee $5.20 = Stripe $3.20 + Concord 2% ($2.00) | owner $94.80 |
| Lens payment, healthcare/government, $100 | $100.00 | application fee $3.20 = Stripe cost only; no Concord fee, no buyer pass-through | payee $96.80 |

---

## 5. Required code changes (Claude; PRs cut from current `origin/main` `d04af5b998`)

### 5.1 Constants: new `server/economy/coin-policy.js`
`CENTS_PER_COIN=100`, `MIN_COIN_PURCHASE=5`, `MAX_COIN_PURCHASE_PER_DAY_CENTS=200000`, `DEPOSIT_SERVICE_FEE_CENTS=10`, `COIN_FEE_RATE=0.02`, `MARKETPLACE_FEE_RATE=0.04`, `LENS_PLATFORM_FEE_RATE=0.02` (healthcare/government 0), `EARNED_HOLD_DAYS=14`, `REFUND_WINDOW_DAYS=14`, `MIN_WITHDRAW_COINS=15`, `quoteCoinPurchase(coins)`. Remove `TOKENS_PER_USD` (`lib/stripe.js:31`, `stripe.js:26`, `mobile-checkout.js:20`). `FEES.TOKEN_PURCHASE = 0`. `FEES.ROYALTY_PAYOUT = 0.0146`.

### 5.2 Checkout (`stripe.js:173`)
- Validate the coin count as an integer: 5 ≤ coins, and the rolling 24h total ≤ $2,000.
- Line items: "N Concord Coin" and "Processing & service fee" (`feeLine`). No tax. Metadata: `concord_coin_cents`, `concord_fee_line_cents`, `concord_total_cents`, `quote_version`, `source`.
- Accept whitelisted `successUrl`/`cancelUrl` and `source` (fixes mobile).
- `GET /api/economy/coin-quote`. Web and mobile show the all-in price, the breakdown and "US-issued cards only" before payment. Presets start at 5.

### 5.3 Webhook mint (`stripe.js:366-425`)
- Check `payment_status`, `amount_total` and the card country (D7).
- Read `cashNet` before writing. Then in **one** transaction: buyer credit (coin cents, fee 0, purchased pocket), `__PLATFORM__` deposit revenue, treasury mint (`usd = coins = cashNet`), and the purchase record with the breakdown. Then `distributeFee`.
- On failure return `ok:false`. Never mark the event processed after a partial write.

### 5.4 Pockets: purchased vs earned (P0)
- Table `economy_pockets(user_id PK, purchased_cents, earned_cents, updated_at)`, updated by every balance writer in the same transaction through `applyPocketDelta`.
  - Credits: card purchase → purchased; peer transfer in → purchased; marketplace seller credit (net) → earned; royalty (net of 2%) → earned.
  - Spending: **purchased first, then earned** (D9).
  - Withdrawal: earned only, settled ≥ 14 days.
  - Clawback: purchased first, then earned, then debt.
- `earnedWithdrawableBalance` becomes `min(earned_cents − in-flight, earned settled ≥ 14 days)`.
- Invariant `purchased + earned == ledger balance`, checked in reconciliation. Backfill from the current derived earned amount, clamped to the balance.

### 5.5 Withdrawals
- Delete the inline `POST /api/economy/withdraw` at `server.js:70928-71000`. `routes.js:341` becomes live.
- The processing steps re-check the earned pocket.
- Fee 2% in integer cents, with `distributeFee` on the fee. Minimum cash-out 15 coin.
- Remove or replace the `transfer.paid`/`transfer.failed` handlers.
- Book Connect payout costs from `__OPERATING__`.

### 5.6 Reconciliation (`treasury-reconciliation.js`)
- Withdrawals counted at **net**.
- Deposit revenue counted from `COIN_DEPOSIT_FEE` rows.
- Add the pockets invariant.

### 5.7 Refunds and chargebacks
- User-requested refund: only unspent purchased coin from that purchase, within 14 days, to the original card. Refund = **full coin value**; the deposit fee line is kept (D2, locked). Afterwards, no refund except as required by law.
- Stripe dashboard refunds and chargebacks still claw back coin (already built). Merge the clawback and burn into one transaction.
- Chargeback costs (CB, locked 22:43 ET): claw back the disputing account's coin first (purchased pocket, then earned). Any coin the account no longer holds stays as its debt, as today. **Concord covers the remainder of the cash cost: both Stripe's kept processing fee on the original charge and the $15 dispute fee**, booked from `__OPERATING__` as a processing cost. The disputing account is never debited for those fees.
- Chargeback cost example: a lost dispute on a 100-coin purchase. Stripe withdraws $103.40 + $15.00 = $118.40. The account's 100 coin is clawed back. Concord bears $18.40 ($3.40 kept processing fee + $15.00 dispute fee). If the buyer had already spent the coin, the 100 coin stays as the buyer's debt, and Concord still bears only the $18.40.
- A dispute Concord wins: restore the clawed-back coin. Whatever dispute fee Stripe does not return is Concord's cost.
- A non-US card auto-refund (§2) is a full refund.

### 5.8 Lens payments (D6)
- `destinationChargeFields(accountId, priceCents, {purpose})`:
  - retail/services/accounting: `amount = price`, `application_fee_amount = stripeFee(price) + round(price × 0.02)`.
  - healthcare/government: `amount = price`, no payer fee, **no Concord fee** (locked); `application_fee_amount = stripeFee(price)`.
- Guard: a payer-side fee requested for healthcare or government throws.
- Pin a valid `Stripe-Version`.

### 5.9 No grants (D4): paths to remove or disable
| Path | Where | Action |
|---|---|---|
| Admin token mint | `server/economy/routes.js:122-187` `POST /api/economy/buy` (`adminOnly`, `executePurchase` + `mintCoins`, no cash) | Remove. It is also shadowed by the live `server.js:70768` Stripe route. |
| Test credit | `server/economy/wallet-clarity.js:172` `grantTestCredit`, routes `:257`, `:271`; UI `concord-frontend/components/wallet/TestCreditGrant.tsx` | `:129-133` allows it in production for accounts with role `test` or `is_test_account`. Restrict it to `NODE_ENV !== "production"` only, and hide the UI in production. |
| Admin make-good | `routes.js:878`, `reconciliation.js:436-470` (`MAKE_GOOD` credits the buyer with no cash) | Disable. A failed purchase is fixed by refunding through Stripe or by a Stripe-backed credit only. |
| Admin positive adjustment | `routes.js:901`, `reconciliation.js` `executeAdjustmentCorrection` (credit direction) | Disable positive (credit) adjustments. Keep negative corrections only with an audit trail. |
| World-event rewards | `server/lib/world-events.js:186` `mintCoins` | Pay in Sparks. This is Claude's `0d37f56d9b` change, as its own PR. |
| Contribution-quest rewards | `server/lib/contribution-quests.js:89` `mintCoins` | Pay in Sparks. Same separate PR. |
| Learning credits | `server/lib/education-economics.js:89`, `server/routes/learning.js:42` call `mintCoins(uid, amt, meta)` with positional args | Verify whether they credit anything (the signature is an object, so they may be inert). If they credit CC, switch them to Sparks or disable. |
| Real-estate wallet | `server/domains/real-estate.js:30` imports `economy/wallet.js` `mintCoins` | Verify which wallet that is. If it is CC, it must be backed or removed. |
| Already disabled | `server.js:71433` `/api/credits/earn` returns `credits_not_mintable` | Keep. |
Add a test that greps production route registration for any mint/credit path outside the Stripe webhook and earned-sale writers.

### 5.10 Anti-abuse
- Connect KYC before the first payout.
- Review flags: a seller whose earnings come mostly from recently card-funded buyers, the same device or IP on both sides, or a new seller with a large first payout.

### 5.11 Dormancy (D10)
- Track `last_activity_at` per wallet (any login, spend, earn, purchase or cash-out).
- Daily job writes `dormancy_log(user_id, balance_cents, purchased_cents, earned_cents, last_activity_at, state, state_at)`, with states `active → dormant → due_diligence → reported → remitted`.
- Admin report: balances by state and by owner state of residence.
- Dormant coin stays the owner's. **Never forfeit it to Concord.** Unspent balances are reported and remitted as unclaimed property under the applicable state law (NY Abandoned Property Law and others). Notice goes to the owner before reporting.
- Dormancy periods and thresholds are set by a lawyer/CPA.

### 5.12 Legacy paths
- `/api/economic/marketplace/buy` (`server.js:89928`): retire or fix (§2).
- `/api/economy/buy`: keep one definition.

---

## 6. Required tests (ES modules, `node:test` + `node:assert/strict`, in-memory better-sqlite3 + `runMigrations`, fake Stripe via `_setStripeClientForTest`). Each must fail on `d04af5b998` unless marked.

File `server/tests/economy/coin-money-spec.test.js` (planned, not written yet):
1. **P0 min $5**: 4 coins → `below_minimum_purchase`; 5 accepted. Web and mobile minimums = 5.
2. **P0 daily cap**: $2,000 accepted; a purchase that takes the rolling 24h total over $2,000 → `daily_purchase_cap`.
3. **D1 quote**: `quoteCoinPurchase(5|20|100)` totals **557 / 2101 / 10340**; fee line 57 / 101 / 340; `taxCents === 0`. For coins 5..2000, `total == ceil((coins×100 + 40)/0.971)` and `total − stripeFee(total) − coins×100 ≥ 10`.
4. **No % in**: the webhook for 5 CC credits exactly 5.00 CC, and no `FEE` row has `sourceType TOKEN_PURCHASE`.
5. **10¢ revenue**: after a 5/20/100 purchase, `__PLATFORM__` gains 0.11/0.10/0.10, the treasury coins and USD rise by the cash net, and coins == USD.
6. **Label**: the fee line is "Processing & service fee", and no user-facing string matches `/card fee|credit card|surcharge/i`.
7. **Same price any card**: debit vs credit funding gives an identical quote and booking.
8. **D7 US only**: a charge with `card.country = "CA"` → full refund issued, no coin credited, and the message "US-issued cards only". `US` → credited.
9. **P0 atomic mint**: `mintCoins` throws → webhook `ok:false`, buyer unchanged, event not processed; retry succeeds once.
10. **P0 closed loop, live route**: boot the real `server.js` routes. `POST /api/economy/withdraw` by a user with only purchased coin → `insufficient_earned_balance`.
11. **P0 pockets**: earn 100 → spend 100 → buy 100 → withdraw refused. Spending uses purchased first: bought 50 + earned 50, spend 30 → purchased 20, earned 50.
12. **Peer transfer never earned**.
13. **14-day hold**: earned coin at 13 days → not withdrawable; at 14 days → withdrawable.
14. **Payout math + P0 drift**: withdraw 100 earned → fee 2.00, transfer 9800¢, treasury −98.00/−98.00, reconciliation drift 0. Split 1.60 / 0.20 / 0.20.
15. **Royalties 2%**: a 10.00 royalty pays the recipient 9.80 and `__PLATFORM__` 0.20, with no 4% marketplace fee.
16. **Marketplace 6% and transfers 2%**: a 100.00 sale takes 6.00; a 100.00 transfer takes 2.00. (Fails today at 5.46% / 1.46%.)
17. **Refund D2 (locked: full coin value)**: refund an unspent 20-coin purchase on day 14 → Stripe refund 2000¢, purchased −20. On day 15 → refused. Spent coin → refused.
18. **Chargeback after spend**: debt recorded; earned untouched unless purchased is exhausted; spending blocked.
27. **Chargeback costs (locked)**: a lost dispute on a 100-coin purchase claws back 100 coin from the account and debits it nothing for Stripe's kept $3.40 or the $15 dispute fee; `__OPERATING__` bears $18.40, and the treasury cash falls by the cash Stripe actually withdrew.
28. **Refund amounts**: refunds of unspent 5 / 20 / 100 coin purchases return 500 / 2000 / 10000 cents.
19. **D6 lens**: retail/services/accounting `application_fee_amount == stripeFee(price) + round(price × 2%)`, `amount == price` ($100 → 520¢). Healthcare/government `amount == price` and `application_fee_amount == stripeFee(price)` ($100 → 320¢), and a payer fee or Concord fee request throws.
25. **Minimum cash-out 15**: 14.99 earned → `below_minimum_withdrawal`; 15 accepted. (Fails today at 10.)
26. **Split sums**: for every fee from 1¢ to 10,000¢, treasury + operating + payroll == fee exactly.
20. **D4 no grants**: admin mint, make-good and positive adjustment are refused in production. Test credit is refused in production even for `role = test`.
21. **P0 legacy buy**: `/api/economic/marketplace/buy` with a body `odId` of another user is refused or returns 410.
22. **Mobile params**: `source: "ios_app"` and a same-origin `successUrl` are honored; a foreign origin is refused.
23. **D10 dormancy**: an inactive wallet past the threshold appears in `dormancy_log` and the report; its balance is unchanged and nothing is credited to Concord.
24. **Rounding**: 1,000 random mixed operations → Σ balances == treasury coins, drift exactly 0.00.

---

## 7. Remaining items

No founder decisions are open. Two items are deferred, and neither needs a founder call on the money rules:

- **Connect cost check (deferred, engineering):** verify the real Stripe Connect payout cost and pricing model in test mode. The 15-coin minimum clears the list-price break-even of about 14.25 coin.
- **Dormancy periods (deferred, lawyer/CPA):** set the dormancy periods and notice rules per state.

---

## 8. Legal note (not legal advice; a lawyer must review before live keys)

1. **Closed-loop prepaid access.** Bought CC spendable only inside Concord is closed-loop prepaid access. FinCEN exempts closed-loop products up to **$2,000 per person per day**. D11 sets that cap. Bought coin must never be redeemable for cash, and the live withdraw route currently allows it (§2).
2. **Earned cash-outs.** Paying creators through **Stripe Connect** (Stripe holds the licensing and runs KYC) is the standard mitigation. A lawyer should confirm the federal and **NY Banking Law Art. 13-B** treatment. Wash trades through alt accounts must stay blocked.
3. **Visa/Mastercard surcharge rules.** A surcharge is an extra fee on credit cards that other tenders don't pay. It is capped (Visa 3% or cost), needs notice, and is never allowed on debit. Concord's "Processing & service fee" is the same for debit and credit and for every tender offered, is part of an all-in price shown up front, and does not depend on card type. It is labeled as processing and service, not as a card fee. Keep it that way. Adding a cheaper non-card tender later would change the analysis.
4. **NY GBL § 518.** It requires the total price including any surcharge to be posted in dollars and cents before payment. "5 CC: $5.57 total" before Buy satisfies that either way. Check other state rules before a nationwide launch.
5. **Sales tax.** No tax on the coin purchase. Tax on spend depends on the item and state; marketplace-facilitator rules may apply.
6. **Unclaimed property and gift-card law (D10).** Dormant balances are logged, reported and remitted per state law, never forfeited. The federal CARD Act and NY GBL § 396-i limit expiry and dormancy fees on gift cards.
7. **Apple.** The iOS external-purchase flow must follow Apple's current rules.
8. **Before live keys:** lawyer review of 1-6, Stripe approval of the business model, and network notice if any fee could be treated as a surcharge.
