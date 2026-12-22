// hr-bls-wages — occupation x area wage lookup from BLS OEWS.
//
// OEWS series ids are 25 characters:
//   "OEU" + areaType (N national, S state, M metro) + area (7) + industry (6)
//   + occupation SOC (6, no hyphen) + datatype (2)
// Industry is always "000000" (cross-industry). Datatypes used: 13 annual median,
// 04 annual mean, 11/12/14/15 annual 10th/25th/75th/90th percentile.
// Nothing here invents a wage: a series BLS does not return is reported as "no data".

export const DATATYPES = {
  median: { code: "13", label: "Annual median wage" },
  mean: { code: "04", label: "Annual mean wage" },
  p10: { code: "11", label: "Annual 10th percentile wage" },
  p25: { code: "12", label: "Annual 25th percentile wage" },
  p75: { code: "14", label: "Annual 75th percentile wage" },
  p90: { code: "15", label: "Annual 90th percentile wage" },
};

export const OCCUPATIONS = [
  ["11-1021", "General and Operations Managers"],
  ["11-3121", "Human Resources Managers"],
  ["13-1071", "Human Resources Specialists"],
  ["29-1141", "Registered Nurses"],
  ["31-1131", "Nursing Assistants"],
  ["35-1012", "First-Line Supervisors of Food Preparation and Serving Workers"],
  ["35-2014", "Cooks, Restaurant"],
  ["35-2021", "Food Preparation Workers"],
  ["35-3023", "Fast Food and Counter Workers"],
  ["35-3031", "Waiters and Waitresses"],
  ["35-9021", "Dishwashers"],
  ["37-2011", "Janitors and Cleaners, Except Maids and Housekeeping Cleaners"],
  ["41-2011", "Cashiers"],
  ["41-2031", "Retail Salespersons"],
  ["43-4051", "Customer Service Representatives"],
  ["47-2061", "Construction Laborers"],
  ["47-2111", "Electricians"],
  ["49-9071", "Maintenance and Repair Workers, General"],
  ["53-3032", "Heavy and Tractor-Trailer Truck Drivers"],
  ["53-7062", "Laborers and Freight, Stock, and Material Movers, Hand"],
].map(([code, title]) => ({ code, title }));

// State areas are the state FIPS code + "00000".
export const STATES = Object.entries({
  AL: ["01", "Alabama"], AK: ["02", "Alaska"], AZ: ["04", "Arizona"], AR: ["05", "Arkansas"], CA: ["06", "California"],
  CO: ["08", "Colorado"], CT: ["09", "Connecticut"], DE: ["10", "Delaware"], DC: ["11", "District of Columbia"],
  FL: ["12", "Florida"], GA: ["13", "Georgia"], HI: ["15", "Hawaii"], ID: ["16", "Idaho"], IL: ["17", "Illinois"],
  IN: ["18", "Indiana"], IA: ["19", "Iowa"], KS: ["20", "Kansas"], KY: ["21", "Kentucky"], LA: ["22", "Louisiana"],
  ME: ["23", "Maine"], MD: ["24", "Maryland"], MA: ["25", "Massachusetts"], MI: ["26", "Michigan"], MN: ["27", "Minnesota"],
  MS: ["28", "Mississippi"], MO: ["29", "Missouri"], MT: ["30", "Montana"], NE: ["31", "Nebraska"], NV: ["32", "Nevada"],
  NH: ["33", "New Hampshire"], NJ: ["34", "New Jersey"], NM: ["35", "New Mexico"], NY: ["36", "New York"],
  NC: ["37", "North Carolina"], ND: ["38", "North Dakota"], OH: ["39", "Ohio"], OK: ["40", "Oklahoma"], OR: ["41", "Oregon"],
  PA: ["42", "Pennsylvania"], RI: ["44", "Rhode Island"], SC: ["45", "South Carolina"], SD: ["46", "South Dakota"],
  TN: ["47", "Tennessee"], TX: ["48", "Texas"], UT: ["49", "Utah"], VT: ["50", "Vermont"], VA: ["51", "Virginia"],
  WA: ["53", "Washington"], WV: ["54", "West Virginia"], WI: ["55", "Wisconsin"], WY: ["56", "Wyoming"],
}).map(([abbr, [fips, name]]) => ({ abbr, fips, name }));

// Metro areas by CBSA code (area = "00" + CBSA). Any other CBSA can be typed in.
export const METROS = [
  ["12060", "Atlanta-Sandy Springs-Alpharetta, GA"], ["12420", "Austin-Round Rock-Georgetown, TX"],
  ["16980", "Chicago-Naperville-Elgin, IL-IN-WI"], ["18140", "Columbus, OH"], ["19100", "Dallas-Fort Worth-Arlington, TX"],
  ["26420", "Houston-The Woodlands-Sugar Land, TX"], ["31080", "Los Angeles-Long Beach-Anaheim, CA"],
  ["35620", "New York-Newark-Jersey City, NY-NJ-PA"], ["38060", "Phoenix-Mesa-Chandler, AZ"], ["42660", "Seattle-Tacoma-Bellevue, WA"],
].map(([cbsa, name]) => ({ cbsa, name }));

const SOC_RE = /^\d{2}-?\d{4}$/;

/** Validate input and build the 25-character series id, or return { error, field }. */
export function buildOewsSeries({ occupation, areaType = "national", area, measure = "median" } = {}) {
  const soc = String(occupation || "").trim();
  if (!SOC_RE.test(soc)) return { error: "Pick a job, or enter a 6-digit SOC code like 35-2014.", field: "occupation" };
  const socDigits = soc.replace("-", "");
  const dt = DATATYPES[measure];
  if (!dt) return { error: `Measure must be one of ${Object.keys(DATATYPES).join(", ")}.`, field: "measure" };
  let letter; let areaCode; let areaLabel;
  if (areaType === "national") { letter = "N"; areaCode = "0000000"; areaLabel = "United States"; }
  else if (areaType === "state") {
    const st = STATES.find((s) => s.abbr === String(area || "").toUpperCase());
    if (!st) return { error: "Pick a state.", field: "area" };
    letter = "S"; areaCode = `${st.fips}00000`; areaLabel = st.name;
  } else if (areaType === "metro") {
    const cbsa = String(area || "").trim();
    if (!/^\d{5}$/.test(cbsa)) return { error: "Pick a metro area, or enter its 5-digit CBSA code.", field: "area" };
    letter = "M"; areaCode = `00${cbsa}`; areaLabel = METROS.find((m) => m.cbsa === cbsa)?.name || `Metro area ${cbsa}`;
  } else return { error: "Area type must be national, state or metro.", field: "areaType" };
  const seriesId = `OEU${letter}${areaCode}000000${socDigits}${dt.code}`;
  const title = OCCUPATIONS.find((o) => o.code === `${socDigits.slice(0, 2)}-${socDigits.slice(2)}`)?.title || null;
  return {
    seriesId, areaLabel, measureLabel: dt.label,
    occupation: { code: `${socDigits.slice(0, 2)}-${socDigits.slice(2)}`, title },
  };
}

/** Latest annual point from a BLS series payload, or null when BLS returned nothing. */
export function latestAnnual(series) {
  const pts = (series?.data || []).filter((d) => d && d.value !== "-" && Number.isFinite(parseFloat(d.value)));
  if (!pts.length) return null;
  pts.sort((a, b) => Number(b.year) - Number(a.year));
  const p = pts[0];
  return { year: p.year, periodName: p.periodName, value: parseFloat(p.value), footnotes: (p.footnotes || []).filter((f) => f && f.code).map((f) => f.text) };
}
