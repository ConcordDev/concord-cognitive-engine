// server/lib/child-medicine-warning.js
//
// Aspirin and Reye's syndrome: the one age warning a parent must not miss
// when adding a medicine for a child. The sentence is the one US law requires
// on every over-the-counter aspirin and salicylate label (21 CFR 201.314(h)),
// so it needs no network call and can't be missed when the label service is down.

const SALICYLATE = /\b(?:aspirin|acetylsalicylic|asa|salsalate|(?:magnesium|choline) salicylate|(?:bismuth )?subsalicylate|ecotrin|bufferin|excedrin|anacin|alka[- ]?seltzer|pepto[- ]?bismol|kaopectate|goody'?s|bayer (?:aspirin|chewable|low dose))\b/i;

export const REYES_WARNING = {
  id: "reyes",
  sentence: "Reye's syndrome: Children and teenagers who have or are recovering from chicken pox or flu-like symptoms should not use this product.",
  source: "Required FDA label warning for aspirin and salicylates, 21 CFR 201.314(h)",
  advice: "Ask a doctor or pharmacist before giving it to anyone under 19. If a doctor prescribed it, don't stop it without asking them.",
};

/** Whole years old on `today`, or null when the date can't be used. */
export function ageInYears(dob, today = new Date()) {
  const b = new Date(`${String(dob || "").slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(b.getTime()) || b > today) return null;
  const before = today.getUTCMonth() < b.getUTCMonth()
    || (today.getUTCMonth() === b.getUTCMonth() && today.getUTCDate() < b.getUTCDate());
  return today.getUTCFullYear() - b.getUTCFullYear() - (before ? 1 : 0);
}

/** The warning to show for this medicine and person, or null. */
export function childMedicineWarning(name, dob, today = new Date()) {
  const age = ageInYears(dob, today);
  if (age === null || age >= 19 || !SALICYLATE.test(String(name || ""))) return null;
  return { ...REYES_WARNING, age };
}
