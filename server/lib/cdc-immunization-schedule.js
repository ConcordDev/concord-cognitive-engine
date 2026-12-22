// Static, hand-transcribed summary of the CDC routine immunization schedules,
// used only to show a "due" list. It is NOT a clinical decision tool: catch-up
// rules, high-risk indications, shared-decision vaccines (e.g. COVID-19, MenB,
// RSV) and minimum intervals are left out on purpose, and the app says so.
//
// Source: CDC, "Child and Adolescent Immunization Schedule by Age" and
// "Adult Immunization Schedule by Age", https://www.cdc.gov/vaccines/hcp/imz-schedules/
// Schedule year transcribed: 2025. Re-check this file against the CDC pages
// each January; `reviewedFor` says which year it was last checked against.
//
// atMonths: the age (in months) at which each dose is first recommended.
// match: a case-insensitive pattern for the vaccine name or CVX code that
// counts a recorded immunization toward the series.

export const SCHEDULE_META = {
  source: "CDC routine immunization schedules (cdc.gov/vaccines/hcp/imz-schedules)",
  scheduleYear: 2025,
  reviewedFor: 2025,
  caveat:
    "A summary of routine vaccines only. It leaves out catch-up rules, minimum intervals, vaccines for people with health conditions, and vaccines your clinician may suggest after talking it over with you. Ask your child's doctor or your own clinician what is due.",
};

export const CHILD_SERIES = [
  { id: "hepb", name: "Hepatitis B", match: /hep(atitis)?\s*b|\bhepb\b/i, atMonths: [0, 1, 6] },
  { id: "rota", name: "Rotavirus", match: /rota/i, atMonths: [2, 4] },
  { id: "dtap", name: "DTaP (diphtheria, tetanus, whooping cough)", match: /dtap|dpt|pediarix|pentacel|vaxelis|kinrix|quadracel/i, atMonths: [2, 4, 6, 15, 48] },
  { id: "hib", name: "Hib", match: /\bhib\b|haemophilus|acthib|pedvax/i, atMonths: [2, 4, 12] },
  { id: "pcv", name: "Pneumococcal (PCV)", match: /pneumo|pcv|prevnar|vaxneuvance/i, atMonths: [2, 4, 6, 12] },
  { id: "ipv", name: "Polio (IPV)", match: /polio|ipv/i, atMonths: [2, 4, 6, 48] },
  { id: "mmr", name: "MMR (measles, mumps, rubella)", match: /\bmmr\b|measles|proquad/i, atMonths: [12, 48] },
  { id: "var", name: "Chickenpox (varicella)", match: /varicella|varivax|chickenpox|proquad/i, atMonths: [12, 48] },
  { id: "hepa", name: "Hepatitis A", match: /hep(atitis)?\s*a|\bhepa\b|havrix|vaqta/i, atMonths: [12, 18] },
  { id: "tdap", name: "Tdap (teen booster)", match: /tdap|boostrix|adacel/i, atMonths: [132] },
  { id: "hpv", name: "HPV", match: /\bhpv\b|gardasil|papilloma/i, atMonths: [132, 138] },
  { id: "menacwy", name: "Meningococcal ACWY", match: /menacwy|menquadfi|menveo|menactra|meningococcal/i, atMonths: [132, 192] },
];

// Yearly vaccines: due when none is recorded in the last 12 months.
export const FLU = { id: "flu", name: "Flu (every year)", match: /flu|influenza|fluzone|flucelvax|fluarix/i, fromMonths: 6 };

// Adult, 19 and older.
export const ADULT_REPEAT = [
  { id: "tdtdap", name: "Td or Tdap booster (every 10 years)", match: /\btd\b|tdap|tetanus|boostrix|adacel|tenivac/i, everyYears: 10, fromYears: 19 },
];
export const ADULT_ONCE = [
  { id: "rzv", name: "Shingles (2 doses)", match: /shingles|zoster|shingrix|\brzv\b/i, doses: 2, fromYears: 50 },
  { id: "pcv-adult", name: "Pneumococcal (PCV20 or PCV21, once)", match: /pneumo|pcv|prevnar|capvaxive/i, doses: 1, fromYears: 50 },
];
