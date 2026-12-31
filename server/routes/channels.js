// @env-config-ok: intentional external URL references
/**
 * Channel Routes — Express endpoints for messaging integration
 *
 * Webhook endpoints for Telegram, Discord, and SendGrid inbound parse,
 * plus user-facing settings and channel linking endpoints.
 *
 * Mounts under /api/channels via app.use("/api/channels", ...).
 */

import express from "express";
import { asyncHandler } from "../lib/async-handler.js";
import * as telegram from "../channels/telegram.js";
import * as discord from "../channels/discord.js";
import * as email from "../channels/email.js";
import {
  routeInbound,
  routeMessage,
  routeNotification,
  getUserPreferences,
  setUserPreferences,
  linkChannel,
  unlinkChannel,
  getChannelStatus,
  CHANNELS,
} from "../channels/index.js";
import logger from "../logger.js";
import { handlePairingStart, isPairingStartText, payloadContainsPairingCode, answerPairedBusinessMessage, unpairPairedIdentity, handleCustomerStart, isCustomerStartText, answerCustomerBusinessMessage } from "../lib/ops-provisioning.js";

/**
 * Create the channels router.
 *
 * @param {object} deps
 * @param {object} deps.STATE        - Server state
 * @param {function} [deps.requireAuth] - Auth middleware factory
 * @param {function} [deps.realtimeEmit] - WebSocket emit helper
 * @returns {express.Router}
 */
export default function createChannelsRouter({ STATE, requireAuth, realtimeEmit, opsDeps } = {}) {
  // Owner escalation alert over the same bot: only a telegram:<id>
  // paired identity is reachable here; anything else stays logged.
  const notifyEscalation = typeof opsDeps?.notifyEscalation === "function"
    ? opsDeps.notifyEscalation
    : async ({ business, question, owner_identity }) => {
      const match = /^telegram:(\d{1,20})$/.exec(String(owner_identity || ""));
      if (!match) return false;
      const text = `New customer question for ${business?.name || "your business"} needs your review:\n\n${String(question || "").slice(0, 500)}`;
      const sent = await telegram.sendMessage(match[1], text, { parseMode: null });
      return sent?.ok !== false;
    };
  const effectiveOpsDeps = { ...(opsDeps || {}), notifyEscalation };
  // Webhook update dedupe: a provider retry must not re-run gateway
  // spend or double-send replies. Bounded, oldest evicted.
  const seenUpdateIds = new Set();
  const router = express.Router();

  // Auth middleware for protected endpoints
  const auth = typeof requireAuth === "function"
    ? requireAuth()
    : (_req, _res, next) => next();

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // Webhook Endpoints (unauthenticated — verified by channel-specific secrets)
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  /**
   * POST /telegram/webhook
   *
   * Receives Telegram Bot API webhook updates.
   * Verifies the secret token header; production refuses updates when
   * TELEGRAM_WEBHOOK_SECRET is not configured.
   */
  // AUTH: webhook-secret — exact gate exemptions let this route verify
  // TELEGRAM_WEBHOOK_SECRET itself; neighbouring routes stay gated.
  // Exact gate exemptions let this route verify the webhook secret itself;
  // neighbouring routes stay gated.
  // AUTH: webhook-signature
  router.post("/telegram/webhook", asyncHandler(async (req, res) => {
    // Verify webhook secret if configured
    const secretToken = process.env.TELEGRAM_WEBHOOK_SECRET || "";
    if (!secretToken && process.env.NODE_ENV === "production") {
      logger.warn("channels", "Telegram webhook secret is not configured; refusing update");
      return res.status(503).json({ ok: false, error: "webhook_secret_not_configured" });
    }
    if (secretToken) {
      const headerSecret = req.headers["x-telegram-bot-api-secret-token"] || "";
      if (!telegram.verifyWebhookSecret(headerSecret, secretToken)) {
        logger.warn("channels", "Telegram webhook secret mismatch");
        return res.status(403).json({ ok: false, error: "forbidden" });
      }
    }

    const update = req.body;
    if (update?.update_id !== undefined && update?.update_id !== null) {
      const key = String(update.update_id);
      if (seenUpdateIds.has(key)) return res.json({ ok: true, handled: true, duplicate: true });
      seenUpdateIds.add(key);
      if (seenUpdateIds.size > 5000) seenUpdateIds.delete(seenUpdateIds.values().next().value);
    }
    if (!update) {
      return res.status(400).json({ ok: false, error: "empty_update" });
    }

    // Parse the incoming update
    const normalized = telegram.handleIncoming(update);
    const opsDb = STATE?.db || globalThis._concordDB;

    // Operator-provisioning pairing deep links (/start pair_<code>).
    // A pairing code is a credential: wherever it appears — embedded
    // in a sentence, a pasted deep link, a caption, group chat,
    // edited message, channel post, callback, inline query — it is
    // swallowed here and never routed into the chat pipeline. Only
    // the exact anchored /start form in a private chat redeems;
    // embedded forms never do. Redemption itself fails closed: it
    // requires a configured webhook secret (already verified above
    // when set; without one, updates are forgeable and must not bind
    // an identity) and a private chat.
    const rawText = normalized.text
      || update.channel_post?.text
      || update.edited_channel_post?.text
      || update.edited_message?.text
      || update.message?.text
      || update.callback_query?.data
      || "";
    const exactPairingStart = isPairingStartText(rawText)
      && normalized.type === "message" && isPairingStartText(normalized.text);
    const exactCustomerStart = isCustomerStartText(rawText)
      && normalized.type === "message" && !normalized.isGroup;
    if (payloadContainsPairingCode(update) && !exactCustomerStart) {
      if (!secretToken) {
        logger.warn("channels", "Pairing code received but TELEGRAM_WEBHOOK_SECRET is not configured; refusing to redeem");
        return res.json({ ok: true, handled: true, pairing: false, error: "webhook_secret_not_configured" });
      }
      if (!exactPairingStart) {
        if (normalized.type === "message" && normalized.chatId) {
          telegram.sendMessage(normalized.chatId,
            "Pairing codes only work as a private /start command sent on its own. Please send the code that way instead.")
            .catch((err) => {
              logger.error("channels", "Pairing embedded-code reply send failed", { error: err.message });
            });
        }
        return res.json({ ok: true, handled: true, pairing: false, error: "pairing_code_embedded" });
      }
      if (!(normalized.type === "message" && !normalized.isGroup)) {
        if (normalized.type === "message" && normalized.isGroup && normalized.chatId) {
          telegram.sendMessage(normalized.chatId,
            "Pairing codes only work in a private chat with this bot. Please send the code there instead.")
            .catch((err) => {
              logger.error("channels", "Pairing group reply send failed", { error: err.message });
            });
        }
        return res.json({ ok: true, handled: true, pairing: false, error: "pairing_requires_private_chat" });
      }
      if (!opsDb) {
        return res.json({ ok: true, handled: true, pairing: false, error: "pairing_unavailable" });
      }
      let pairing = null;
      try {
        pairing = handlePairingStart(opsDb, normalized.text, {
          redeemedBy: `telegram:${normalized.userId}`,
        });
      } catch (err) {
        logger.error("channels", "Pairing redeem failed", { error: err.message });
      }
      if (pairing) {
        const reply = pairing.ok
          ? `You're paired with ${pairing.slug || "your business"}. Messages you send here now go to its agent.`
          : "That pairing code is invalid or expired. Ask your setup contact for a fresh code.";
        telegram.sendMessage(normalized.chatId, reply).catch((err) => {
          logger.error("channels", "Pairing reply send failed", { error: err.message });
        });
        return res.json({ ok: true, handled: true, pairing: pairing.ok });
      }
      return res.json({ ok: true, handled: true, pairing: false, error: "pairing_unavailable" });
    }

    if (!normalized.ok) {
      // Acknowledge even unsupported update types (Telegram requires 200)
      return res.json({ ok: true, handled: false, type: normalized.type });
    }

    // Owner self-unpair: an exact private /unpair revokes the paired
    // binding for that identity. Same fail-closed rules as redeem —
    // verified webhook secret and a private chat, or nothing happens.
    if (secretToken && opsDb && normalized.type === "message" && !normalized.isGroup
      && /^\s*\/unpair(?:@[A-Za-z0-9_]+)?\s*$/.test(normalized.text || "")) {
      let unpaired = null;
      try {
        unpaired = unpairPairedIdentity(opsDb, `telegram:${normalized.userId}`);
      } catch (err) {
        logger.error("channels", "Pairing unpair failed", { error: err.message });
      }
      if (unpaired?.unpaired_bindings) {
        telegram.sendMessage(normalized.chatId,
          "You're unpaired. Messages here no longer go to the business agent; ask your setup contact for a fresh pairing code to reconnect.")
          .catch((err) => {
            logger.error("channels", "Unpair reply send failed", { error: err.message });
          });
      }
      return res.json({ ok: true, handled: true, unpaired: !!unpaired?.unpaired_bindings });
    }

    // Paired owner identity: private messages route to the paired
    // business agent instead of the generic chat pipeline. Requires
    // the verified webhook secret — a forgeable update must not be
    // able to speak as the paired owner.
    if (secretToken && opsDb && normalized.type === "message" && !normalized.isGroup
      && normalized.text && !normalized.text.trim().startsWith("/")) {
      let routed = null;
      try {
        routed = await answerPairedBusinessMessage(
          opsDb, `telegram:${normalized.userId}`, normalized.text, effectiveOpsDeps);
      } catch (err) {
        logger.error("channels", "Paired business routing failed", { error: err.message });
      }
      if (routed) {
        if (routed.answer) {
          telegram.sendMessage(normalized.chatId, routed.answer, { parseMode: null }).catch((err) => {
            logger.error("channels", "Paired business reply send failed", { error: err.message });
          });
        }
        return res.json({
          ok: true, handled: true, ops_agent: true,
          business_id: routed.business_id, escalated: !!routed.escalated,
        });
      }
    }

    // Customer entry: /start biz_<slug> binds this private identity
    // to that business's agent. Same fail-closed webhook-secret rule
    // as pairing — a forgeable update must not bind or speak as a
    // customer. Group chats never route.
    if (secretToken && opsDb && normalized.type === "message" && !normalized.isGroup
      && isCustomerStartText(normalized.text)) {
      let entered = null;
      try {
        entered = handleCustomerStart(opsDb, normalized.text, {
          customerId: `telegram:${normalized.userId}`,
        }, effectiveOpsDeps);
      } catch (err) {
        logger.error("channels", "Customer entry failed", { error: err.message });
      }
      if (entered) {
        if (entered.answer) {
          telegram.sendMessage(normalized.chatId, entered.answer, { parseMode: null }).catch((err) => {
            logger.error("channels", "Customer entry reply send failed", { error: err.message });
          });
        }
        return res.json({
          ok: true, handled: true, ops_customer: true,
          business_id: entered.business_id || null, entered: !!entered.ok,
        });
      }
    }

    // Routed customer identity: private messages answer through the
    // entered business's agent (paired-owner routing above wins when
    // an identity is both).
    if (secretToken && opsDb && normalized.type === "message" && !normalized.isGroup
      && normalized.text && !isCustomerStartText(normalized.text)
      && !isPairingStartText(normalized.text)) {
      let routed = null;
      try {
        routed = await answerCustomerBusinessMessage(
          opsDb, `telegram:${normalized.userId}`, normalized.text, effectiveOpsDeps);
      } catch (err) {
        logger.error("channels", "Customer business routing failed", { error: err.message });
      }
      if (routed) {
        if (routed.answer) {
          telegram.sendMessage(normalized.chatId, routed.answer, { parseMode: null }).catch((err) => {
            logger.error("channels", "Customer business reply send failed", { error: err.message });
          });
        }
        return res.json({
          ok: true, handled: true, ops_customer: true,
          business_id: routed.business_id, escalated: !!routed.escalated,
        });
      }
    }

    // Route to chat pipeline
    const routeResult = routeInbound(CHANNELS.TELEGRAM, normalized, STATE);

    // Send response back to user via Telegram if chat pipeline produced a route
    if (routeResult.ok && routeResult.route?.message) {
      // Fire-and-forget: send the response back asynchronously
      telegram.sendMessage(normalized.chatId, routeResult.route.message).catch((err) => {
        logger.error("channels", "Telegram response send failed", { error: err.message });
      });
    }

    // Emit WebSocket event for real-time UI updates.
    // DET-C batch 10 (2026-07-24, resolved): this broadcast (and its
    // Discord/email siblings below) previously had zero frontend
    // consumers — there was no channel-linking or inbound-message UI
    // anywhere in concord-frontend for the external Telegram/Discord/
    // email bridge. Fixed minimally-but-really: scoped to the recipient's
    // own `user:<id>` room (it was an unscoped global broadcast before,
    // which also leaked which userId got an external message to every
    // connected socket) and surfaced as a toast via
    // hooks/useChannelInboundToast.ts (mounted in AppShell alongside its
    // sibling useSocialNotificationToast). Full linking/inbox UI is still
    // out of scope for this fix — this closes the "broadcast into the
    // void" gap, not the whole feature.
    if (realtimeEmit && routeResult.ok && routeResult.userId) {
      realtimeEmit("channel:inbound", {
        channel: "telegram",
        userId: routeResult.userId,
        actionType: routeResult.route?.actionType,
      }, { userId: routeResult.userId });
    }

    // Telegram requires 200 OK acknowledgment
    res.json({ ok: true, handled: true });
  }));

  /**
   * POST /discord/interactions
   *
   * Receives Discord interaction events (slash commands, components).
   * Verifies the Ed25519 signature from Discord.
   */
  // AUTH: prod-write-mw — productionWriteAuthMiddleware (server.js:5808) enforces req.user for all writes in production
  router.post("/discord/interactions", asyncHandler(async (req, res) => {
    // Discord requires signature verification
    const signature = req.headers["x-signature-ed25519"] || "";
    const timestamp = req.headers["x-signature-timestamp"] || "";

    // Need raw body for signature verification
    // Express should have the raw body available if configured with express.json({ verify })
    const rawBody = req.rawBody || JSON.stringify(req.body);

    if (process.env.DISCORD_PUBLIC_KEY) {
      const isValid = discord.verifyInteractionSignature(rawBody, signature, timestamp);
      if (!isValid) {
        logger.warn("channels", "Discord interaction signature invalid");
        return res.status(401).json({ ok: false, error: "invalid_signature" });
      }
    }

    const interaction = req.body;
    if (!interaction) {
      return res.status(400).json({ ok: false, error: "empty_interaction" });
    }

    // Parse the interaction
    const normalized = discord.handleSlashCommand(interaction);

    // Ping — respond immediately
    if (normalized.type === "ping") {
      return res.json(normalized.response);
    }

    // Pairing codes are credentials on every channel: swallow, never
    // route into the chat pipeline. Redemption is Telegram-private only.
    if (payloadContainsPairingCode(interaction)) {
      return res.json({
        type: 4,
        data: {
          content: "Pairing codes only work as a private /start command to the Telegram bot. This message was not processed.",
          flags: 64,
        },
      });
    }

    // Send the immediate interaction response (deferred)
    if (normalized.response) {
      res.json(normalized.response);
    } else {
      res.json({ type: 5 }); // Deferred
    }

    // Process asynchronously after responding
    if (normalized.ok && normalized.text) {
      const routeResult = routeInbound(CHANNELS.DISCORD, normalized, STATE);

      // Send follow-up message with the result
      if (routeResult.ok && routeResult.route?.message && normalized.interactionToken) {
        discord.sendFollowup(normalized.interactionToken, routeResult.route.message).catch((err) => {
          logger.error("channels", "Discord followup failed", { error: err.message });
        });
      }

      if (realtimeEmit && routeResult.ok && routeResult.userId) {
        realtimeEmit("channel:inbound", {
          channel: "discord",
          userId: routeResult.userId,
          actionType: routeResult.route?.actionType,
        }, { userId: routeResult.userId });
      }
    }
  }));

  /**
   * POST /email/inbound
   *
   * Receives SendGrid Inbound Parse webhook payloads.
   * Expects multipart/form-data or JSON body.
   */
  // AUTH: prod-write-mw — productionWriteAuthMiddleware (server.js:5808) enforces req.user for all writes in production
  router.post("/email/inbound", asyncHandler(async (req, res) => {
    const payload = req.body;
    if (!payload) {
      return res.status(400).json({ ok: false, error: "empty_payload" });
    }

    // Pairing codes are credentials on every channel: swallow, never
    // route into the chat pipeline. Redemption is Telegram-private only.
    if (payloadContainsPairingCode(payload)) {
      return res.json({ ok: true, handled: true, pairing: false, error: "pairing_code_embedded" });
    }

    // Parse the inbound email
    const normalized = email.handleInboundEmail(payload);

    if (!normalized.ok) {
      logger.info("channels", "Inbound email rejected", { type: normalized.type, reason: normalized.reason });
      // SendGrid expects 200 to stop retries
      return res.json({ ok: true, handled: false, type: normalized.type });
    }

    // Route to chat pipeline
    const routeResult = routeInbound(CHANNELS.EMAIL, normalized, STATE);

    // Optionally reply by email
    if (routeResult.ok && routeResult.route?.message && normalized.from) {
      const subject = normalized.subject
        ? `Re: ${normalized.subject}`
        : "Reply from Concord";

      email.sendEmail(
        normalized.from,
        subject,
        `<p>${routeResult.route.message.replace(/\n/g, "<br>")}</p>`,
      ).catch((err) => {
        logger.error("channels", "Email reply failed", { error: err.message });
      });
    }

    if (realtimeEmit && routeResult.ok && routeResult.userId) {
      realtimeEmit("channel:inbound", {
        channel: "email",
        userId: routeResult.userId,
        actionType: routeResult.route?.actionType,
      }, { userId: routeResult.userId });
    }

    // SendGrid expects 200 OK
    res.json({ ok: true, handled: true });
  }));

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // User Settings (authenticated)
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  /**
   * GET /settings
   *
   * Get the authenticated user's channel preferences.
   */
  router.get("/settings", auth, asyncHandler(async (req, res) => {
    const userId = req.user?.id || req.user?.userId || "anonymous";
    const prefs = getUserPreferences(userId, STATE);
    const status = getChannelStatus();

    res.json({
      ok: true,
      userId,
      preferences: prefs,
      availableChannels: status,
    });
  }));

  /**
   * PUT /settings
   *
   * Update the authenticated user's channel preferences.
   *
   * Body: {
   *   preferredChannel: "telegram"|"discord"|"email"|"inApp",
   *   notifications: { alerts, initiatives, digests, quietHoursStart, quietHoursEnd }
   * }
   */
  router.put("/settings", auth, asyncHandler(async (req, res) => {
    const userId = req.user?.id || req.user?.userId;
    if (!userId) {
      return res.status(401).json({ ok: false, error: "authentication_required" });
    }

    const updates = req.body || {};

    try {
      const prefs = setUserPreferences(userId, updates, STATE);
      res.json({ ok: true, preferences: prefs });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  }));

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // Channel Linking (authenticated)
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  /**
   * POST /connect/telegram
   *
   * Link a Telegram account. User provides the chat ID obtained
   * from messaging the bot (e.g. via /start).
   *
   * Body: { chatId: string, username?: string }
   */
  router.post("/connect/telegram", auth, asyncHandler(async (req, res) => {
    const userId = req.user?.id || req.user?.userId;
    if (!userId) {
      return res.status(401).json({ ok: false, error: "authentication_required" });
    }

    const { chatId, username } = req.body || {};
    if (!chatId) {
      return res.status(400).json({ ok: false, error: "chatId_required" });
    }

    // Verify the chat exists by sending a verification message
    if (telegram.isConfigured()) {
      const verifyResult = await telegram.sendMessage(chatId, "Your Telegram account has been linked to Concord. You will now receive notifications here.");
      if (!verifyResult.ok) {
        return res.status(400).json({
          ok: false,
          error: "telegram_verification_failed",
          detail: "Could not send a message to this chat ID. Make sure you have started a conversation with the bot.",
        });
      }
    }

    const result = linkChannel(userId, CHANNELS.TELEGRAM, { chatId, username }, STATE);
    res.json(result);
  }));

  /**
   * POST /connect/discord
   *
   * Link a Discord account. User provides their Discord user ID
   * and/or a personal webhook URL.
   *
   * Body: { userId: string, username?: string, webhookUrl?: string }
   */
  router.post("/connect/discord", auth, asyncHandler(async (req, res) => {
    const userId = req.user?.id || req.user?.userId;
    if (!userId) {
      return res.status(401).json({ ok: false, error: "authentication_required" });
    }

    const { userId: discordUserId, username, webhookUrl } = req.body || {};
    if (!discordUserId && !webhookUrl) {
      return res.status(400).json({ ok: false, error: "discord_userId_or_webhookUrl_required" });
    }

    // Validate webhook URL format if provided
    if (webhookUrl && !webhookUrl.startsWith("https://discord.com/api/webhooks/")) {
      return res.status(400).json({ ok: false, error: "invalid_webhook_url" });
    }

    const result = linkChannel(userId, CHANNELS.DISCORD, {
      userId: discordUserId,
      username,
      webhookUrl,
    }, STATE);

    res.json(result);
  }));

  /**
   * POST /connect/email
   *
   * Link an email address for notifications.
   *
   * Body: { address: string }
   */
  router.post("/connect/email", auth, asyncHandler(async (req, res) => {
    const userId = req.user?.id || req.user?.userId;
    if (!userId) {
      return res.status(401).json({ ok: false, error: "authentication_required" });
    }

    const { address } = req.body || {};
    if (!address || !address.includes("@")) {
      return res.status(400).json({ ok: false, error: "valid_email_required" });
    }

    // Send a verification email
    if (email.isConfigured()) {
      await email.sendEmail(
        address,
        "Verify your email for Concord",
        `<p>Your email address has been linked to your Concord account for notifications.</p>
         <p>If you did not request this, you can safely ignore this email.</p>`,
      );
    }

    const result = linkChannel(userId, CHANNELS.EMAIL, {
      address,
      verified: false, // Full verification flow can be added later
    }, STATE);

    res.json(result);
  }));

  /**
   * DELETE /connect/:channel
   *
   * Unlink a channel from the user's account.
   */
  router.delete("/connect/:channel", auth, asyncHandler(async (req, res) => {
    const userId = req.user?.id || req.user?.userId;
    if (!userId) {
      return res.status(401).json({ ok: false, error: "authentication_required" });
    }

    const channel = req.params.channel;
    if (!["telegram", "discord", "email"].includes(channel)) {
      return res.status(400).json({ ok: false, error: "invalid_channel" });
    }

    const result = unlinkChannel(userId, channel, STATE);
    res.json(result);
  }));

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // Admin / Status
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  /**
   * GET /status
   *
   * Get the configuration status of all channels.
   */
  router.get("/status", asyncHandler(async (_req, res) => {
    res.json({
      ok: true,
      channels: getChannelStatus(),
    });
  }));

  /**
   * POST /telegram/register-webhook
   *
   * Register the Telegram webhook URL (admin action).
   *
   * Body: { url: string, secretToken?: string }
   */
  router.post("/telegram/register-webhook", auth, asyncHandler(async (req, res) => {
    const { url, secretToken } = req.body || {};
    if (!url) {
      return res.status(400).json({ ok: false, error: "url_required" });
    }

    const result = await telegram.registerWebhook(url, { secretToken });
    res.json(result);
  }));

  /**
   * POST /send
   *
   * Send a message to a user through their preferred channel (admin/system use).
   *
   * Body: { userId: string, message: string, channel?: string }
   */
  router.post("/send", auth, asyncHandler(async (req, res) => {
    const { userId, message, channel } = req.body || {};
    if (!userId || !message) {
      return res.status(400).json({ ok: false, error: "userId_and_message_required" });
    }

    const result = await routeMessage(userId, message, channel, STATE);
    res.json(result);
  }));

  /**
   * POST /notify
   *
   * Send a notification to a user (admin/system use).
   *
   * Body: { userId: string, event: string, data: object }
   */
  router.post("/notify", auth, asyncHandler(async (req, res) => {
    const { userId, event, data } = req.body || {};
    if (!userId || !event) {
      return res.status(400).json({ ok: false, error: "userId_and_event_required" });
    }

    const result = await routeNotification(userId, event, data || {}, STATE);
    res.json(result);
  }));

  return router;
}
