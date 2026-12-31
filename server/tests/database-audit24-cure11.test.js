// Database AUDIT-24 pass-11 cure pins: structural shared scrub /
// classifier — lobby/foyer/stairwell/basement/rooftop/utility/
// boiler/housekeeping/porter/valet/reception/frontDesk code +
// htpasswd/shadowFile/sshConfig/pemFile/pfxFile/jksFile/sopsFile
// contents labels with benign timing metadata carve-outs
// (rotation/validity/grace/overlap/timeout/backoff/cooldown/
// warning/reminder/threshold/skew/leeway/idle/ttl/refresh/
// retries keep), etcdctl user passwd / rabbitmqctl set_password
// / mosquitto_ctrl dynsec -p, syntax variants (hadoop credential
// -value, echo|vercel env add, echo|docker+podman secret create,
// cargo login positional, poetry pypi-token, nuget -ApiKey,
// gradle -Ppassword=, composer http-basic, p4 -P, winrs -p:,
// vncviewer -Password, mosquitto_pub -P, redis-benchmark -a,
// rclone secret_access_key, az keyvault --value, echo|gcloud
// secrets add, aws ssm SecureString --value, keytool
// -srcstorepass; ansible --vault-password-file + kubectl tls
// --key path keep), canonical vendor shapes (plaid
// access-production-, cal_live_, gemini account-, rpa_, ptr_,
// backblaze K00, hedera DER, solana 88-char base58, coinbase
// CDP organizations/.../apiKeys/..., truenas 1-, xapt-, AKCp,
// GenieKey, hcmk_, wordpress app-password grouped, ebay
// v^1.1#i^1#, ABSK, AKLT, cloudflare v1.0-, godaddy sso-key,
// porkbun pk1_/sk1_, openvpn static key, descope K2; short
// shapes + checkout pk_sbox_ keep), signature headers
// (PayPal-Transmission-Sig, HTTP Signature signature="...",
// Digest SHA-256=; plain signature/host text keeps).
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure11-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["lobbyCode", "foyerCode", "stairwellCode", "basementCode",
  "rooftopCode", "utilityCode", "boilerCode", "housekeepingCode",
  "porterCode", "valetCode", "receptionCode", "frontDeskCode",
  "htpasswdContents", "shadowFileContents", "sshConfigContents",
  "pemFileContents", "pfxFileContents", "jksFileContents",
  "sopsFileContents", "lobby_code", "front_desk_code", "porterCodes",
  "shadow_file_contents", "ssh_config_content", "pem_file_content",
  "lobbycode", "htpasswdcontents", "frontdeskcode"];
const BENIGN = ["passwordRotationDays", "tokenRotationInterval",
  "keyRotationDays", "secretRotationInterval", "credentialValidityDays",
  "tokenGracePeriod", "keyOverlapWindow", "webhookTimeoutSeconds",
  "passwordWarningDays", "tokenClockSkew", "keyCacheTtl",
  "secretRefreshInterval", "credentialCacheTtl", "webhookMaxRetries",
  "passwordLockoutThreshold", "tokenIdleTimeout", "webhookBackoffSeconds",
  "passwordReminderDays", "tokenLeewaySeconds", "keyGracePeriod",
  "secretOverlapWindow", "credentialWarningDays", "webhookCooldownSeconds",
  "password_rotation_days", "token_grace_period", "key_cache_ttl",
  "webhook_timeout_seconds"];

describe("AUDIT-24 pass11 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main11", engine: "postgresql", host: "h11.example", username: "u11",
      database: "d11", port: 5441, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault11",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL11-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("building/staff code + credential-file contents mask, timing metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL11-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL11-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN11-${c}`).includes(`ASGN11-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep11-${c}`), new RegExp(`keep11-${c}`), `benign assign ${c}`);
    }
    // Timing carve-out does not unmask the credential itself.
    assert.equal(bench("secretRefreshToken=ASGN11-refresh").includes("ASGN11-refresh"), false);
    assert.equal(bench("passwordRotationValue=ASGN11-rotval").includes("ASGN11-rotval"), false);
  });

  it("etcd/rabbit/mosquitto passwd scrub bench/history/board, benign keep", () => {
    const cases = [
      ["etcdctl user passwd bob W11ETCD1", "W11ETCD1"],
      ["rabbitmqctl set_password bob W11RABBIT2", "W11RABBIT2"],
      ["mosquitto_ctrl dynsec createClient bob -p W11MOSQ3", "W11MOSQ3"],
      ["mosquitto_ctrl dynsec setClientPassword bob -p W11MOSQ4", "W11MOSQ4"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure11-a")) s.history.set("cure11-a", []);
    for (const [sql] of cases) {
      s.history.get("cure11-a").unshift({
        id: "lh11-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main11", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("etcdctl user list"), /user list/);
    assert.match(bench("rabbitmqctl list_users"), /list_users/);
    assert.match(bench("mosquitto_ctrl dynsec listClients"), /listClients/);
  });

  it("syntax variants scrub through the shared classifier, benign paths keep", () => {
    const cases = [
      ["hadoop credential create db.password -value SYN11HADOOP1 -provider jceks://file/app.jceks", "SYN11HADOOP1"],
      ["echo SYN11VERCEL2 | vercel env add DB_PASSWORD production", "SYN11VERCEL2"],
      ["echo SYN11DOCKER3 | docker secret create app_db_password -", "SYN11DOCKER3"],
      ["echo SYN11PODMAN4 | podman secret create app_db_password -", "SYN11PODMAN4"],
      ["cargo login SYN11CARGO5", "SYN11CARGO5"],
      ["poetry config pypi-token.pypi SYN11POETRY6", "SYN11POETRY6"],
      ["nuget push app.nupkg -ApiKey SYN11NUGET7 -Source https://nuget.example", "SYN11NUGET7"],
      ["gradle publish -Ppassword=SYN11GRADLE8", "SYN11GRADLE8"],
      ["composer config http-basic.packagist.example bob SYN11COMPOSER9", "SYN11COMPOSER9"],
      ["p4 -u bob -P SYN11P4PASS10 sync", "SYN11P4PASS10"],
      ["winrs -r:host.example -u:bob -p:SYN11WINRS11 hostname", "SYN11WINRS11"],
      ["vncviewer -Password SYN11VNC12 host.example", "SYN11VNC12"],
      ["mosquitto_pub -h mq.example -u bob -P SYN11MOSQPUB13 -t app -m hi", "SYN11MOSQPUB13"],
      ["redis-benchmark -h db.example -a SYN11REDISBENCH14 ping", "SYN11REDISBENCH14"],
      ["rclone config create remote s3 access_key_id bob secret_access_key SYN11RCLONE15", "SYN11RCLONE15"],
      ["az keyvault secret set --vault-name app --name db-password --value SYN11AZKV16", "SYN11AZKV16"],
      ["echo SYN11GCLOUD17 | gcloud secrets versions add db-password --data-file=-", "SYN11GCLOUD17"],
      ["aws ssm put-parameter --name /app/db-password --type SecureString --value SYN11AWSSSM18", "SYN11AWSSSM18"],
      ["keytool -importkeystore -srckeystore a.jks -srcstorepass SYN11KEYTOOL19 -destkeystore b.jks", "SYN11KEYTOOL19"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("ansible-playbook site.yml --vault-password-file /home/bob/vault11.txt"), /vault11\.txt/);
    assert.match(bench("kubectl create secret tls app --key=/home/bob/tls11.key --cert=/home/bob/tls11.crt"), /tls11\.key/);
    assert.match(bench("sshpass -f /home/bob/pass11.txt ssh bob@host.example"), /pass11\.txt/);
    assert.match(bench("op read op://vault11/app/password"), /op:\/\/vault11\/app\/password/);
    assert.match(bench("echo hello11 | grep hello"), /hello11/);
    assert.match(bench("cargo build --release"), /--release/);
    assert.match(bench("poetry config virtualenvs.create true"), /virtualenvs\.create true/);
    assert.match(bench("az keyvault secret show --vault-name app --name db-password"), /db-password/);
    assert.match(bench("aws ssm get-parameter --name /app/config11"), /config11/);
    assert.match(bench("myapp --token-file /home/bob/token11.txt"), /token11\.txt/);
  });

  it("canonical vendor shapes mask export + bench, short + pk_sbox keep", () => {
    const vendors = [
      ["access-production-EXAMPLEEXAMPLEEXAMPLE9999", "access-production-EXAMPLE"],
      ["cal_live_EXAMPLEEXAMPLEEXAMPLE9999", "cal_live_EXAMPLE"],
      ["account-EXAMPLEEXAMPLEEXAMPLE9999", "account-EXAMPLE"],
      ["rpa_EXAMPLEEXAMPLEEXAMPLE9999", "rpa_EXAMPLE"],
      ["ptr_EXAMPLEEXAMPLEEXAMPLE9999", "ptr_EXAMPLE"],
      ["K00EXAMPLEEXAMPLEEXAMPLE9999", "K00EXAMPLE"],
      ["302e020100300506032b657004220420EXAMPLEEXAMPLEEXAMPLE9999", "302e020100300506032b657004220420EXAMPLE"],
      ["EXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE9999",
        "EXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE"],
      ["organizations/EXAMPLEEXAMPLE9999/apiKeys/EXAMPLEEXAMPLEEXAMPLE9999",
        "organizations/EXAMPLEEXAMPLE9999/apiKeys/EXAMPLE"],
      ["1-EXAMPLEEXAMPLEEXAMPLE9999", "1-EXAMPLEEXAMPLE"],
      ["xapt-EXAMPLEEXAMPLEEXAMPLE9999", "xapt-EXAMPLE"],
      ["AKCpEXAMPLEEXAMPLEEXAMPLE9999", "AKCpEXAMPLE"],
      ["GenieKey EXAMPLEEXAMPLEEXAMPLE9999", "GenieKey EXAMPLE"],
      ["hcmk_EXAMPLEEXAMPLEEXAMPLE9999", "hcmk_EXAMPLE"],
      ["abcd EFGH ijkl MNOP qrst UVWX", "abcd EFGH ijkl MNOP"],
      ["v^1.1#i^1#p^3#EXAMPLEEXAMPLEEXAMPLE9999", "v^1.1#i^1#p^3#EXAMPLE"],
      ["ABSKEXAMPLEEXAMPLEEXAMPLE9999", "ABSKEXAMPLE"],
      ["AKLTEXAMPLEEXAMPLEEXAMPLE9999", "AKLTEXAMPLE"],
      ["v1.0-EXAMPLEEXAMPLEEXAMPLE9999", "v1.0-EXAMPLE"],
      ["sso-key EXAMPLEEXAMPLE9999:EXAMPLEEXAMPLEEXAMPLE9999", "sso-key EXAMPLEEXAMPLE9999:EXAMPLE"],
      ["pk1_EXAMPLEEXAMPLEEXAMPLE9999", "pk1_EXAMPLE"],
      ["sk1_EXAMPLEEXAMPLEEXAMPLE9999", "sk1_EXAMPLE"],
      ["-----BEGIN OpenVPN Static key V1-----", "BEGIN OpenVPN Static key"],
      ["K2EXAMPLEEXAMPLEEXAMPLE9999", "K2EXAMPLE"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
    for (const short of ["access-production-short", "cal_live_short",
      "account-short", "rpa_short", "ptr_short", "K00short", "xapt-short",
      "AKCpshort", "GenieKey short", "hcmk_short", "ABSKshort", "AKLTshort",
      "v1.0-short", "pk1_short", "sk1_short", "K2short", "1-short"]) {
      assert.match(bench(short), new RegExp(short.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
        `short ${short} keeps`);
    }
    assert.match(bench("pk_sbox_EXAMPLEEXAMPLE1111"), /pk_sbox_EXAMPLE/);
    assert.match(bench("pk_live_EXAMPLEEXAMPLE1111"), /pk_live_EXAMPLE/);
    assert.match(bench("pk.eyJEXAMPLEEXAMPLE1111"), /pk\.eyJEXAMPLE/);
    assert.match(bench("client_EXAMPLEEXAMPLE1111"), /client_EXAMPLE/);
  });

  it("signature headers scrub, plain signature/host text keeps", () => {
    const cases = [
      ["PayPal-Transmission-Sig: URL11PAYPAL1", "URL11PAYPAL1"],
      ['Signature: keyId="app",algorithm="hs2019",signature="URL11HTTPSIG2"', "URL11HTTPSIG2"],
      ["Digest: SHA-256=URL11DIGEST3", "URL11DIGEST3"],
      ["X-Square-HmacSha256-Signature: URL11SQUARE4", "URL11SQUARE4"],
      ["Stripe-Signature: t=123,v1=URL11STRIPESIG5", "URL11STRIPESIG5"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    for (const [q] of cases) {
      run("query-run", A, { connectionId: connId, sql: `SELECT * FROM vault11 WHERE passwordRotationDays = '${q}'` });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    for (const [, secret] of cases) assert.equal(hist.includes(secret), false, `history ${secret}`);
    assert.match(bench("signature required11 for host11"), /signature required11/);
    assert.match(bench("Signature: verified by bob11"), /verified by bob11/);
    assert.match(bench("Host: host11.example"), /host11\.example/);
    assert.match(bench("https://host11.example/status"), /host11\.example\/status/);
  });
});
