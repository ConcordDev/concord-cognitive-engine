/**
 * Does a medicine name collide with an allergy someone has recorded?
 *
 * Deliberately narrow: the medicine's own name contains the allergen (or the
 * other way round), or the medicine belongs to a drug family the allergen
 * names (penicillins, sulfonamides, cephalosporins, NSAIDs). A miss is not
 * proof of safety, and the notice says so; a hit is a reason to ask a
 * pharmacist, never a diagnosis.
 */

export interface AllergyLike { allergen: string; reaction?: string; severity?: string }
export interface AllergyHit { medicine: string; allergen: string; why: string }

const FAMILIES: { names: RegExp; allergen: RegExp; family: string }[] = [
  { family: 'a penicillin', allergen: /penicillin|amoxicillin|ampicillin|\bcillin/i, names: /cillin\b|augmentin|penicillin/i },
  { family: 'a sulfonamide ("sulfa") medicine', allergen: /\bsulfa|sulfonamide/i, names: /sulfamethoxazole|sulfasalazine|sulfadiazine|sulfisoxazole|bactrim|septra/i },
  { family: 'a cephalosporin', allergen: /cephalosporin|ceph|cef/i, names: /\bcef\w*|\bceph\w*|keflex/i },
  { family: 'an NSAID', allergen: /\bnsaid|ibuprofen|aspirin|naproxen/i, names: /ibuprofen|naproxen|aspirin|diclofenac|celecoxib|meloxicam|ketorolac|indomethacin|advil|motrin|aleve/i },
];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

export function allergyHits(medicines: string[], allergies: AllergyLike[]): AllergyHit[] {
  const hits: AllergyHit[] = [];
  for (const med of medicines) {
    const m = norm(med);
    if (!m) continue;
    for (const a of allergies) {
      const al = norm(a.allergen || '');
      if (!al) continue;
      const first = al.split(' ')[0];
      const mFirst = m.split(' ')[0];
      if (first.length >= 4 && (m.includes(first) || (mFirst.length >= 4 && first.includes(mFirst)))) {
        hits.push({ medicine: med, allergen: a.allergen, why: `${med} matches the recorded allergy to ${a.allergen}.` });
        continue;
      }
      const fam = FAMILIES.find((f) => f.allergen.test(al) && f.names.test(m));
      if (fam) hits.push({ medicine: med, allergen: a.allergen, why: `${med} is ${fam.family}, and an allergy to ${a.allergen} is recorded.` });
    }
  }
  return hits;
}
