// tests/economy/phase2b-audit1-d5-export-scrub.test.js
// Phase 2b Audit 1 D5 pin: export scrub must catch tax-identifier
// key VARIANTS and email variants, and raw metadata_json strings
// from SELECT * purchases/listings must be parse-and-scrubbed —
// tax identifiers and customer emails never export (§K.4).
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up564 } from "../../migrations/564_royalty_engine.js";
import {
  scrubTaxIds, completeRecordsExport, shopExport, accountClosureExport,
} from "../../economy/creator-statements.js";

const SECRETS = [
  "SECRET1", "SECRET2", "SECRET3", "SECRET4", "SECRET5", "SECRET6",
  "SECRET7", "SECRET8", "buyer@example.com", "cust@example.com",
];

let db, prev;
beforeEach(() => {
  prev = process.env.CONCORD_MONEY_LIVE;
  process.env.CONCORD_MONEY_LIVE = "1";
  db = new Database(":memory:");
  up002(db); up567(db); up564(db);
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, email TEXT);
    INSERT INTO users VALUES ('seller','seller','seller@example.com'),
      ('buyer','buyer','buyer@example.com');
    CREATE TABLE purchases (
      id TEXT PRIMARY KEY, buyer_id TEXT, seller_id TEXT, amount REAL,
      status TEXT, created_at TEXT, metadata_json TEXT, tax_id_number TEXT);
    INSERT INTO purchases VALUES
      ('p1','buyer','seller',100,'SETTLED',datetime('now'),
       '{"taxId":"SECRET1","buyerEmail":"buyer@example.com","note":"keep-me"}',
       'SECRET3');
    CREATE TABLE marketplace_listings (
      id TEXT PRIMARY KEY, owner_user_id TEXT, title TEXT, price REAL,
      created_at TEXT, metadata_json TEXT, ssn_last4 TEXT);
    INSERT INTO marketplace_listings VALUES
      ('l1','seller','Widget',100,datetime('now'),
       '{"ssn":"SECRET2","contact_email":"cust@example.com"}','SECRET4');
    CREATE TABLE marketplace_economy_listings (
      id TEXT PRIMARY KEY, seller_id TEXT, title TEXT, price REAL,
      created_at TEXT, metadata_json TEXT);
    INSERT INTO marketplace_economy_listings VALUES
      ('el1','seller','Gadget',50,datetime('now'),
       '{"nested":{"taxIdentifier":"SECRET5"},"ein_number":"SECRET6"}');
  `);
});
afterEach(() => {
  db.close();
  if (prev === undefined) delete process.env.CONCORD_MONEY_LIVE;
  else process.env.CONCORD_MONEY_LIVE = prev;
});

describe("phase2b audit1 D5: export tax/email scrub variants", () => {
  it("scrubTaxIds drops variant keys, keeps innocent keys", () => {
    const out = scrubTaxIds({
      tax_id_number: "SECRET1",
      ssn_last4: "SECRET2",
      ein_number: "SECRET3",
      taxpayerIdentificationNumber: "SECRET4",
      nested: { taxIdentifier: "SECRET5", keep: "yes" },
      ssn_encrypted: "SECRET6",
      payeeTin: "SECRET7",
      "tax-id": "SECRET8",
      buyerEmail: "buyer@example.com",
      customer_email: "cust@example.com",
      title: "Widget",
      listing: "keep",
      settings: { theme: "dark" },
      amount_cents: 100,
    });
    const blob = JSON.stringify(out);
    for (const s of SECRETS) assert.ok(!blob.includes(s), `leaked ${s}`);
    assert.equal(out.title, "Widget");
    assert.equal(out.listing, "keep");
    assert.equal(out.nested.keep, "yes");
    assert.equal(out.amount_cents, 100);
  });

  it("scrubTaxIds parse-and-scrubs JSON strings", () => {
    const out = scrubTaxIds({
      metadata_json: '{"taxId":"SECRET1","buyerEmail":"buyer@example.com","note":"keep-me"}',
      plain: "not json SECRET-free text",
    });
    const blob = JSON.stringify(out);
    assert.ok(!blob.includes("SECRET1"));
    assert.ok(!blob.includes("buyer@example.com"));
    assert.ok(blob.includes("keep-me"));
    assert.equal(out.plain, "not json SECRET-free text");
  });

  it("records/shop/closure exports leak no variant secret or customer email", () => {
    for (const [name, ex] of [
      ["records", completeRecordsExport(db, "seller")],
      ["shop", shopExport(db, "seller")],
      ["closure", accountClosureExport(db, "seller")],
    ]) {
      const blob = JSON.stringify(ex);
      for (const s of SECRETS) {
        assert.ok(!blob.includes(s), `${name} export leaked ${s}`);
      }
      assert.ok(blob.includes("keep-me"), `${name} export lost innocent metadata`);
    }
  });
});

// Phase 2b Audit 2 D5-residual pins: plain tax-identifier spellings
// (tax_number / vat_id / national_insurance_number / gmail_address
// + variants) must scrub, double-encoded JSON strings must scrub
// recursively (bounded, fail-closed), innocent keys survive, and
// the export basis must claim only what the scrub actually does.
describe("phase2b audit2 D5-residual: spelling denylist + recursive JSON scrub", () => {
  it("scrubTaxIds drops plain tax/vat/NI/gmail spellings and variants", () => {
    const out = scrubTaxIds({
      tax_number: "LEAK01",
      federal_tax_number: "LEAK02",
      tax_registration_number: "LEAK03",
      tax_code: "LEAK04",
      vat_id: "LEAK05",
      vat_number: "LEAK06",
      national_insurance_number: "LEAK07",
      identifier_tax: "LEAK08",
      gmail_address: "leak09@gmail.com",
      tax_no: "LEAK10",
      federalTaxNumber: "LEAK11",
      taxRegistrationNo: "LEAK12",
      vat_no: "LEAK13",
      vatRegistrationNumber: "LEAK14",
      nationalInsuranceNumber: "LEAK15",
      national_insurance_no: "LEAK16",
      googlemail_address: "leak17@googlemail.com",
      state_tax_code: "LEAK18",
      ni_number: "LEAK25",
      social_insurance_number: "LEAK26",
      sin_number: "LEAK27",
      nested: { taxNumber: "LEAK19", keep: "yes" },
    });
    const blob = JSON.stringify(out);
    for (const i of [...Array(19).keys()].map((n) => n + 1).concat([25, 26, 27])) {
      const s = `LEAK${String(i).padStart(2, "0")}`;
      assert.ok(!blob.includes(s), `leaked ${s}`);
    }
    assert.ok(!blob.includes("leak09@gmail.com"));
    assert.ok(!blob.includes("leak17@googlemail.com"));
    assert.equal(out.nested.keep, "yes");
  });

  it("innocent keys survive the widened denylist", () => {
    const out = scrubTaxIds({
      listing: "keep",
      settings: { theme: "dark" },
      title: "Widget",
      maintenance: "scheduled",
      tax_rate: 0.06,
      vat_rate: 0.2,
      tax_amount_cents: 600,
      sales_tax_cents: 600,
      insurance_provider: "Acme",
      amount_cents: 100,
    });
    assert.equal(out.listing, "keep");
    assert.equal(out.settings.theme, "dark");
    assert.equal(out.title, "Widget");
    assert.equal(out.maintenance, "scheduled");
    assert.equal(out.tax_rate, 0.06);
    assert.equal(out.vat_rate, 0.2);
    assert.equal(out.tax_amount_cents, 600);
    assert.equal(out.sales_tax_cents, 600);
    assert.equal(out.insurance_provider, "Acme");
    assert.equal(out.amount_cents, 100);
  });

  it("double/triple-encoded JSON strings scrub recursively, innocent survives", () => {
    const inner = { taxId: "LEAK20", tax_number: "LEAK21",
      buyerEmail: "buyer@example.com", note: "keep-me" };
    for (const encoded of [
      JSON.stringify(JSON.stringify(inner)),
      JSON.stringify(JSON.stringify(JSON.stringify(inner))),
      JSON.stringify({ payload: JSON.stringify(inner) }),
      JSON.stringify([JSON.stringify(inner)]),
    ]) {
      const out = scrubTaxIds({ metadata_json: encoded });
      const blob = JSON.stringify(out);
      assert.ok(!blob.includes("LEAK20"), `leaked taxId via ${encoded}`);
      assert.ok(!blob.includes("LEAK21"), `leaked tax_number via ${encoded}`);
      assert.ok(!blob.includes("buyer@example.com"));
      assert.ok(blob.includes("keep-me"), `lost innocent via ${encoded}`);
    }
  });

  it("nesting beyond scrub depth fails closed, never raw", () => {
    // Same depth bound governs object nesting and JSON-string
    // recursion; beyond it the subtree is omitted, not raw.
    let deep = { taxId: "LEAK22", note: "deep" };
    for (let i = 0; i < 25; i++) deep = { payload: deep };
    const out = scrubTaxIds({ metadata: deep, plain: "still here" });
    assert.ok(!JSON.stringify(out).includes("LEAK22"));
    assert.ok(JSON.stringify(out).includes("beyond export scrub depth"));
    assert.equal(out.plain, "still here");
  });

  it("records export scrubs double-encoded metadata; basis matches reality", () => {
    db.prepare(`INSERT INTO purchases VALUES
      ('p2','buyer','seller',50,'SETTLED',datetime('now'),?,NULL)`)
      .run(JSON.stringify(JSON.stringify(
        { tax_number: "LEAK23", gmail_address: "leak24@gmail.com",
          note: "keep-2" })));
    const ex = completeRecordsExport(db, "seller");
    const blob = JSON.stringify(ex);
    assert.ok(!blob.includes("LEAK23"), "records export leaked tax_number");
    assert.ok(!blob.includes("leak24@gmail.com"));
    assert.ok(blob.includes("keep-2"));
    assert.ok(!/any key spelling/i.test(ex.basis),
      `basis overclaims: ${ex.basis}`);
    assert.ok(/key-pattern/.test(ex.basis), `basis unstated: ${ex.basis}`);
  });
});

// Phase 2b Audit 3 D5-residual-2 pins: fully concatenated
// ssn/tin/ein/mail spellings (ssnnumber, ssnlast4, tinnumber,
// einnumber, mailaddress) must scrub — anchored, so innocent
// listing/settings keys containing "tin" survive — innocent
// notification/rate flags are spared, and the export basis
// claims exactly the concatenated families the code covers.
describe("phase2b audit3 D5-residual-2: concatenated ssn/tin/ein/mail scrub", () => {
  it("scrubTaxIds drops concatenated ssn/tin/ein/mail spellings", () => {
    const out = scrubTaxIds({
      ssnnumber: "LEAK31",
      ssnlast4: "LEAK32",
      tinnumber: "LEAK33",
      einnumber: "LEAK34",
      mailaddress: "leak35@example.com",
      ssnid: "LEAK36",
      tinid: "LEAK37",
      einid: "LEAK38",
      ssnencrypted: "LEAK39",
      tinencrypted: "LEAK40",
      einencrypted: "LEAK41",
      nested: { ssnnumber: "LEAK42", keep: "yes" },
      metadata_json: JSON.stringify({ tinnumber: "LEAK43", note: "keep-3" }),
    });
    const blob = JSON.stringify(out);
    for (let i = 31; i <= 43; i++) {
      assert.ok(!blob.includes(`LEAK${i}`), `leaked LEAK${i}`);
    }
    assert.ok(!blob.includes("leak35@example.com"));
    assert.equal(out.nested.keep, "yes");
    assert.ok(blob.includes("keep-3"));
  });

  it("anchored patterns spare listing/settings and notification/rate flags", () => {
    const out = scrubTaxIds({
      listing: "keep",
      settings: { theme: "dark" },
      listing_number: 7,
      settings_number: 3,
      maintenance_window: "sun",
      email_notifications_enabled: true,
      gmail_notifications: false,
      national_insurance_rate: 0.12,
      email_notification_address: "leak44@example.com",
      national_insurance_number: "LEAK45",
    });
    assert.equal(out.listing, "keep");
    assert.equal(out.settings.theme, "dark");
    assert.equal(out.listing_number, 7);
    assert.equal(out.settings_number, 3);
    assert.equal(out.maintenance_window, "sun");
    assert.equal(out.email_notifications_enabled, true);
    assert.equal(out.gmail_notifications, false);
    assert.equal(out.national_insurance_rate, 0.12);
    const blob = JSON.stringify(out);
    assert.ok(!blob.includes("leak44@example.com"));
    assert.ok(!blob.includes("LEAK45"));
  });

  it("records export basis claims concatenated ssn/tin/ein/mail exactly", () => {
    const ex = completeRecordsExport(db, "seller");
    assert.ok(/concatenated ssn\/tin\/ein/.test(ex.basis),
      `basis must name concatenated ssn/tin/ein coverage: ${ex.basis}`);
    assert.ok(/mail-address/.test(ex.basis),
      `basis must name mail-address coverage: ${ex.basis}`);
    assert.ok(!/any key spelling/i.test(ex.basis),
      `basis overclaims: ${ex.basis}`);
  });
});

// Phase 2b Audit 4 D5-residual-3 pins: the notification/rate
// spare must not re-open email/gmail or concatenated keys —
// only exact flag shapes (*_notifications(_enabled) with an
// innocent prefix, national_insurance_rate) are spared.
describe("phase2b audit4 D5-residual-3: spare does not re-open sensitive keys", () => {
  it("notification/rate suffix does not spare email or concatenated keys", () => {
    const out = scrubTaxIds({
      notification_email: "leak51@example.com",
      notification_gmail: "leak52@gmail.com",
      email_notification: "leak53@example.com",
      gmail_notification: "leak54@gmail.com",
      ssnnumber_notifications: "LEAK55",
      tinnumber_notifications: "LEAK56",
      einnumber_rate: "LEAK57",
      mailaddress_notifications: "leak58@example.com",
      emailaddress_notifications: "leak59@example.com",
      gmailaddress_notifications: "leak60@gmail.com",
      taxnumber_notifications: "LEAK61",
      vatnumber_rate: "LEAK62",
      email_notifications_enabled: true,
      gmail_notifications: false,
      national_insurance_rate: 0.12,
      listing: "keep",
      settings: { theme: "dark" },
      listing_number: 7,
      settings_number: 3,
    });
    const blob = JSON.stringify(out);
    for (const leak of ["leak51@", "leak52@", "leak53@", "leak54@",
      "LEAK55", "LEAK56", "LEAK57", "leak58@", "leak59@", "leak60@",
      "LEAK61", "LEAK62"]) {
      assert.ok(!blob.includes(leak), `leaked ${leak}: ${blob}`);
    }
    assert.equal(out.email_notifications_enabled, true);
    assert.equal(out.gmail_notifications, false);
    assert.equal(out.national_insurance_rate, 0.12);
    assert.equal(out.listing, "keep");
    assert.equal(out.settings.theme, "dark");
    assert.equal(out.listing_number, 7);
    assert.equal(out.settings_number, 3);
  });
});

// Phase 2b Audit 5 D5-residual-4 pin: the notification-flag spare
// must not recurse once per trailing _notifications token — a
// pathological multi-thousand-repeat key planted in free-form
// metadata must scrub without throwing (no RangeError out of the
// export), innocent flags still survive, sensitive keys still drop.
describe("phase2b audit5 D5-residual-4: pathological flag key does not throw", () => {
  it("multi-thousand _notifications repeat completes; innocent kept, sensitive dropped", () => {
    const innocentPatho = "x" + "_notifications".repeat(5000);
    const sensitivePatho = "ssn" + "_notifications".repeat(5000);
    const enabledPatho = "push" + "_notifications_enabled".repeat(5000);
    const channelPatho = Array(2500).fill("email_notifications").join("_");
    const sensitiveChannelPatho =
      "ssn_email" + "_notifications".repeat(5000);
    let out;
    assert.doesNotThrow(() => {
      out = scrubTaxIds({
        [innocentPatho]: "keep-patho",
        [sensitivePatho]: "LEAK71",
        [enabledPatho]: true,
        [channelPatho]: true,
        [sensitiveChannelPatho]: "LEAK72",
        email_notifications_enabled: true,
        gmail_notifications: false,
        national_insurance_rate: 0.12,
        notification_email: "leak73@example.com",
        ssnnumber_notifications: "LEAK74",
        listing: "keep",
      });
    });
    assert.equal(out[innocentPatho], "keep-patho");
    assert.equal(out[enabledPatho], true);
    assert.equal(out[channelPatho], true);
    assert.ok(!Object.hasOwn(out, sensitivePatho),
      "sensitive pathological key survived");
    assert.ok(!Object.hasOwn(out, sensitiveChannelPatho),
      "sensitive channel pathological key survived");
    const blob = JSON.stringify(out);
    for (const leak of ["LEAK71", "LEAK72", "leak73@", "LEAK74"]) {
      assert.ok(!blob.includes(leak), `leaked ${leak}`);
    }
    assert.equal(out.email_notifications_enabled, true);
    assert.equal(out.gmail_notifications, false);
    assert.equal(out.national_insurance_rate, 0.12);
    assert.equal(out.listing, "keep");
  });
});
