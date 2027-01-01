/**
 * Telegram Channel — Bot API Wrapper
 *
 * Handles outbound messaging (alerts, brain responses, initiative messages)
 * and inbound webhook updates routed to the chat pipeline.
 *
 * Uses the native https module to avoid external dependencies.
 *
 * Env:
 *   TELEGRAM_BOT_TOKEN — Bot token from @BotFather
 *   TELEGRAM_API_BASE_URL — Optional Bot API base URL, including port
 *
 * Exports:
 *   sendMessage(chatId, text, opts)   — Send a text message
 *   handleIncoming(update)            — Process an inbound webhook update
 *   registerWebhook(url)              — Set the webhook URL with Telegram
 */

import http from "http";
import https from "https";
import crypto from "crypto";
import logger from "../logger.js";
import { isAirgapEnabled, airgapOfflineResult, AirgapOfflineError } from "../lib/airgap.js";

// ── Configuration ──────────────────────────────────────────────────────────

function botToken() {
  return process.env.TELEGRAM_BOT_TOKEN || "";
}

function telegramApiUrl(method) {
  const token = botToken();
  const configured = String(process.env.TELEGRAM_API_BASE_URL || "").trim();
  const base = configured || "https://api.telegram.org";
  let url;
  try {
    url = new URL(base);
  } catch {
    throw new Error("TELEGRAM_API_BASE_URL is not a valid URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("TELEGRAM_API_BASE_URL must use http or https");
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const loopback = hostname === "localhost" || hostname === "::1" || /^127(?:\.\d{1,3}){3}$/.test(hostname);
  if (url.protocol === "http:" && !loopback) {
    throw new Error("TELEGRAM_API_BASE_URL must use https outside loopback");
  }
  const basePath = url.pathname.replace(/\/+$/, "");
  const botPath = `/bot${token}`;
  url.pathname = basePath.endsWith(botPath) ? basePath : `${basePath}${botPath}`;
  url.pathname = `${url.pathname}/${method}`;
  return url;
}

// ── Internal HTTP helper ───────────────────────────────────────────────────

/**
 * Make a POST request to the Telegram Bot API.
 *
 * @param {string} method - Telegram API method (e.g., "sendMessage")
 * @param {object} body   - JSON-serializable request body
 * @returns {Promise<object>} Parsed API response
 */
function telegramAPI(method, body, { type = "application/json" } = {}) {
  if (isAirgapEnabled()) return Promise.reject(new AirgapOfflineError("telegram", "api.telegram.org"));
  return new Promise((resolve, reject) => {
    const payload = Buffer.isBuffer(body) ? body : JSON.stringify(body);
    let url;
    try {
      url = telegramApiUrl(method);
    } catch (err) {
      reject(err);
      return;
    }

    const options = {
      method: "POST",
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[|\]$/g, ""),
      port: url.port || undefined,
      auth: url.username
        ? `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`
        : undefined,
      path: `${url.pathname}${url.search}`,
      headers: {
        "Content-Type": type,
        "Content-Length": Buffer.byteLength(payload),
      },
      timeout: 15_000,
    };

    const transport = url.protocol === "http:" ? http : https;
    const req = transport.request(options, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        try {
          const text = Buffer.concat(chunks).toString("utf8");
          const json = JSON.parse(text);
          if (!json.ok) {
            logger.warn("telegram", `API error: ${method}`, {
              error_code: json.error_code,
              description: json.description,
            });
          }
          resolve(json);
        } catch (err) {
          reject(new Error(`Telegram API parse error: ${err.message}`));
        }
      });
    });

    req.on("error", (err) => reject(new Error(`Telegram API network error: ${err.message}`)));
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("Telegram API request timed out"));
    });

    req.write(payload);
    req.end();
  });
}

// ── Outbound ───────────────────────────────────────────────────────────────

/**
 * Send a text message to a Telegram chat.
 *
 * @param {string|number} chatId - Telegram chat ID
 * @param {string} text          - Message text (Markdown supported)
 * @param {object} [opts]
 * @param {string} [opts.parseMode="Markdown"] - Parse mode (Markdown|HTML|MarkdownV2)
 * @param {boolean} [opts.disableNotification=false]
 * @param {object} [opts.replyMarkup] - Inline keyboard or reply markup
 * @returns {Promise<object>} Telegram API response
 */
export async function sendMessage(chatId, text, opts = {}) {
  if (isAirgapEnabled()) return airgapOfflineResult("telegram");
  if (!botToken()) {
    logger.warn("telegram", "TELEGRAM_BOT_TOKEN not configured, skipping send");
    return { ok: false, error: "not_configured" };
  }

  if (!chatId || !text) {
    return { ok: false, error: "missing_chatId_or_text" };
  }

  const body = {
    chat_id: chatId,
    text: String(text).slice(0, 4096), // Telegram limit
    ...(opts.parseMode === null ? {} : { parse_mode: opts.parseMode || "Markdown" }),
  };

  if (opts.disableNotification) {
    body.disable_notification = true;
  }
  if (opts.replyMarkup) {
    body.reply_markup = opts.replyMarkup;
  }

  try {
    const result = await telegramAPI("sendMessage", body);
    logger.info("telegram", "Message sent", { chatId, ok: result.ok });
    return result;
  } catch (err) {
    logger.error("telegram", "sendMessage failed", { chatId, error: err.message });
    return { ok: false, error: err.message };
  }
}

/**
 * Stop a tapped button's spinner and take the buttons off its message, so it can't be pressed
 * twice. Neither matters enough to hold up the answer, so failures are left alone.
 */
export async function settleButtons(callbackId, { chatId = null, messageId = null } = {}) {
  if (isAirgapEnabled() || !botToken()) return;
  await Promise.allSettled([
    callbackId ? telegramAPI("answerCallbackQuery", { callback_query_id: callbackId }) : null,
    chatId && messageId ? telegramAPI("editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }) : null,
  ]);
}

/**
 * Send an alert-formatted message (bold header + body).
 *
 * @param {string|number} chatId
 * @param {string} title
 * @param {string} body
 * @returns {Promise<object>}
 */
export async function sendAlert(chatId, title, body) {
  const text = `*${escapeMarkdown(title)}*\n\n${escapeMarkdown(body)}`;
  return sendMessage(chatId, text);
}

/**
 * Send an initiative message (proactive outreach from the brain).
 *
 * @param {string|number} chatId
 * @param {object} initiative - Initiative object from the initiative engine
 * @returns {Promise<object>}
 */
export async function sendInitiativeMessage(chatId, initiative) {
  const priority = initiative.priority || "normal";
  const icon = priority === "urgent" ? "\u26a0\ufe0f" : priority === "high" ? "\u2757" : "\ud83d\udcac";
  const title = initiative.title || "Concord has something for you";
  const body = initiative.body || initiative.message || "";

  const text = `${icon} *${escapeMarkdown(title)}*\n\n${escapeMarkdown(body)}`;

  const replyMarkup = {
    inline_keyboard: [
      [
        { text: "Reply", callback_data: `initiative_respond_${initiative.id || "unknown"}` },
        { text: "Dismiss", callback_data: `initiative_dismiss_${initiative.id || "unknown"}` },
      ],
    ],
  };

  return sendMessage(chatId, text, { replyMarkup });
}

/**
 * Copy a message, with its photo or file, into another chat.
 *
 * @param {string|number} chatId     - Where the copy goes
 * @param {string|number} fromChatId - Chat the original is in
 * @param {number} messageId         - The original message
 * @returns {Promise<object>} Telegram API response
 */
export async function copyMessage(chatId, fromChatId, messageId) {
  if (isAirgapEnabled()) return airgapOfflineResult("telegram");
  if (!botToken()) return { ok: false, error: "not_configured" };
  try {
    return await telegramAPI("copyMessage", { chat_id: chatId, from_chat_id: fromChatId, message_id: messageId });
  } catch (err) {
    logger.error("telegram", "copyMessage failed", { chatId, error: err.message });
    return { ok: false, error: err.message };
  }
}

/**
 * Send a picture we hold into a chat.
 *
 * @param {string|number} chatId
 * @param {{ bytes: Buffer, mime: string }} photo
 * @returns {Promise<object>} Telegram API response
 */
export async function sendPhoto(chatId, { bytes, mime }) {
  if (isAirgapEnabled()) return airgapOfflineResult("telegram");
  if (!botToken()) return { ok: false, error: "not_configured" };
  const line = `concord${crypto.randomBytes(12).toString("hex")}`;
  const body = Buffer.concat([
    Buffer.from(`--${line}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n${chatId}\r\n--${line}\r\nContent-Disposition: form-data; name="photo"; filename="photo.${mime.split("/")[1]}"\r\nContent-Type: ${mime}\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${line}--\r\n`),
  ]);
  try {
    return await telegramAPI("sendPhoto", body, { type: `multipart/form-data; boundary=${line}` });
  } catch (err) {
    logger.error("telegram", "sendPhoto failed", { chatId, error: err.message });
    return { ok: false, error: err.message };
  }
}

// ── Inbound ────────────────────────────────────────────────────────────────

// Animations arrive as documents too, and places as locations, so order matters.
const MEDIA_KINDS = ["photo", "voice", "audio", "video", "video_note", "animation", "document", "sticker", "contact", "venue", "location", "poll", "dice", "story"];

/** What kind of file a message carries, or null. */
function mediaOf(msg) {
  const type = msg && MEDIA_KINDS.find((k) => msg[k]);
  if (!type) return null;
  const kind = { animation: "video", venue: "location", poll: "file", story: "file", document: "file", dice: "sticker" }[type] || type;
  const card = msg.contact;
  return {
    kind,
    ...(msg.media_group_id ? { album: String(msg.media_group_id) } : {}),
    ...(card ? { contact: { phone: String(card.phone_number || "").slice(0, 40), name: [card.first_name, card.last_name].filter(Boolean).join(" ").slice(0, 80), own: !!card.user_id && card.user_id === msg.from?.id } } : {}),
  };
}

/**
 * Handle an incoming Telegram webhook update.
 *
 * Extracts the user message (or callback query) and returns a normalized
 * payload suitable for routing through the chat pipeline.
 *
 * @param {object} update - Raw Telegram Update object
 * @returns {{ ok: boolean, chatId?: string|number, userId?: string, username?: string, text?: string, callbackData?: string, type: string }}
 */
export function handleIncoming(update) {
  if (!update) {
    return { ok: false, type: "empty" };
  }

  // Text message
  if (update.message?.text) {
    const msg = update.message;
    return {
      ok: true,
      type: "message",
      chatId: msg.chat.id,
      userId: String(msg.from.id),
      username: msg.from.username || null,
      firstName: msg.from.first_name || null,
      text: msg.text,
      messageId: msg.message_id,
      replyTo: msg.reply_to_message?.message_id || null,
      isGroup: msg.chat.type !== "private",
    };
  }

  // A photo, recording, file, contact card, place or sticker. Not `ok`, so only code that
  // knows how to handle a file picks it up.
  const media = mediaOf(update.message);
  if (media && update.message.from) {
    const msg = update.message;
    return {
      ok: false,
      type: "media",
      chatId: msg.chat.id,
      userId: String(msg.from.id),
      firstName: msg.from.first_name || null,
      text: msg.caption || "",
      messageId: msg.message_id,
      replyTo: msg.reply_to_message?.message_id || null,
      isGroup: msg.chat.type !== "private",
      media,
    };
  }

  // Callback query (inline keyboard button press)
  if (update.callback_query) {
    const cb = update.callback_query;
    return {
      ok: true,
      type: "callback",
      chatId: cb.message?.chat?.id || null,
      userId: String(cb.from.id),
      username: cb.from.username || null,
      callbackData: cb.data,
      callbackId: cb.id,
      messageId: cb.message?.message_id || null,
    };
  }

  // Edited message
  if (update.edited_message?.text) {
    const msg = update.edited_message;
    return {
      ok: true,
      type: "edited_message",
      chatId: msg.chat.id,
      userId: String(msg.from.id),
      firstName: msg.from.first_name || null,
      text: msg.text,
      messageId: msg.message_id,
      isGroup: msg.chat.type !== "private",
    };
  }

  return { ok: false, type: "unsupported" };
}

// ── Webhook Registration ───────────────────────────────────────────────────

/**
 * Register (or update) the Telegram webhook URL.
 *
 * @param {string} url - Public HTTPS URL for the webhook endpoint
 * @param {object} [opts]
 * @param {string[]} [opts.allowedUpdates] - Update types to receive
 * @param {string} [opts.secretToken]      - Secret for X-Telegram-Bot-Api-Secret-Token header
 * @returns {Promise<object>}
 */
export async function registerWebhook(url, opts = {}) {
  if (isAirgapEnabled()) return airgapOfflineResult("telegram");
  if (!botToken()) {
    logger.warn("telegram", "TELEGRAM_BOT_TOKEN not configured, cannot register webhook");
    return { ok: false, error: "not_configured" };
  }

  if (!url || !url.startsWith("https://")) {
    return { ok: false, error: "webhook_url_must_be_https" };
  }

  const body = {
    url,
    allowed_updates: opts.allowedUpdates || ["message", "callback_query", "edited_message"],
    drop_pending_updates: false,
  };

  if (opts.secretToken) {
    body.secret_token = opts.secretToken;
  }

  try {
    const result = await telegramAPI("setWebhook", body);
    logger.info("telegram", "Webhook registered", { url, ok: result.ok });
    return result;
  } catch (err) {
    logger.error("telegram", "registerWebhook failed", { url, error: err.message });
    return { ok: false, error: err.message };
  }
}

/**
 * Remove the current webhook (switch to polling mode).
 *
 * @returns {Promise<object>}
 */
export async function removeWebhook() {
  if (isAirgapEnabled()) return airgapOfflineResult("telegram");
  if (!botToken()) return { ok: false, error: "not_configured" };

  try {
    return await telegramAPI("deleteWebhook", { drop_pending_updates: false });
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Get current webhook info.
 *
 * @returns {Promise<object>}
 */
export async function getWebhookInfo() {
  if (isAirgapEnabled()) return airgapOfflineResult("telegram");
  if (!botToken()) return { ok: false, error: "not_configured" };

  try {
    return await telegramAPI("getWebhookInfo", {});
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * Escape special characters for Telegram Markdown.
 *
 * @param {string} text
 * @returns {string}
 */
function escapeMarkdown(text) {
  if (!text) return "";
  return String(text).replace(/([_*[\]()~`>#+\-=|{}.!])/g, "\\$1");
}

/**
 * Verify the X-Telegram-Bot-Api-Secret-Token header matches our secret.
 *
 * @param {string} headerValue - Value from the request header
 * @param {string} expectedSecret
 * @returns {boolean}
 */
export function verifyWebhookSecret(headerValue, expectedSecret) {
  if (!expectedSecret) return false; // No secret configured = fail closed
  if (!headerValue) return false;
  // Constant-time comparison
  try {
    const a = Buffer.from(String(headerValue));
    const b = Buffer.from(String(expectedSecret));
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Check whether the Telegram channel is configured.
 *
 * @returns {boolean}
 */
export function isConfigured() {
  if (isAirgapEnabled()) return false;
  return Boolean(botToken());
}
