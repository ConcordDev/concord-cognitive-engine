import crypto from "crypto";

function userScope(req) {
  return String(
    req.actor?.userId
    || req.actor?.id
    || req.user?.id
    || req.user?.userId
    || "anonymous"
  );
}

function requestHash(req) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(req.body ?? null))
    .digest("hex");
}

export function createHttpIdempotencyMiddleware({ getDb }) {
  return function httpIdempotencyMiddleware(req, res, next) {
    if (req.method === "GET" || req.method === "HEAD") return next();

    const header = req.headers?.["idempotency-key"];
    const key = Array.isArray(header) ? header[0] : header;
    if (!key) return next();

    const db = getDb();
    if (!db?.prepare) return next();

    const scope = userScope(req);
    const method = String(req.method || "POST").toUpperCase();
    const requestPath = String(req.originalUrl || req.path || "");
    const hash = requestHash(req);
    let existing;

    try {
      db.prepare(`
        INSERT INTO http_idempotency_keys (
          user_scope, idempotency_key, method, request_path, request_hash
        ) VALUES (?, ?, ?, ?, ?)
      `).run(scope, String(key), method, requestPath, hash);
    } catch (error) {
      if (error?.code !== "SQLITE_CONSTRAINT_PRIMARYKEY"
          && error?.code !== "SQLITE_CONSTRAINT_UNIQUE") {
        return res.status(500).json({ ok: false, error: "idempotency_storage_unavailable" });
      }
      existing = db.prepare(`
        SELECT method, request_path, request_hash, status, response_status, response_json
        FROM http_idempotency_keys
        WHERE user_scope = ? AND idempotency_key = ?
      `).get(scope, String(key));
    }

    if (existing) {
      if (existing.method !== method
          || existing.request_path !== requestPath
          || existing.request_hash !== hash) {
        return res.status(409).json({ ok: false, error: "idempotency_key_conflict" });
      }
      if (existing.status === "pending") {
        return res.status(409).json({ ok: false, error: "idempotency_in_progress" });
      }

      res.setHeader("X-Idempotent-Replayed", "true");
      const body = existing.response_json === null
        ? undefined
        : JSON.parse(existing.response_json);
      res.status(existing.response_status ?? 200);
      return body === undefined ? res.end() : res.json(body);
    }

    let responseStored = false;
    const persistResponse = (body) => {
      if (responseStored) return;
      responseStored = true;
      try {
        db.prepare(`
          UPDATE http_idempotency_keys
          SET status = 'completed',
              response_status = ?,
              response_json = ?,
              completed_at = datetime('now')
          WHERE user_scope = ? AND idempotency_key = ?
        `).run(
          res.statusCode,
          body === undefined ? null : JSON.stringify(body),
          scope,
          String(key)
        );
      } catch {
        // The response still goes to the caller; a later retry may receive
        // idempotency_in_progress rather than an unsafe duplicate.
      }
    };

    const originalJson = res.json.bind(res);
    res.json = function persistIdempotentJson(body) {
      persistResponse(body);
      return originalJson(body);
    };

    const originalSend = res.send.bind(res);
    res.send = function persistIdempotentSend(body) {
      persistResponse(body);
      return originalSend(body);
    };

    const originalEnd = res.end.bind(res);
    res.end = function persistIdempotentEnd(...args) {
      persistResponse(args[0]);
      return originalEnd(...args);
    };

    next();
  };
}
