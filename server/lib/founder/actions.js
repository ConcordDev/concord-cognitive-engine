// What the founder can change. Each action has two halves:
//   plan(ctx, input)  works out what would happen and says it in `lines`. Changes nothing.
//   run(ctx, input)   does it. Only asks.js calls this, after a Touch ID.
// plan() runs again right before run(), and the lines must come out the same, so they hold
// plain facts and never the time of day.
import crypto from "node:crypto";
import { linkOperatorAccount, settleWaitingSales } from "../../economy/operator-sales.js";
import { blankSensitive } from "../ops-safe-text.js";
import { localNow, sayShort } from "../ops-days.js";
import { nameOf, ownerOf } from "../ops-escalations.js";
import { deliver } from "../ops-outbox.js";
import { answerCustomer } from "../ops-owner-inbox.js";
import { clearPaymentOverride, createOperatorKey, ensureOpsSchema, issueOwnerLink, listOperatorKeys, publicBusiness, revokeOperatorKey, setPaymentOverride } from "../ops-provisioning.js";
import { describeCharge, forgetMoney, usd, zone } from "./money.js";
import { shares } from "./records.js";
import { hashOf } from "./touch.js";

const no = (error, message) => ({ ok: false, error, message });
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const text = (v, max) => String(v ?? "").trim().slice(0, max);

const operatorId = (v) => { const s = text(v, 65).toLowerCase(); return /^[a-z0-9_-]{1,64}$/.test(s) ? s : null; };
/** Operators made before this screen may have capitals in their names, so what exists is found as it was written. */
const known = (db, v) => {
  const s = text(v, 129);
  return db.prepare("SELECT 1 FROM ops_operator_keys WHERE operator_id = @s UNION ALL SELECT 1 FROM ops_businesses WHERE operator_id = @s LIMIT 1").get({ s }) ? s : null;
};
const openKeys = (db, id) => listOperatorKeys(db).filter((k) => k.operator_id === id && !k.revoked_at).length;
const clientsOf = (db, id) => db.prepare("SELECT COUNT(*) AS n FROM ops_businesses WHERE operator_id = ?").get(id).n;
const shareOf = (db, id) => shares(db).find((r) => r.operator_id === id);
const businessOf = (db, id) => { ensureOpsSchema(db); return db.prepare("SELECT * FROM ops_businesses WHERE business_id = ?").get(text(id, 64)) || null; };

/** The Concord account that gets an operator's share. */
function account(db, username) {
  const name = text(username, 80).replace(/^@/, "");
  const user = name && db.prepare("SELECT id, username FROM users WHERE username = ? AND COALESCE(is_active, 1) != 0").get(name);
  return user || null;
}
const ACCOUNT_LINE = (u) => `Their share of each sale goes to the Concord account @${u}.`;

export const ACTIONS = {
  operator_add: {
    async plan({ db }, input) {
      const operator = operatorId(input.operator);
      if (!operator) return no("bad_name", "Give them a short name with letters and numbers only, like kay.");
      ensureOpsSchema(db);
      const label = text(input.label, 120).replace(/[^\p{L}\p{N} .,'’()&-]/gu, "");
      const username = text(input.username, 80).replace(/^@/, "");
      const user = username ? account(db, username) : null;
      if (username && !user) return no("no_account", `There's no Concord account named @${username}. They need to sign up first.`);
      const taken = user && db.prepare("SELECT operator_id FROM ops_operator_accounts WHERE user_id = ?").get(user.id);
      if (taken && taken.operator_id !== operator) return no("account_taken", `@${user.username} already gets ${taken.operator_id}'s share.`);
      const has = openKeys(db, operator);
      return {
        ok: true, input: { operator, label, username: user?.username || "" }, title: `Give ${label || operator} an operator key`, button: "Make the key",
        lines: [
          "They can add clients, set up agents and make checkout links. They only ever see their own clients.",
          has ? `${operator} already has ${many(has, "working key")}. This adds another.` : "You'll see the key once. Send it to them privately.",
          ...(user ? [ACCOUNT_LINE(user.username)] : []),
        ],
      };
    },
    async run({ db, userId }, { operator, label, username }) {
      const made = db.transaction(() => {
        const key = createOperatorKey(db, { operatorId: operator, label });
        if (!key.ok) return key;
        if (username) {
          const linked = linkOperatorAccount(db, { operatorId: operator, userId: account(db, username)?.id, by: userId });
          if (!linked.ok) throw new Error(linked.error);
        }
        return key;
      })();
      if (!made.ok) return no(made.error, "The key wasn't made.");
      return { ok: true, message: `${label || operator} has a new operator key.`, shown: { kind: "key", value: made.key, note: "This is the only time you'll see it." } };
    },
  },

  operator_remove: {
    async plan({ db }, input) {
      ensureOpsSchema(db);
      const operator = known(db, input.operator);
      const keys = operator && openKeys(db, operator);
      if (!keys) return no("no_access", "They have no working key, so there's nothing to turn off.");
      const n = clientsOf(db, operator), m = shareOf(db, operator), owed = Math.max(0, (m?.owed || 0) - (m?.sent || 0));
      return {
        ok: true, input: { operator }, title: `Turn off ${operator}'s access`, button: "Turn off access",
        lines: [
          `${keys === 1 ? "Their key stops" : `All ${keys} of their keys stop`} working at once. To let them back in, you make a new one.`,
          n ? `Their ${many(n, "client")} ${n === 1 ? "keeps" : "keep"} working.` : "They have no clients.",
          ...(owed ? [`You still owe them ${usd(owed)}. This doesn't change that.`] : []),
        ],
      };
    },
    async run({ db }, { operator }) {
      const { revoked } = revokeOperatorKey(db, { operatorId: operator });
      return { ok: true, message: `${operator}'s access is off. ${many(revoked, "key")} stopped working.` };
    },
  },

  operator_account: {
    async plan({ db }, input) {
      ensureOpsSchema(db);
      const operator = known(db, input.operator);
      if (!operator) return no("unknown_operator", "There's no operator by that name.");
      const user = account(db, input.username);
      if (!user) return no("no_account", "There's no Concord account by that name. They need to sign up first.");
      shares(db); // makes sure the tables are there
      const taken = db.prepare("SELECT operator_id FROM ops_operator_accounts WHERE user_id = ?").get(user.id);
      if (taken) return taken.operator_id === operator ? no("same_account", `@${user.username} already gets ${operator}'s share.`) : no("account_taken", `@${user.username} already gets ${taken.operator_id}'s share.`);
      const now = db.prepare("SELECT u.username FROM ops_operator_accounts o JOIN users u ON u.id = o.user_id WHERE o.operator_id = ?").get(operator);
      return {
        ok: true, input: { operator, username: user.username }, title: `Choose where ${operator} gets paid`, button: "Use this account",
        lines: [ACCOUNT_LINE(user.username), ...(now ? [`Until now it went to @${now.username}. What was already sent stays there.`] : [])],
      };
    },
    async run({ db, userId }, { operator, username }) {
      const done = linkOperatorAccount(db, { operatorId: operator, userId: account(db, username)?.id, by: userId });
      return done.ok ? { ok: true, message: `${operator}'s share now goes to @${username}.` } : no(done.error, "The account wasn't changed.");
    },
  },

  operators_pay: {
    unsure: "I don't know if every share was sent. Trying again is safe: a share is never sent twice.",
    async plan({ db, live, stripe }) {
      if (!live) return no("payments_off", "Payments are switched off, so nothing can be sent.");
      if (!(await stripe())) return no("stripe_off", "Stripe isn't connected on the server.");
      const ready = new Set(db.prepare("SELECT o.operator_id FROM ops_operator_accounts o JOIN stripe_connected_accounts s ON s.user_id = o.user_id WHERE s.onboarding_complete = 1").all().map((r) => r.operator_id));
      const owed = shares(db).filter((r) => r.owed > r.sent).map((r) => ({ id: r.operator_id, cents: r.owed - r.sent }));
      const now = owed.filter((r) => ready.has(r.id)), later = owed.filter((r) => !ready.has(r.id));
      if (!now.length) return no("nobody_ready", later.length ? "The operators you owe haven't finished their payout sign-up yet." : "Every operator has been sent their share.");
      return {
        ok: true, input: {}, title: `Send operators ${usd(now.reduce((s, r) => s + r.cents, 0))}`, button: "Send it",
        lines: [...now.map((r) => `${r.id} gets ${usd(r.cents)}.`), ...later.map((r) => `${r.id}'s ${usd(r.cents)} waits until they finish their payout sign-up.`)],
      };
    },
    async run({ db, stripe }) {
      const r = await settleWaitingSales(db, await stripe());
      forgetMoney(db);
      if (r.failed) return no("some_failed", `${many(r.settled, "sale was", "sales were")} paid out and ${r.failed} didn't go through. Trying again is safe: a share is never sent twice.`);
      return { ok: true, message: `Sent the shares for ${many(r.settled, "sale")}.` };
    },
  },

  client_on: {
    async plan({ db }, input) {
      const b = businessOf(db, input.business);
      if (!b) return no("unknown_client", "There's no such client.");
      if (b.payment_status === "paid" || b.payment_override_by) return no("already_on", `${b.name} is already on.`);
      return {
        ok: true, input: { business: b.business_id }, title: `Turn on ${b.name}`, button: "Turn on",
        lines: ["They haven't paid through Concord. This turns their agent on anyway.", "Customers can message it, and the owner's link can be made.", `It doesn't count as a sale, so ${b.operator_id} gets no share from it.`],
      };
    },
    async run({ db, userId }, { business }) {
      const done = setPaymentOverride(db, business, { by: `founder:${userId}`, role: "owner" });
      return done.ok ? { ok: true, message: `${businessOf(db, business).name} is on.`, undo: { action: "client_off", input: { business } } } : no(done.error, "They weren't turned on.");
    },
  },

  client_off: {
    async plan({ db }, input) {
      const b = businessOf(db, input.business);
      if (!b) return no("unknown_client", "There's no such client.");
      if (!b.payment_override_by) return no("not_turned_on", b.payment_status === "paid" ? `${b.name} is on because they paid. To end that, refund the payment.` : `${b.name} is already off.`);
      const paid = b.payment_status === "paid";
      return {
        ok: true, input: { business: b.business_id }, title: `Take back turning on ${b.name}`, button: paid ? "Take it back" : "Turn off",
        lines: [paid ? "They've paid since, so their agent stays on." : "Their agent stops answering customers, and the owner can't use it. Nothing is deleted."],
      };
    },
    async run({ db, userId }, { business }) {
      const done = clearPaymentOverride(db, business, { by: userId });
      const b = businessOf(db, business);
      return done.ok ? { ok: true, message: b.payment_status === "paid" ? `${b.name} is on because they paid.` : `${b.name} is off.`, undo: { action: "client_on", input: { business } } } : no(done.error, "Nothing was changed.");
    },
  },

  client_link: {
    async plan({ db }, input) {
      const b = businessOf(db, input.business);
      if (!b) return no("unknown_client", "There's no such client.");
      if (b.payment_status !== "paid" && !b.payment_override_by) return no("not_paid", `${b.name} hasn't paid. Turn them on first.`);
      const owner = ownerOf(db, b.business_id);
      return {
        ok: true, input: { business: b.business_id }, title: `Make the owner's link for ${b.name}`, button: "Make the link",
        lines: ["Whoever opens it first becomes the owner of this agent. Send it only to them.", "It works once and lasts 24 hours. Any earlier link stops working.", ...(owner ? ["An owner is connected now. Using the link replaces them."] : [])],
      };
    },
    async run({ db, userId }, { business }) {
      const made = issueOwnerLink(db, business, { by: userId });
      if (!made.ok) return no(made.error, made.error === "bot_name_not_set" ? "The client bot's name isn't set on the server yet, so there's no link to make." : "The link wasn't made.");
      return { ok: true, message: `Made an owner's link for ${businessOf(db, business).name}.`, shown: { kind: "link", value: made.deep_link, note: "It works once and lasts 24 hours." } };
    },
  },

  question_answer: {
    unsure: "I don't know if that reached them. Look at the question again before you resend.",
    async plan({ db }, input) {
      ensureOpsSchema(db);
      const row = db.prepare("SELECT * FROM ops_escalations WHERE id = ? AND customer_id IS NOT NULL").get(text(input.question, 64));
      if (!row) return no("unknown_question", "That question isn't there any more.");
      if (row.status !== "open") return no("already_closed", "Someone already answered or closed this one.");
      const words = blankSensitive(text(input.text, 2000)).text;
      if (!words) return no("empty", "Write an answer first.");
      const b = businessOf(db, row.business_id), customer = db.prepare("SELECT * FROM ops_customers WHERE customer_id = ?").get(row.customer_id);
      if (!b || !customer) return no("unknown_question", "That question isn't there any more.");
      const owner = ownerOf(db, b.business_id);
      return {
        ok: true, input: { question: row.id, text: words }, title: `Answer ${nameOf(customer)} for ${b.name}`, button: "Send it",
        lines: [`They asked: “${row.question}”`, `You're sending: “${words}”`, `It goes out under ${b.name}'s name.${owner ? " The owner is told what you said." : ""}`],
      };
    },
    async run({ db, desk }, { question, text: words }) {
      const row = db.prepare("SELECT * FROM ops_escalations WHERE id = ?").get(question);
      const b = businessOf(db, row.business_id);
      const r = await answerCustomer(db, row, publicBusiness(b), { text: words }, desk());
      if (!r.ok) return no("not_sent", r.said);
      const owner = ownerOf(db, b.business_id);
      // The customer has their answer either way; the outbox keeps trying the owner.
      if (owner) await deliver(db, { business_id: b.business_id, to: owner, payload: { text: `Concord answered number ${row.ref} for you: “${words.slice(0, 1500)}”` } }, desk()).catch(() => {});
      return { ok: true, message: r.said };
    },
  },

  refund: {
    unsure: "I don't know if the refund went through. Check this payment in Stripe before you try again.",
    async plan({ db, stripe }, input) {
      const client = await stripe();
      if (!client) return no("stripe_off", "Stripe isn't connected on the server.");
      const id = text(input.charge, 80);
      if (!/^(?:ch|py)_[A-Za-z0-9_]+$/.test(id)) return no("unknown_payment", "That isn't a payment I know.");
      let c;
      try { c = await client.charges.retrieve(id); } catch (err) {
        return err?.code === "resource_missing" ? no("unknown_payment", "Stripe has no such payment.") : no("stripe_unreachable", "Stripe didn't answer. Try again in a minute.");
      }
      if (c.status !== "succeeded" || c.captured === false) return no("not_paid", "That payment never went through, so there's nothing to refund.");
      if (c.disputed) return no("disputed", "The customer's bank is already looking at this payment. Answer the dispute in Stripe instead.");
      const left = c.amount - (c.amount_refunded || 0);
      if (left <= 0) return no("already_refunded", "That payment was already refunded in full.");
      const cents = input.cents === undefined || input.cents === null || input.cents === "" ? left : Number(input.cents);
      if (!Number.isSafeInteger(cents) || cents < 1) return no("bad_amount", "Enter an amount in dollars and cents.");
      if (cents > left) return no("too_much", `Only ${usd(left, c.currency)} of this payment is left to refund.`);
      const { who, what, operator } = describeCharge(db, c), tz = zone(input.tz);
      return {
        ok: true, input: { charge: c.id, cents, tz }, title: `Refund ${who} ${usd(cents, c.currency)}`, button: "Refund",
        lines: [
          `${what}, paid ${sayShort(localNow(tz, c.created * 1000).day)}. ${cents === left ? "This is everything that's left of it." : `${usd(left - cents, c.currency)} of it stays paid.`}`,
          "It goes back to the card or bank they paid with. Stripe keeps its fee. It can't be undone.",
          ...(operator ? [`${operator}'s share of it is taken back too.`] : c.transfer ? ["The seller's part is taken back from them too."] : []),
        ],
      };
    },
    async run({ db, stripe, askId, log }, { charge, cents }) {
      const client = await stripe();
      let r;
      try { r = await client.refunds.create({ charge, amount: cents, metadata: { founder_ask: askId } }, { idempotencyKey: `founder:${askId}` }); } catch (err) {
        forgetMoney(db);
        // Only a clear no from Stripe means nothing happened.
        if (["StripeInvalidRequestError", "StripeCardError", "StripePermissionError", "StripeAuthenticationError"].includes(err?.type)) return no("refused", `Stripe refused: ${text(err.message, 200)}`);
        log?.("error", "founder_refund_unsure", { charge, error: err?.message });
        return no("unsure", ACTIONS.refund.unsure);
      }
      forgetMoney(db);
      if (r.status === "failed" || r.status === "canceled") return no("refused", "Stripe couldn't send the refund. The customer wasn't paid back.");
      return { ok: true, message: `${usd(cents, r.currency || "usd")} is on its way back.${r.status === "succeeded" ? " Banks usually take 5 to 10 days to show it." : " Stripe is still working on it."}` };
    },
  },

  device_add: {
    async plan() {
      return { ok: true, input: {}, title: "Let another device approve", button: "Allow one more device", lines: ["It will be able to approve everything on these screens, refunds and access included.", "You get a code to type on it. The code works once and lasts five minutes."] };
    },
    async run({ db, askId }) {
      const code = String(crypto.randomInt(0, 1e8)).padStart(8, "0");
      db.prepare("UPDATE founder_asks SET input_json = ? WHERE ask_id = ?").run(JSON.stringify({ code: hashOf(code) }), askId);
      return { ok: true, message: "Made a code for one more device.", shown: { kind: "code", value: `${code.slice(0, 4)} ${code.slice(4)}`, note: "Type it on the other device within five minutes." } };
    },
  },

  device_remove: {
    async plan({ db, userId }, input) {
      const rows = db.prepare("SELECT device_id, name FROM founder_devices WHERE user_id = ?").all(userId);
      const d = rows.find((r) => r.device_id === text(input.device, 2048));
      if (!d) return no("unknown_device", "That device isn't on the list.");
      return {
        ok: true, input: { device: d.device_id }, title: `Stop ${d.name} from approving`, button: "Remove device",
        lines: [rows.length > 1 ? "Your other devices keep working." : "It's the only one. To approve anything after this, you set up Touch ID again with your password and two-step code."],
      };
    },
    async run({ db, userId }, { device }) {
      const gone = db.prepare("DELETE FROM founder_devices WHERE device_id = ? AND user_id = ?").run(device, userId).changes;
      return gone ? { ok: true, message: "That device can't approve anything now." } : no("unknown_device", "That device isn't on the list.");
    },
  },
};
