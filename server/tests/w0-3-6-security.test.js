import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFeedCollector } from "../workers/feed-collector.js";

const TOKEN = "w0-3-6-test-token-that-is-long-enough";
const authorization = `Bearer ${TOKEN}`;

async function listenCollector(options = {}) {
  const collector = createFeedCollector({ token: TOKEN, ...options });
  const address = await collector.listen(0);
  return { collector, base: `http://127.0.0.1:${address.port}` };
}

async function postJson(base, path, body) {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      authorization,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

test("substrate import uses the existing upload limiter before parsing", () => {
  const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const route = source.match(
    /app\.post\("\/api\/substrate\/import"[\s\S]*?\n\}\);/,
  )?.[0];

  assert.ok(route, "substrate import route must remain discoverable");
  assert.match(route, /requireAuth\(\), \.\.\.\(uploadRateLimiter \? \[uploadRateLimiter\] : \[\]\)/);
});

test("feed collector logs failures but does not expose exception details", async () => {
  const logs = [];
  const secret = "collector-internal-database-password";
  const { collector, base } = await listenCollector({
    log: (event, details) => logs.push({ event, details }),
    fetchImpl: async () => {
      throw new Error(secret);
    },
  });

  try {
    const response = await postJson(base, "/page", {
      url: "https://www.nasa.gov/feed",
      ttlMs: 60_000,
    });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "upstream_request_failed",
    });
    assert.ok(logs.some(({ details }) => details?.stack?.includes(secret)));
  } finally {
    await collector.stop();
  }
});

test("feed history rejects unbounded or malformed query ranges", async () => {
  const seen = [];
  const archive = {
    wanted: () => [],
    since: (url, after, limit) => {
      seen.push({ url, after, limit });
      return [];
    },
  };
  const { collector, base } = await listenCollector({ archive });

  try {
    const invalid = [
      { after: -1, limit: 50 },
      { after: 1.5, limit: 50 },
      { after: Number.MAX_SAFE_INTEGER + 1, limit: 50 },
      ...[-1, 0, 1.5, 201, "not-a-number"].map((limit) => ({ after: 0, limit })),
    ];
    for (const range of invalid) {
      const response = await postJson(base, "/history", {
        url: "https://www.nasa.gov/feed",
        ...range,
      });
      assert.equal(response.status, 400, `range ${JSON.stringify(range)}`);
      assert.deepEqual(await response.json(), {
        ok: false,
        error: "invalid_history_range",
      });
    }
    assert.equal(seen.length, 0);

    const bounded = await postJson(base, "/history", {
      url: "https://www.nasa.gov/feed",
      after: 0,
      limit: 200,
    });
    assert.equal(bounded.status, 200);
    assert.equal(seen.at(-1).limit, 200);
  } finally {
    await collector.stop();
  }
});

test("digest hint matches only the bounded base58 alphabet", () => {
  const source = readFileSync(
    new URL("../lib/mcp-public-tools.js", import.meta.url),
    "utf8",
  );
  const range = source.match(/\|lmhash\|([^|]+)\|baf/)?.[1];

  assert.ok(range, "base58 digest hint range must remain discoverable");
  const hint = new RegExp(`^${range}$`, "i");
  assert.match(`Qm${"A".repeat(20)}`, hint);
  for (const char of ["0", "i", "l", "o"]) {
    assert.doesNotMatch(`Qm${char.repeat(20)}`, hint);
  }
});
