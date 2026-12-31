import { createHash, randomUUID } from "node:crypto";
import { canonicalStringify } from "./dtu-portability.js";
import { getBalance } from "../economy/balances.js";
import { recordTransactionBatch } from "../economy/ledger.js";
import { acceptsProduct } from "./lens-manifest.js";
import { checkDerivativeRights } from "../economy/rights-enforcement.js";

export const musicPilot = () => process.env.CONCORD_DTU_MUSIC_PILOT === "1";
export function alternativeMusicDenial(work) {
  if (work?.reviewedRelease || work?.meta?.offerVersion || (musicPilot() && (
    work?.mediaType === "audio" || work?.artifact?.type?.startsWith?.("audio/") ||
    ["music_release", "music_track", "music", "audio"].includes(work?.meta?.type) ||
    ["music_release", "music_track", "music", "audio"].includes(work?.type)
  ))) return { ok: false, error: "music_review_required", message: "Use a reviewed Music release to distribute this recording." };
  return null;
}
export const policy = "music-listen-v1";
const digest = /^sha256:[a-f0-9]{64}$/;

export function mayRemixMusic(db, userId, parentDtuId) {
  return !!userId && !!parentDtuId && checkDerivativeRights(db, { userId, parentDtuId, parentContentType: "music" }).allowed;
}

// Only stored artifacts supply version identifiers. Neither a title nor a
// client-supplied digest is evidence that a person may distribute the work.
export function musicOffer(release, media, cover, sources) {
  const parts = release.tracks.map(t => {
    const m = media(t.mediaId);
    const ref = m?.storageRef?.artifactRef;
    if (m?.author !== release.artistId || m?.mediaType !== "audio" ||
        (m.reviewedRelease && m.reviewedRelease !== release.id) ||
        !ref?.type?.startsWith("audio/") || !digest.test(ref.hash)) return null;
    return { id: t.mediaId, title: t.title, durationSec: t.durationSec, explicit: t.explicit,
      bpm: t.bpm, key: t.key, lufs: t.lufs, kind: "recording", role: "track",
      format: ref.type, digest: ref.hash, actions: ["listen"] };
  });
  if (release.coverDtuId) {
    const art = cover?.artifact;
    if (cover?.id !== release.coverDtuId || (cover.ownerId || cover.meta?.ownerId || cover.createdBy) !== release.artistId ||
        !art?.type?.startsWith("image/") ||
        !digest.test(art.hash)) return null;
    parts.push({ id: cover.id, kind: "image", role: "cover", format: art.type,
      digest: art.hash, actions: ["view"] });
  }
  if (!release.tracks.length || parts.includes(null) || new Set(parts.map(p => p.id)).size !== parts.length) return null;
  const { id, artistId, title, type, credits, parents, priceCC, streaming, previewSec, note, genre, releaseDate } = release;
  const manifest = { policy, id, artistId, title, type, credits, parents, sources, priceCC,
    streaming, previewSec, note, genre, releaseDate, parts };
  const json = canonicalStringify(JSON.parse(JSON.stringify(manifest)));
  return { manifest, json, version: createHash("sha256").update(json).digest("hex") };
}

const validEvidence = value => typeof value === "string" && /^[a-zA-Z0-9_-]{3,100}$/.test(value);

// Only the signer sees the decision reference. Never expose the private reason.
export function artistReview(db, offer) {
  const review = { ...distribution(db, offer), version: offer?.version, policy };
  if (!offer || review.status === "allow" || review.status === "unsigned") return review;
  const row = db.prepare(`SELECT d.id,d.decision,d.expires_at,a.submitted_at FROM dtu_product_reviews r
      JOIN dtu_product_decisions d ON d.review_id=r.id LEFT JOIN dtu_music_appeals a ON a.decision_id=d.id
      WHERE r.work_id=? AND r.version=? AND r.signer=? ORDER BY d.id DESC LIMIT 1`)
    .get(offer.manifest.id, offer.version, offer.manifest.artistId);
  if (!row || (row.decision === "allow" && row.expires_at > Date.now())) return review;
  if (row.submitted_at) return { ...review, error: "Appeal submitted. Distribution remains paused pending review." };
  const reason = { deny: "declined", hold: "on hold", allow: "expired" }[row.decision];
  return { ...review, appealDecision: row.id, error: `Distribution permission ${reason}. Submit a new evidence reference to request review.` };
}

export function appealOffer(db, offer, signer, input) {
  return db.transaction(() => {
    if (!offer || offer.manifest.artistId !== signer || input.version !== offer.version ||
          !validEvidence(input.evidence) || !Number.isSafeInteger(input.decision) ||
          artistReview(db, offer).appealDecision !== input.decision) {
      return { ok: false, error: "Check the evidence reference and refresh the current review decision." };
    }
    db.prepare("INSERT INTO dtu_music_appeals(decision_id,evidence_ref,submitted_at) VALUES (?,?,?)")
      .run(input.decision, input.evidence, Date.now());
    return { ok: true };
  }).immediate();
}

export function submitOffer(db, offer, signer, input) {
  if (!offer || !signer || offer.manifest.artistId !== signer || input.version !== offer.version ||
      input.policy !== policy || input.attest !== true || !offer.manifest.credits?.length ||
      !validEvidence(input.evidence)) {
    return { ok: false, error: "Check the saved version, credits, evidence reference and declaration." };
  }
  const inserted = db.prepare(`INSERT INTO dtu_product_reviews
    (id,work_id,version,signer,policy,manifest,submitted_at,evidence_ref)
    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(work_id,version,signer) DO NOTHING`)
    .run(randomUUID(), offer.manifest.id, offer.version, signer, policy, offer.json, Date.now(), input.evidence);
  if (!inserted.changes) return { ok: false, error: "Already submitted. Refresh to see the review status." };
  return { ok: true, status: distribution(db, offer).status };
}

export function distribution(db, offer, ancestors = new Set()) {
  if (!offer) return { status: "deny", error: "A stored track or cover is missing or has the wrong format." };
  if (ancestors.has(offer.manifest.id) || ancestors.size >= 50) {
    return { status: "deny", error: "Invalid release lineage." };
  }
  const review = db.prepare(`SELECT r.id,r.manifest,d.decision,d.expires_at FROM dtu_product_reviews r
    LEFT JOIN dtu_product_decisions d ON r.id=d.review_id
    WHERE r.work_id=? AND r.version=? AND r.signer=? AND r.policy=?
    ORDER BY d.id DESC LIMIT 1`).get(offer.manifest.id, offer.version, offer.manifest.artistId, policy);
  if (!review) return { status: "unsigned", error: "Save credits and sign the distribution declaration first." };
  if (review.decision === "allow" && review.expires_at > Date.now()) {
    const { sources, artistId } = JSON.parse(review.manifest);
    for (const source of sources) {
      if ((artistId !== source.artistId && !mayRemixMusic(db, artistId, source.dtuId)) ||
          distribution(db, { manifest: source, version: source.version }, new Set(ancestors).add(offer.manifest.id)).status !== "allow") {
        return { status: "review", error: "A source release or remix grant needs review." };
      }
    }
    return { status: "allow" };
  }
  if (review.decision === "deny") return { status: "deny", error: "Distribution declined. Contact the review team to appeal." };
  return { status: "review", error: "Distribution permission needs review. Your draft is saved." };
}

// Called by the operator review tool only, never by a submitter-facing macro.
export function reviewOffer(db, { id, reviewer, decision, reason, expiresAt, identityChecked, rightsChecked }) {
  const record = db.prepare("SELECT signer FROM dtu_product_reviews WHERE id=?").get(id);
  if (!record || !reviewer?.trim() || reviewer.trim() === record.signer || !reason?.trim() ||
      !["allow", "hold", "deny"].includes(decision) ||
      (decision === "allow" && !(identityChecked === true && rightsChecked === true &&
        Number.isSafeInteger(expiresAt) && expiresAt > Date.now()))) {
    throw new Error("Independent reviewer, valid case, decision, reason and future approval expiry required");
  }
  db.prepare(`INSERT INTO dtu_product_decisions(review_id,reviewer,decision,reason,decided_at,expires_at)
    VALUES (?,?,?,?,?,?)`).run(id, reviewer.trim(), decision, reason, Date.now(), decision === "allow" ? expiresAt : null);
}

function recordListeningReceipt(db, offer, copyId, dtuId, buyer) {
  const { id, artistId, priceCC, parts } = offer.manifest;
  db.prepare(`INSERT INTO dtu_music_receipts
    (copy_id,release_id,dtu_id,buyer,seller,price,version,manifest,paid_at) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(copyId, id, dtuId, buyer, artistId, priceCC, offer.version, offer.json, Date.now());
  const grant = db.prepare("INSERT INTO dtu_music_grants(copy_id,media_id,digest) VALUES (?,?,?)");
  for (const part of parts) if (acceptsProduct("music", "play", part)) grant.run(copyId, part.id, part.digest);
}

// Keep the existing cascade's allocations. Never commit a debit without
// the matching credits, immutable terms and every child entitlement.
export function settleMusic(db, offer, copyId, dtuId, buyer, payments, platform) {
  return db.transaction(() => {
    const { id, artistId, priceCC } = offer.manifest;
    if (!buyer || buyer === artistId || !(priceCC > 0)) throw new Error("Invalid buyer or price");
    if (distribution(db, offer).status !== "allow") throw new Error("Offer no longer approved");
    if (listeningReceipt(db, id, buyer)) throw new Error("Already purchased");
    if (getBalance(db, buyer).balance < priceCC) throw new Error("Insufficient balance");
    const cents = n => Math.round(n * 100);
    if (payments.some(p => !p.recipient || !(p.amount >= 0)) ||
        payments.reduce((sum, p) => sum + cents(p.amount), 0) !== cents(priceCC)) {
      throw new Error("Payment allocations do not balance");
    }
    const metadata = { source: "purchase_with_royalties", dtuId, releaseId: id, copyId };
    recordListeningReceipt(db, offer, copyId, dtuId, buyer);
    recordTransactionBatch(db, [
      { type: "MARKETPLACE_PURCHASE", from: buyer, to: artistId, amount: priceCC, fee: 0,
        net: priceCC, refId: `purchase:${copyId}:debit`, metadata },
      ...payments.filter(p => p.amount > 0).map((p, i) => ({
        type: { sale: "MARKETPLACE_PURCHASE", royalty: "ROYALTY_PAYOUT", platform_fee: "FEE" }[p.type],
        to: p.type === "platform_fee" ? platform : p.recipient, amount: p.amount, net: p.amount, fee: 0,
        refId: `purchase:${copyId}:${i}`, metadata: { ...metadata, sourceDtuId: p.sourceDtuId, ...(p.role ? { role: p.role } : {}) },
      })),
    ]);
  }).immediate();
}

export function mayListen(db, media, buyer) {
  return !!buyer && !!db.prepare(`SELECT 1 FROM dtu_music_grants g
    JOIN dtu_music_receipts r ON r.copy_id=g.copy_id
    WHERE g.media_id=? AND g.digest=? AND r.buyer=?`).get(media.id, media.storageRef?.artifactRef?.hash, buyer);
}

export function listeningReceipt(db, releaseId, buyer) {
  return db.prepare(`SELECT r.copy_id AS id,price,paid_at AS paidAt,version,p.media_id AS mediaId,p.seconds
    FROM dtu_music_receipts r LEFT JOIN dtu_music_positions p USING(copy_id)
    WHERE release_id=? AND buyer=?`).get(releaseId, buyer);
}

// A paid version survives even if a process stopped before the debounced
// Music snapshot. Never put these private reconstructions into discovery.
export function purchasedReleases(db, buyer, releaseId = null) {
  return db.prepare(`SELECT dtu_id,version,manifest FROM dtu_music_receipts
    WHERE buyer=? AND (? IS NULL OR release_id=?) ORDER BY paid_at DESC`).all(buyer, releaseId, releaseId).map(row => {
    const { parts, ...release } = JSON.parse(row.manifest);
    return {
      ...release, dtuId: row.dtu_id, offerVersion: row.version, status: "published", receiptOnly: true,
      coverDtuId: parts.find(p => p.role === "cover")?.id || null,
      tracks: parts.filter(p => p.role === "track").map(p => ({ ...p, mediaId: p.id })),
    };
  });
}

export function retentionReport(db, now = Date.now()) {
  const today = Math.floor(now / 86400000);
  return db.prepare(`WITH activation AS (
      SELECT pseudonym,min(day) AS first_day FROM dtu_music_use_days GROUP BY pseudonym
    ), windows(days) AS (VALUES (7),(30))
    SELECT w.days,first.segment,count(*) AS eligible,count(repeat.day) AS returned
    FROM activation a CROSS JOIN windows w
    JOIN dtu_music_use_days first ON first.pseudonym=a.pseudonym AND first.day=a.first_day
    LEFT JOIN dtu_music_use_days repeat ON repeat.pseudonym=a.pseudonym AND repeat.day=a.first_day+w.days
    WHERE a.first_day+w.days < ? GROUP BY w.days,first.segment ORDER BY w.days,first.segment`).all(today);
}
