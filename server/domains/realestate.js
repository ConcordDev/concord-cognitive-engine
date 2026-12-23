import { guardAnonWrites } from "../lib/lens-authz.js";
import { fredLatest } from "../lib/sourced-inputs.js";
import { notComputed, requireList } from "../lib/lens-inputs.js";
import { finiteOrNull, boundedNum, badNumber, MAX_MONEY } from "../lib/finite-input.js";
import { handlerFailure } from "../lib/lens-action-dispatch.js";
// FIX-realestate-003 (cap leg): the Desk form already refuses listing
// prices above this bound client-side; the macro layer never enforced
// it, so a $150,000,000 listing was accepted through listings-add.
const LISTING_PRICE_MAX = 100_000_000;

export default function registerRealEstateActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("realestate", "capRate", (ctx, artifact, params) => {
    // FIX-realestate-004: the Investing workbench calls this macro with
    // { propertyValue, annualRent, annualExpenses } — none of which the
    // macro read, so it answered "Purchase price cannot be zero" to a
    // fully-specified request, and the workbench's result vocabulary
    // (capRatePct / band) was never returned either. Accept both
    // vocabularies on the way in (the Desk panel's bridge sends
    // noi / purchasePrice; NOI derives from the annual figures when
    // only those are present) and answer in both on the way out.
    const purchasePrice = artifact.data?.purchasePrice || params.purchasePrice || params.propertyValue || params.price || 0;
    const annualRent = params.annualRent ?? artifact.data?.annualRent;
    const annualExpenses = params.annualExpenses ?? artifact.data?.annualExpenses;
    const noi = artifact.data?.netOperatingIncome || params.noi
      || (Number.isFinite(Number(annualRent)) && Number.isFinite(Number(annualExpenses)) ? Number(annualRent) - Number(annualExpenses) : 0);
    if (!purchasePrice) return { ok: true, result: { capRate: 0, capRatePct: 0, error: "Purchase price cannot be zero" } };
    const capRate = Math.round((noi / purchasePrice) * 100 * 100) / 100;
    const rating = capRate >= 8 ? 'excellent' : capRate >= 6 ? 'good' : capRate >= 4 ? 'fair' : 'low';
    return { ok: true, result: { capRate, capRatePct: capRate, noi, purchasePrice, rating, band: rating } };
  });

  registerLensAction("realestate", "cashFlow", (ctx, artifact, params) => {
    const rent = artifact.data?.rentAmount || params.monthlyRent || 0;
    const expenses = artifact.data?.monthlyExpenses || params.expenses || 0;
    const mortgage = artifact.data?.mortgagePayment || params.mortgage || 0;
    const vacancy = artifact.data?.vacancyRate || params.vacancyRate || 5;
    const effectiveRent = rent * (1 - vacancy / 100);
    const monthlyCashFlow = effectiveRent - expenses - mortgage;
    const annualCashFlow = monthlyCashFlow * 12;
    return {
      ok: true,
      result: {
        estimateOnly: true,
        assumptions: params.vacancyRate == null && artifact.data?.vacancyRate == null ? ["Vacancy 5% assumed — state vacancyRate to use your figure"] : [],
        monthly: { grossRent: rent, effectiveRent: Math.round(effectiveRent), expenses, mortgage, cashFlow: Math.round(monthlyCashFlow) },
        annual: { cashFlow: Math.round(annualCashFlow) },
        positive: monthlyCashFlow > 0,
      },
    };
  });

  registerLensAction("realestate", "closingTimeline", (ctx, artifact, params) => {
    const contractDate = artifact.data?.contractDate || params.contractDate || null;
    if (!contractDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(contractDate).slice(0, 10))) {
      return { ok: false, error: "contractDate required — template dates are counted from a date you state, never assumed to be today" };
    }
    const base = new Date(contractDate);
    const addDays = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r.toISOString().split('T')[0]; };
    const timeline = [
      { milestone: 'Contract Executed', date: contractDate, status: 'recorded' },
      { milestone: 'Earnest Money Due', date: addDays(base, 3), status: 'pending' },
      { milestone: 'Home Inspection', date: addDays(base, 10), status: 'pending' },
      { milestone: 'Inspection Response', date: addDays(base, 14), status: 'pending' },
      { milestone: 'Appraisal Ordered', date: addDays(base, 7), status: 'pending' },
      { milestone: 'Appraisal Received', date: addDays(base, 21), status: 'pending' },
      { milestone: 'Loan Approval', date: addDays(base, 25), status: 'pending' },
      { milestone: 'Clear to Close', date: addDays(base, 28), status: 'pending' },
      { milestone: 'Final Walkthrough', date: addDays(base, 29), status: 'pending' },
      { milestone: 'Closing', date: addDays(base, 30), status: 'pending' },
    ];
    return { ok: true, result: { timeline, totalDays: 30, estimateOnly: true, note: "Template offsets from your stated contract date — not a lender, title, or legal commitment. Milestone status is yours to record." } };
  });

  registerLensAction("realestate", "vacancyReport", (ctx, artifact, params) => {
  try {
    // A persisted RentalUnit artifact models exactly one unit, not a
    // portfolio, so a rent-roll-wide caller (many separate RentalUnit
    // records rather than one record with a units[] array) passes the
    // aggregated list via params.units. artifact.data.units stays the
    // primary source for any caller that does persist a portfolio shape.
    const units = requireList(artifact.data?.units || params.units, "units");
    if (!Array.isArray(units)) return units;
    const avgRent = params.avgMarketRent || artifact.data?.avgMarketRent || 0;
    const now = new Date();
    const unitDetails = units.map(u => {
      const isVacant = u.status === 'vacant' || !u.tenant;
      const vacantSince = u.vacantSince ? new Date(u.vacantSince) : null;
      const daysVacant = isVacant && vacantSince ? Math.floor((now - vacantSince) / 86400000) : isVacant ? null : 0;
      const unitRent = u.rentAmount || avgRent || 0;
      const lostRevenue = isVacant && daysVacant != null ? Math.round((unitRent / 30) * daysVacant * 100) / 100 : 0;
      return {
        unit: u.unit || u.unitId || u.name,
        status: isVacant ? 'vacant' : 'occupied',
        tenant: isVacant ? null : (u.tenant || 'Unknown'),
        rentAmount: unitRent,
        vacantSince: isVacant ? (u.vacantSince || null) : null,
        daysVacant,
        lostRevenue,
      };
    });

    const vacantUnits = unitDetails.filter(u => u.status === 'vacant');
    const totalLostRevenue = Math.round(vacantUnits.reduce((s, u) => s + u.lostRevenue, 0) * 100) / 100;
    const vacancyRate = units.length > 0 ? Math.round((vacantUnits.length / units.length) * 100) : 0;

    const recommendations = [];
    if (vacancyRate > 20) recommendations.push('High vacancy rate — consider rent reduction or incentives');
    if (vacancyRate > 10) recommendations.push('Review marketing strategy and listing platforms');
    const longVacant = vacantUnits.filter(u => u.daysVacant != null && u.daysVacant > 60);
    if (longVacant.length > 0) recommendations.push(`${longVacant.length} unit(s) vacant over 60 days — consider property improvements or staging`);
    if (vacantUnits.length > 0) recommendations.push('Ensure all vacant units are listed on major rental platforms');

    return {
      ok: true,
      result: {
        generatedAt: new Date().toISOString(),
        totalUnits: units.length,
        occupiedCount: units.length - vacantUnits.length,
        vacantCount: vacantUnits.length,
        vacancyRate,
        totalLostRevenue,
        units: unitDetails,
        recommendations,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("realestate", "vacancyRate", (ctx, artifact, _params) => {
    const units = artifact.data?.units || [];
    if (units.length === 0) return { ok: true, result: { vacancyRate: 0, occupied: 0, vacant: 0, total: 0 } };
    const vacant = units.filter(u => u.status === 'vacant' || !u.tenant).length;
    const occupied = units.length - vacant;
    const rate = Math.round((vacant / units.length) * 100);
    const totalRent = units.filter(u => u.tenant).reduce((sum, u) => sum + (u.rentAmount || 0), 0);
    return { ok: true, result: { vacancyRate: rate, occupied, vacant, total: units.length, monthlyRentCollected: totalRent } };
  });

  // ─── 2026 parity — Zillow/Redfin/Trulia/Realtor.com calculators + saved searches ──

  function getREState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.realestateLens) {
      STATE.realestateLens = {
        searches: new Map(), // userId -> Map<id, savedSearch>
      };
    }
    return STATE.realestateLens;
  }
  function saveREState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  function reActor(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  function nextREId(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }

  // ── Mortgage PITI calculator ──

  const calcMortgageSync = (_ctx, _artifact, params = {}) => {
  try {
    const price = Number(params.price);
    const downPercent = Number(params.downPercent ?? 20);
    const rate = Number(params.rate ?? 7); // percent
    const termYears = Number(params.termYears ?? 30);
    const taxRate = Number(params.taxRate ?? 1.1); // percent/yr
    const insurance = Number(params.insurance ?? 1200); // annual $
    const hoa = Number(params.hoa ?? 0); // monthly $
    if (!Number.isFinite(price) || price <= 0) return { ok: false, error: "price must be > 0" };
    if (downPercent < 0 || downPercent > 100) return { ok: false, error: "downPercent 0..100" };
    if (rate < 0 || rate > 30) return { ok: false, error: "rate 0..30" };
    if (termYears <= 0 || termYears > 50) return { ok: false, error: "termYears 1..50" };

    const downPayment = price * downPercent / 100;
    const loanAmount = price - downPayment;
    const n = termYears * 12;
    const r = rate / 100 / 12;
    const principalAndInterest = r === 0
      ? loanAmount / n
      : (loanAmount * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
    const monthlyTax = (price * taxRate / 100) / 12;
    const monthlyInsurance = insurance / 12;
    const ltv = (loanAmount / price) * 100;
    const pmiRatePct = Number(params.pmiRatePct ?? 0.5); const monthlyPMI = ltv > 80 ? (loanAmount * pmiRatePct / 100) / 12 : 0; // PMI %/yr, declared below
    const monthlyTotal = principalAndInterest + monthlyTax + monthlyInsurance + monthlyPMI + hoa;
    return {
      ok: true,
      result: {
        price, downPayment, loanAmount, termYears, rate, ltvPercent: Math.round(ltv * 100) / 100,
        monthly: {
          principalAndInterest: Math.round(principalAndInterest * 100) / 100,
          tax: Math.round(monthlyTax * 100) / 100,
          insurance: Math.round(monthlyInsurance * 100) / 100,
          pmi: Math.round(monthlyPMI * 100) / 100,
          hoa,
          total: Math.round(monthlyTotal * 100) / 100,
        },
        totalCostOverTerm: Math.round(monthlyTotal * n * 100) / 100,
        totalInterest: Math.round((principalAndInterest * n - loanAmount) * 100) / 100,
        formula: "M = P × r(1+r)^n / ((1+r)^n − 1) ; PITI + PMI + HOA",
        assumptions: ltv > 80 && params.pmiRatePct == null ? ["PMI 0.5 %/yr of loan (typical; override with pmiRatePct)"] : [],
      },
    };
    } catch (e) { return handlerFailure(e); }
  };
  // rate / taxRate / insurance used to default to 7 % / 1.1 % / $1,200.
  // Now required; opt in with rateSource:"fred" to use the latest Freddie Mac
  // PMMS 30-yr (MORTGAGE30US) or 15-yr (MORTGAGE15US) average via FRED.
  registerLensAction("realestate", "calc-mortgage", (ctx, a, params = {}) => {
    const miss = ["taxRate", "insurance", ...(params.rateSource === "fred" ? [] : ["rate"])].filter((k) => params[k] == null || params[k] === "");
    if (miss.length) return notComputed(miss, "Mortgage payment needs the interest rate (or rateSource:\"fred\"), property-tax rate (%/yr) and annual insurance ($) — none are assumed (previously 7 % / 1.1 % / $1,200).");
    if (params.rateSource !== "fred" || params.rate != null) return calcMortgageSync(ctx, a, params);
    return (async () => {
      const series = Number(params.termYears ?? 30) <= 15 ? "MORTGAGE15US" : "MORTGAGE30US";
      const src = await fredLatest(series);
      if (!src.ok) return notComputed(["rate"], src.reason, { source: "FRED" });
      const r = calcMortgageSync(ctx, a, { ...params, rate: src.value });
      return r?.ok ? { ...r, result: { ...r.result, rateProvenance: { ...src.provenance, note: "Freddie Mac PMMS national average; your quoted rate will differ" } } } : r;
    })();
  });

  // ── Affordability (28/36 DTI rule) ──

  registerLensAction("realestate", "calc-affordability", (_ctx, _artifact, params = {}) => {
    const grossIncome = Number(params.grossIncome);
    const monthlyDebts = Number(params.monthlyDebts ?? 0);
    const downPayment = Number(params.downPayment ?? 0);
    const rate = Number(params.rate ?? 7);
    const termYears = Number(params.termYears ?? 30);
    if (!Number.isFinite(grossIncome) || grossIncome <= 0) return { ok: false, error: "grossIncome must be > 0" };
    // Every input must be a real number in range; NaN / Infinity / "abc" / -1 used to return ok:true garbage.
    if (!(grossIncome <= MAX_MONEY)) return badNumber("grossIncome", "must be a finite amount");
    if (!Number.isFinite(monthlyDebts) || monthlyDebts < 0 || monthlyDebts > MAX_MONEY) return badNumber("monthlyDebts", "must be a finite amount >= 0");
    if (!Number.isFinite(downPayment) || downPayment < 0 || downPayment > MAX_MONEY) return badNumber("downPayment", "must be a finite amount >= 0");
    if (!Number.isFinite(rate) || rate < 0 || rate > 50) return badNumber("rate", "must be an annual percent between 0 and 50");
    if (!Number.isFinite(termYears) || termYears < 1 || termYears > 50) return badNumber("termYears", "must be between 1 and 50 years");
    const monthlyGross = grossIncome / 12;
    const maxFrontEnd = monthlyGross * 0.28; // 28% housing rule
    const maxBackEnd = monthlyGross * 0.36 - monthlyDebts; // 36% DTI minus debts
    const maxPITI = Math.min(maxFrontEnd, maxBackEnd);
    // Reverse mortgage formula to find max loan amount.
    // Assume 25% of monthly payment goes to taxes/insurance/PMI (rough heuristic).
    const piEquivalent = maxPITI * 0.75;
    const n = termYears * 12;
    const r = rate / 100 / 12;
    const maxLoan = r === 0 ? piEquivalent * n : piEquivalent * (Math.pow(1 + r, n) - 1) / (r * Math.pow(1 + r, n));
    const maxHomePrice = maxLoan + downPayment;
    let band;
    if (maxPITI < monthlyGross * 0.20) band = "comfortable";
    else if (maxPITI < monthlyGross * 0.30) band = "stretching";
    else band = "tight";
    return {
      ok: true,
      result: {
        monthlyGrossIncome: Math.round(monthlyGross * 100) / 100,
        maxFrontEnd: Math.round(maxFrontEnd * 100) / 100,
        maxBackEnd: Math.round(maxBackEnd * 100) / 100,
        maxPITI: Math.round(maxPITI * 100) / 100,
        maxLoanAmount: Math.round(maxLoan * 100) / 100,
        maxHomePrice: Math.round(maxHomePrice * 100) / 100,
        band,
        estimateOnly: true,
        assumptions: [
          ...(params.rate == null ? ["Rate 7% assumed — state rate to use your quoted rate"] : []),
          "25% of the housing payment assumed for taxes/insurance/PMI",
          "28/36 ratios are a rule of thumb, not a lender decision or pre-approval",
        ],
        formula: "28% front-end / 36% back-end DTI",
      },
    };
  });

  // ── Rent vs buy break-even ──

  registerLensAction("realestate", "calc-rent-vs-buy", (_ctx, _artifact, params = {}) => {
  try {
    const price = Number(params.price);
    const rent = Number(params.rent);
    const downPercent = Number(params.downPercent ?? 20);
    const rate = Number(params.rate ?? 7);
    const horizonYears = Math.min(40, Number(params.horizonYears ?? 10));
    const appreciation = Number(params.appreciation ?? 3); // %/yr
    const rentInflation = Number(params.rentInflation ?? 3);
    if (!Number.isFinite(price) || price <= 0) return { ok: false, error: "price must be > 0" };
    if (!Number.isFinite(rent) || rent <= 0) return { ok: false, error: "rent must be > 0" };

    const downPayment = price * downPercent / 100;
    const loanAmount = price - downPayment;
    const n = 30 * 12;
    const r = rate / 100 / 12;
    const monthlyPI = (loanAmount * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
    const monthlyOther = (price * 0.018) / 12; // tax+insurance+maintenance rough
    const monthlyBuy = monthlyPI + monthlyOther;

    let breakEvenYear = null;
    let buyCumulative = downPayment;
    let rentCumulative = 0;
    let currentRent = rent;
    let homeValue = price;
    const points = [];
    for (let year = 1; year <= horizonYears; year++) {
      buyCumulative += monthlyBuy * 12;
      rentCumulative += currentRent * 12;
      homeValue *= 1 + appreciation / 100;
      currentRent *= 1 + rentInflation / 100;
      const buyNet = buyCumulative - (homeValue - loanAmount); // subtract equity
      points.push({ year, buyNet: Math.round(buyNet), rentNet: Math.round(rentCumulative) });
      if (breakEvenYear === null && buyNet < rentCumulative) breakEvenYear = year;
    }
    return {
      ok: true,
      result: {
        breakEvenYear,
        monthlyBuyTotal: Math.round(monthlyBuy),
        monthlyRent: rent,
        chartPoints: points,
        estimateOnly: true,
        assumptions: [
          ...(params.rate == null ? ["Rate 7% assumed — state rate to use your quoted rate"] : []),
          ...(params.appreciation == null ? ["Appreciation 3%/yr assumed"] : []),
          ...(params.rentInflation == null ? ["Rent inflation 3%/yr assumed"] : []),
          "Taxes/insurance/maintenance approximated at 1.8% of price per year",
          "Past-style arithmetic on stated assumptions — not a prediction or advice",
        ],
        verdict: breakEvenYear
          ? `On these assumptions, buying breaks even after ${breakEvenYear} years.`
          : `On these assumptions, renting costs less over the ${horizonYears}-year horizon.`,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── Saved searches ──

  registerLensAction("realestate", "saved-searches-list", (ctx, _artifact, _params = {}) => {
    const s = getREState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const map = s.searches.get(userId);
    if (!map) return { ok: true, result: { searches: [] } };
    const searches = Array.from(map.values()).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return { ok: true, result: { searches } };
  });

  registerLensAction("realestate", "save-search", (ctx, _artifact, params = {}) => {
    const s = getREState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    const filters = params.filters && typeof params.filters === "object" ? params.filters : {};
    const alertCadence = ["never", "daily", "weekly", "instant"].includes(params.alertCadence) ? params.alertCadence : "weekly";
    const search = {
      id: nextREId("search"),
      name: name.slice(0, 80),
      filters,
      alertCadence,
      createdAt: new Date().toISOString(),
    };
    if (!s.searches.has(userId)) s.searches.set(userId, new Map());
    s.searches.get(userId).set(search.id, search);
    saveREState();
    return { ok: true, result: { search } };
  });

  registerLensAction("realestate", "delete-search", (ctx, _artifact, params = {}) => {
    const s = getREState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const id = String(params.id || "");
    const map = s.searches.get(userId);
    if (!map || !map.has(id)) return { ok: false, error: "not found" };
    map.delete(id);
    saveREState();
    return { ok: true, result: { deleted: id } };
  });

  // ── Neighborhood stats (real Census ACS + Census Geocoder) ──
  //
  // Two-step lookup: street address → census tract via the Census Geocoder
  // (free, no key), then tract → ACS 5-year demographic + economic data
  // (free, no key for non-bulk requests; production deploy can register a
  // free CENSUS_API_KEY at api.census.gov/data/key_signup.html to raise
  // the rate limit).
  //
  // Returns real demographics: median household income, population,
  // median age, education breakdown, housing tenure, commute time.

  registerLensAction("realestate", "neighborhood-stats", async (_ctx, _artifact, params = {}) => {
    const address = String(params.address || "").trim();
    if (!address) return { ok: false, error: "address required (e.g. '1600 Pennsylvania Ave NW, Washington, DC')" };
    try {
      // Step 1: Geocode address → tract
      const geocodeUrl = `https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress?address=${encodeURIComponent(address)}&benchmark=Public_AR_Current&vintage=Current_Current&format=json`;
      const geoR = await globalThis.fetch(geocodeUrl);
      if (!geoR.ok) return { ok: false, error: `census geocoder ${geoR.status}` };
      const geoData = await geoR.json();
      const match = (geoData?.result?.addressMatches || [])[0];
      if (!match) return { ok: false, error: `address not geocoded: '${address}'` };
      const tract = match.geographies?.["Census Tracts"]?.[0];
      if (!tract) return { ok: false, error: "address geocoded but no census tract resolved" };
      const stateFips = tract.STATE;
      const countyFips = tract.COUNTY;
      const tractFips = tract.TRACT;
      // Step 2: ACS 5-year data for that tract
      // Variables: B19013_001E (median household income),
      //   B01003_001E (total pop), B01002_001E (median age),
      //   B15003_022E (bachelor's degree count),
      //   B25003_002E (owner-occupied units), B25003_003E (renter-occupied),
      //   B08303_001E (commute aggregate)
      const vars = "NAME,B19013_001E,B01003_001E,B01002_001E,B15003_022E,B25003_002E,B25003_003E,B08303_001E";
      const apiKeyParam = process.env.CENSUS_API_KEY ? `&key=${encodeURIComponent(process.env.CENSUS_API_KEY)}` : "";
      const acsUrl = `https://api.census.gov/data/2022/acs/acs5?get=${vars}&for=tract:${tractFips}&in=state:${stateFips}+county:${countyFips}${apiKeyParam}`;
      const acsR = await globalThis.fetch(acsUrl);
      if (!acsR.ok) return { ok: false, error: `census ACS ${acsR.status}` };
      const acsData = await acsR.json();
      if (!Array.isArray(acsData) || acsData.length < 2) {
        return { ok: false, error: "no ACS data for tract" };
      }
      // Row 0 is headers, row 1 is data
      const headers = acsData[0];
      const row = acsData[1];
      const get = (name) => row[headers.indexOf(name)];
      // F5: the Census encodes "not available" as large negative
      // sentinels (-666666666 and kin). A sentinel is not a statistic:
      // normalize it to null so every measure follows the one
      // convention (null renders as no figure / "—"). Median age used
      // to pass the raw sentinel through and print as data.
      const acsNum = (name) => {
        const n = Number(get(name));
        return Number.isFinite(n) && n > -666666666 ? n : null;
      };
      const medianIncome = acsNum("B19013_001E");
      const totalPop = acsNum("B01003_001E");
      const medianAge = acsNum("B01002_001E");
      const bachelorsCount = acsNum("B15003_022E");
      const ownerOcc = acsNum("B25003_002E");
      const renterOcc = acsNum("B25003_003E");
      const totalHousing = ownerOcc != null && renterOcc != null ? ownerOcc + renterOcc : null;
      return {
        ok: true,
        result: {
          address,
          matchedAddress: match.matchedAddress,
          coords: { lat: match.coordinates?.y, lng: match.coordinates?.x },
          tract: { state: stateFips, county: countyFips, tract: tractFips, name: get("NAME") },
          demographics: {
            totalPopulation: totalPop,
            medianAge,
            bachelorsOrHigherCount: bachelorsCount,
            bachelorsOrHigherPct: totalPop != null && totalPop > 0 && bachelorsCount != null ? Math.round((bachelorsCount / totalPop) * 10000) / 100 : null,
          },
          economics: {
            medianHouseholdIncome: medianIncome,
            medianIncomeUSD: medianIncome > 0 ? `$${medianIncome.toLocaleString()}` : null,
          },
          housing: {
            ownerOccupiedUnits: ownerOcc,
            renterOccupiedUnits: renterOcc,
            totalUnits: totalHousing,
            ownerOccupiedPct: totalHousing > 0 ? Math.round((ownerOcc / totalHousing) * 10000) / 100 : null,
            renterOccupiedPct: totalHousing > 0 ? Math.round((renterOcc / totalHousing) * 10000) / 100 : null,
          },
          source: "Census ACS 5-year 2022 (free, US Census Bureau)",
          notes: process.env.CENSUS_API_KEY
            ? "Authed request (CENSUS_API_KEY set)"
            : "Unauthed request — register a free key at https://api.census.gov/data/key_signup.html to raise the rate limit",
        },
      };
    } catch (e) {
      return { ok: false, error: `neighborhood stats failed: ${e?.message || "network"}` };
    }
  });

  // ─── Full-app parity: Zillow/Redfin 2026 ────────────────────────────
  //
  // Adds: listings CRUD + search, favourites, tours, AVM (Zestimate-shape),
  // school + walk + commute scores, hot-home algorithm, AI conversational
  // search parser, side-by-side comparison, agent messaging, open houses,
  // property notes, dashboard summary.

  function uidRE(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function ensureREBucket(s, key, userId) {
    if (!s[key]) s[key] = new Map();
    if (!s[key].has(userId)) s[key].set(userId, []);
    return s[key].get(userId);
  }
  function reIsoDate(value) {
    if (value == null || value === "") return null;
    const s = String(value).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    const [y, m, d] = s.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return s;
  }
  function reOpenHouse(value) {
    if (!value || typeof value !== "object") return null;
    const date = reIsoDate(value.date);
    if (!date) return null;
    const startTime = /^\d{2}:\d{2}$/.test(String(value.startTime || "")) ? String(value.startTime) : null;
    const endTime = /^\d{2}:\d{2}$/.test(String(value.endTime || "")) ? String(value.endTime) : null;
    return { date, startTime, endTime };
  }

  // ── Listings CRUD ──────────────────────────────────────────────

  registerLensAction("realestate", "listings-list", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const all = ensureREBucket(s, "listings", userId);
    const sortBy = ["newest", "price_asc", "price_desc", "beds", "sqft"].includes(params.sortBy) ? params.sortBy : "newest";
    const sorted = [...all].sort((a, b) => {
      if (sortBy === "price_asc") return a.price - b.price;
      if (sortBy === "price_desc") return b.price - a.price;
      if (sortBy === "beds") return b.beds - a.beds;
      if (sortBy === "sqft") return b.sqft - a.sqft;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
    return { ok: true, result: { listings: sorted, total: sorted.length } };
  });

  registerLensAction("realestate", "listings-add", (ctx, _a, params = {}) => {
  try {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const address = String(params.address || "").trim();
    const title = String(params.title || "").trim();
    const price = Number(params.price);
    if (!address) return { ok: false, error: "address required" };
    if (title.length > 200) return { ok: false, error: "title too long (max 200 characters)" };
    if (!Number.isFinite(price) || price <= 0) return { ok: false, error: "price required" };
    if (price > LISTING_PRICE_MAX) return { ok: false, error: "price must be at most 100,000,000" };
    const listing = {
      id: uidRE("lst"),
      title,
      address,
      city: String(params.city || ""),
      state: String(params.state || ""),
      zip: String(params.zip || ""),
      price,
      beds: Math.max(0, Number(params.beds) || 0),
      baths: Math.max(0, Number(params.baths) || 0),
      sqft: Math.max(0, Number(params.sqft) || 0),
      lotSqft: Math.max(0, Number(params.lotSqft) || 0),
      yearBuilt: Number(params.yearBuilt) || null,
      annualTax: boundedNum(params.annualTax, { min: 0, max: MAX_MONEY }, null),
      assessedValue: boundedNum(params.assessedValue, { min: 0, max: MAX_MONEY }, null),
      millRatePct: boundedNum(params.millRatePct, { min: 0, max: 100 }, null),
      taxYear: Number.isInteger(Number(params.taxYear)) ? Number(params.taxYear) : null,
      openHouse: reOpenHouse(params.openHouse),
      kind: ["single_family", "condo", "townhouse", "multi_family", "land"].includes(params.kind) ? params.kind : "single_family",
      status: ["for_sale", "pending", "sold", "off_market"].includes(params.status) ? params.status : "for_sale",
      daysOnMarket: Math.max(0, Math.floor(finiteOrNull(params.daysOnMarket) ?? 0)),
      description: String(params.description || ""),
      lat: boundedNum(params.lat, { min: -90, max: 90 }, null),
      lng: boundedNum(params.lng, { min: -180, max: 180 }, null),
      imageUrl: String(params.imageUrl || ""),
      floorPlanUrl: /^https?:\/\//i.test(String(params.floorPlanUrl || "")) || String(params.floorPlanUrl || "").startsWith("data:image/") ? String(params.floorPlanUrl) : "",
      area: String(params.area || params.city || ""),
      sourceType: params.sourceType === "imported" ? "imported" : "recorded",
      sourceName: String(params.sourceName || ""),
      sourceDate: reIsoDate(params.sourceDate),
      sourceRef: String(params.sourceRef || ""),
      viewingOpen: params.viewingOpen === true,
      updatedAt: new Date().toISOString(),
      lastCheckedAt: null,
      priceHistory: Array.isArray(params.priceHistory) ? params.priceHistory : [{ date: new Date().toISOString().slice(0, 10), price, kind: "listed" }],
      createdAt: new Date().toISOString(),
    };
    ensureREBucket(s, "listings", userId).push(listing);
    saveREState();
    return { ok: true, result: { listing } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("realestate", "listings-get", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const id = String(params.id || "");
    const all = ensureREBucket(s, "listings", userId);
    const listing = all.find(l => l.id === id);
    if (!listing) return { ok: false, error: "listing not found" };
    return { ok: true, result: { listing } };
  });

  registerLensAction("realestate", "listings-delete", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const id = String(params.id || "");
    const all = ensureREBucket(s, "listings", userId);
    const idx = all.findIndex(l => l.id === id);
    if (idx < 0) return { ok: false, error: "listing not found" };
    all.splice(idx, 1);
    saveREState();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("realestate", "listings-search", (ctx, _a, params = {}) => {
  try {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const all = ensureREBucket(s, "listings", userId);
    const f = params.filters || {};
    const minPrice = Number(f.minPrice) || 0;
    const maxPrice = Number(f.maxPrice) || Infinity;
    const minBeds = Number(f.minBeds) || 0;
    const minBaths = Number(f.minBaths) || 0;
    const minSqft = Number(f.minSqft) || 0;
    const kinds = Array.isArray(f.kinds) ? f.kinds : null;
    const city = f.city ? String(f.city).toLowerCase() : null;
    const status = f.status || null;
    const matches = all.filter(l => {
      if (l.price < minPrice || l.price > maxPrice) return false;
      if (l.beds < minBeds) return false;
      if (l.baths < minBaths) return false;
      if (l.sqft < minSqft) return false;
      if (kinds && !kinds.includes(l.kind)) return false;
      if (city && !l.city.toLowerCase().includes(city)) return false;
      if (status && l.status !== status) return false;
      return true;
    });
    return { ok: true, result: { matches, total: matches.length, filters: f } };
    } catch (e) { return handlerFailure(e); }
});

  // ── Favourites ─────────────────────────────────────────────────

  registerLensAction("realestate", "favourites-list", (ctx, _a, _p = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const favIds = ensureREBucket(s, "favourites", userId);
    const all = ensureREBucket(s, "listings", userId);
    const favourites = favIds
      .map(id => all.find(l => l.id === id))
      .filter(Boolean);
    return { ok: true, result: { favourites, ids: favIds } };
  });

  registerLensAction("realestate", "favourites-toggle", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const id = String(params.id || "");
    if (!id) return { ok: false, error: "id required" };
    const favIds = ensureREBucket(s, "favourites", userId);
    const idx = favIds.indexOf(id);
    if (idx >= 0) { favIds.splice(idx, 1); saveREState(); return { ok: true, result: { id, favourited: false } }; }
    if (!ensureREBucket(s, "listings", userId).some(l => l.id === id)) return { ok: false, error: "place not found in your records" };
    favIds.push(id); saveREState();
    return { ok: true, result: { id, favourited: true } };
  });

  // ── Tour scheduling ────────────────────────────────────────────

  registerLensAction("realestate", "tours-list", (ctx, _a, _p = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const tours = ensureREBucket(s, "tours", userId);
    return { ok: true, result: { tours } };
  });

  registerLensAction("realestate", "tours-request", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const listingId = String(params.listingId || "");
    const date = String(params.date || "").slice(0, 10);
    const time = String(params.time || "12:00");
    const kind = ["in_person", "video", "self_tour"].includes(params.kind) ? params.kind : "in_person";
    if (!listingId || !date) return { ok: false, error: "listingId and date required" };
    const tour = {
      id: uidRE("tour"), listingId, date, time, kind,
      status: "requested",
      requestedAt: new Date().toISOString(),
      notes: String(params.notes || ""),
    };
    ensureREBucket(s, "tours", userId).push(tour);
    saveREState();
    return { ok: true, result: { tour } };
  });

  registerLensAction("realestate", "tours-cancel", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const id = String(params.id || "");
    const tours = ensureREBucket(s, "tours", userId);
    const t = tours.find(x => x.id === id);
    if (!t) return { ok: false, error: "tour not found" };
    t.status = "cancelled";
    saveREState();
    return { ok: true, result: { tour: t } };
  });

  // ── AVM / Zestimate-shape valuation ────────────────────────────

  registerLensAction("realestate", "avm-estimate", (_ctx, _a, params = {}) => {
    const sqft = Math.max(0, Number(params.sqft) || 0);
    const beds = Math.max(0, Number(params.beds) || 0);
    const baths = Math.max(0, Number(params.baths) || 0);
    const yearBuilt = Number(params.yearBuilt) || null;
    const lotSqft = Math.max(0, Number(params.lotSqft) || 0);
    const zipMedian = Math.max(0, Number(params.zipMedianPpsf) || 0);
    const condition = ["excellent", "good", "fair", "poor"].includes(params.condition) ? params.condition : null;
    if (sqft <= 0) return { ok: false, error: "sqft must be > 0" };
    if (zipMedian <= 0) return { ok: false, error: "zipMedianPpsf required — state the $/sqft basis and its source; no market figure is assumed" };
    const conditionMult = condition ? { excellent: 1.10, good: 1.00, fair: 0.90, poor: 0.78 }[condition] : 1;
    const ageYears = yearBuilt ? Math.max(0, new Date().getFullYear() - yearBuilt) : null;
    const ageDepreciation = ageYears == null ? 1 : Math.max(0.7, 1 - ageYears * 0.004);
    const bedBathBoost = 1 + (beds * 0.01) + (baths * 0.015);
    const lotPremium = lotSqft > 0 ? Math.min(0.10, lotSqft / 100000) : 0;
    const baseValue = sqft * zipMedian * conditionMult * ageDepreciation * bedBathBoost * (1 + lotPremium);
    const lowEstimate = baseValue * 0.92;
    const highEstimate = baseValue * 1.08;
    // F3: the printed confidence must be the delivered spread. The
    // bounds above are ±8%; this field said 0.02 and the surface
    // printed "±2%" over a ±8% range — the label overstated the
    // precision 4× on a figure people act on. 0.08 is the truth.
    const errorPct = 0.08;
    const rentYieldPct = Number(params.rentYieldPct);
    const monthlyRent = Number.isFinite(rentYieldPct) && rentYieldPct > 0 ? Math.round(baseValue * rentYieldPct / 100 / 12) : null;
    return {
      ok: true,
      result: {
        estimate: Math.round(baseValue),
        lowEstimate: Math.round(lowEstimate),
        highEstimate: Math.round(highEstimate),
        confidenceErrorPct: errorPct,
        pricePerSqft: Math.round(baseValue / sqft),
        rentEstimate: monthlyRent,
        estimateOnly: true,
        notAppraisal: true,
        assumptions: [
          `$/sqft basis ${zipMedian} as stated by the caller${params.zipMedianSource ? ` (source: ${String(params.zipMedianSource).slice(0, 120)})` : " — source not stated"}`,
          ...(condition ? [`Condition "${condition}" multiplier ${conditionMult}`] : ["Condition not stated — no condition adjustment"]),
          ...(yearBuilt ? [`Age adjustment from year built ${yearBuilt}`] : ["Year built not stated — no age adjustment"]),
          ...(monthlyRent == null ? ["No rent figure — state rentYieldPct (%/yr) to estimate one"] : [`Rent at stated ${rentYieldPct}%/yr yield`]),
          "Arithmetic on stated inputs, not an appraisal, valuation, or advice",
        ],
        inputs: { sqft, beds, baths, yearBuilt, lotSqft, condition, zipMedianPpsf: zipMedian },
        factors: { conditionMult, ageDepreciation: Math.round(ageDepreciation * 100) / 100, bedBathBoost: Math.round(bedBathBoost * 100) / 100, lotPremium: Math.round(lotPremium * 100) / 100 },
        notes: "Estimate from stated inputs only. Not an appraisal or a market valuation.",
      },
    };
  });

  // ── Comparative Market Analysis (CMA) ──────────────────────────
  //
  // HONESTY NOTE (docs/WAVE4_INVENTORY.md's `realestate` row / the
  // "closing the hard 20%" invariant): Concord has no MLS/market-wide
  // comps feed — no paid API (ATTOM/CoreLogic/etc.) is configured, and
  // wiring one is a separate DATA-SOURCING decision requiring
  // credentials this environment doesn't have. This is NOT a
  // professional MLS-wide CMA. It is a real, honest valuation built
  // ONLY from properties THIS USER has personally added to their own
  // tracked-listings bucket (the same `listings-add`/`listings-list`
  // data every other macro in this file reads/writes). If the user
  // hasn't tracked any real comparable properties, this macro says so
  // in plain language and returns zero fabricated comps/numbers — see
  // the `comps.length === 0` branch below.
  //
  // Comp-selection criteria (deliberately documented here, not hidden
  // in a black box):
  //   - same city (case-insensitive, trimmed)
  //   - same property `kind` (single_family / condo / townhouse / multi_family / land)
  //   - beds within ±CMA_BEDS_TOLERANCE of the subject
  //   - sqft within ±CMA_SQFT_TOLERANCE_PCT of the subject
  //   - sqft > 0 and price > 0 (both required to compute a $/sqft)
  //   - excludes the subject's own listing row when comparing against its own tracked bucket
  // Baths are NOT a hard filter (tracked users rarely have enough
  // volume to filter on three axes at once) but are surfaced on every
  // comp row so the human can judge fit themselves — transparent, not
  // silently dropped.
  //
  // Valuation math reuses the AVM condition-multiplier table
  // (`avm-estimate` above) for consistency across the lens: median
  // $/sqft across the real comps × subject sqft × condition
  // multiplier. Low/high bounds come from the comps' own min/max
  // $/sqft — the range is a function of the real comp spread, not an
  // invented confidence interval.

  const CMA_BEDS_TOLERANCE = 1;
  const CMA_SQFT_TOLERANCE_PCT = 0.25;
  const CMA_CONDITION_MULT = { excellent: 1.10, good: 1.00, fair: 0.90, poor: 0.78 };

  registerLensAction("realestate", "cma_generate", (ctx, _a, params = {}) => {
  try {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const allListings = ensureREBucket(s, "listings", userId);
    const condition = ["excellent", "good", "fair", "poor"].includes(params.condition) ? params.condition : "good";

    // ── Resolve the subject property: either an existing tracked
    //    listing, or raw specs passed directly. ──
    let subject;
    let subjectListingId = null;
    if (params.listingId) {
      const found = allListings.find(l => l.id === String(params.listingId));
      if (!found) return { ok: false, error: "subject listing not found in your tracked listings" };
      subjectListingId = found.id;
      subject = {
        address: found.address, city: found.city, kind: found.kind,
        beds: found.beds, baths: found.baths, sqft: found.sqft, condition,
      };
    } else {
      const city = String(params.city || "").trim();
      const kind = ["single_family", "condo", "townhouse", "multi_family", "land"].includes(params.kind) ? params.kind : "single_family";
      const beds = Math.max(0, Number(params.beds) || 0);
      const baths = Math.max(0, Number(params.baths) || 0);
      const sqft = Math.max(0, Number(params.sqft) || 0);
      if (!city) return { ok: false, error: "city required (or pass an existing listingId)" };
      if (sqft <= 0) return { ok: false, error: "sqft must be > 0 (or pass an existing listingId)" };
      subject = { address: String(params.address || "").trim() || null, city, kind, beds, baths, sqft, condition };
    }
    if (!subject.sqft || subject.sqft <= 0) {
      return { ok: false, error: "subject sqft must be > 0 to compute a $/sqft valuation" };
    }

    // ── Select real comps from the user's own tracked listings ──
    const subjectCity = String(subject.city || "").trim().toLowerCase();
    const comps = allListings.filter(l => {
      if (subjectListingId && l.id === subjectListingId) return false;
      if (!l.sqft || l.sqft <= 0 || !l.price || l.price <= 0) return false;
      if (String(l.city || "").trim().toLowerCase() !== subjectCity) return false;
      if (l.kind !== subject.kind) return false;
      if (Math.abs((l.beds || 0) - subject.beds) > CMA_BEDS_TOLERANCE) return false;
      const sqftDiffPct = Math.abs(l.sqft - subject.sqft) / subject.sqft;
      if (sqftDiffPct > CMA_SQFT_TOLERANCE_PCT) return false;
      return true;
    }).map(l => ({
      id: l.id, address: l.address, city: l.city, kind: l.kind,
      beds: l.beds, baths: l.baths, sqft: l.sqft, price: l.price,
      status: l.status, daysOnMarket: l.daysOnMarket,
      pricePerSqft: Math.round((l.price / l.sqft) * 100) / 100,
    }));

    if (comps.length === 0) {
      return {
        ok: true,
        result: {
          subject, comps: [], compCount: 0, valuation: null,
          methodology: `Looked for tracked listings in "${subject.city || "the subject's city"}" matching kind=${subject.kind}, beds within ±${CMA_BEDS_TOLERANCE}, and sqft within ±${Math.round(CMA_SQFT_TOLERANCE_PCT * 100)}% — found none.`,
          message: "No comparable listings tracked yet — add some in the Listings tab to generate a CMA.",
        },
      };
    }

    // ── Median/average/min/max $/sqft across the real comps ──
    const ppsfList = comps.map(c => c.pricePerSqft).sort((a, b) => a - b);
    const mid = Math.floor(ppsfList.length / 2);
    const medianPpsf = ppsfList.length % 2 === 0 ? (ppsfList[mid - 1] + ppsfList[mid]) / 2 : ppsfList[mid];
    const avgPpsf = ppsfList.reduce((sum, v) => sum + v, 0) / ppsfList.length;
    const minPpsf = ppsfList[0];
    const maxPpsf = ppsfList[ppsfList.length - 1];

    const conditionMult = CMA_CONDITION_MULT[subject.condition] || 1.0;
    const estimate = medianPpsf * subject.sqft * conditionMult;
    const lowEstimate = minPpsf * subject.sqft * conditionMult;
    const highEstimate = maxPpsf * subject.sqft * conditionMult;

    return {
      ok: true,
      result: {
        subject, comps, compCount: comps.length,
        valuation: {
          medianPricePerSqft: Math.round(medianPpsf * 100) / 100,
          averagePricePerSqft: Math.round(avgPpsf * 100) / 100,
          minPricePerSqft: minPpsf,
          maxPricePerSqft: maxPpsf,
          conditionMult,
          estimate: Math.round(estimate),
          lowEstimate: Math.round(lowEstimate),
          highEstimate: Math.round(highEstimate),
          formula: "estimate = median($/sqft across comps) × subject sqft × condition multiplier; low/high use the comps' own min/max $/sqft",
        },
        methodology: `Based on ${comps.length} comparable listing${comps.length === 1 ? "" : "s"} you're tracking in ${subject.city}, matched on kind=${subject.kind}, beds within ±${CMA_BEDS_TOLERANCE}, sqft within ±${Math.round(CMA_SQFT_TOLERANCE_PCT * 100)}%. This reflects only properties you've personally added to your tracked listings — it is NOT an MLS-wide professional CMA.`,
      },
    };
    } catch (e) { return handlerFailure(e); }
  });

  // ── School / walk / commute: real providers, or an honest miss ──
  //
  // Never hash an address into a rating, a school name, or a commute.
  // A missing key returns { available:false, reason } and no numbers.

  function providerUnavailable(reason, envVar) {
    const result = { available: false, reason };
    if (envVar) result.envVar = envVar;
    return { ok: true, result };
  }

  function finiteProviderNumber(v) {
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() !== "") {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
    return null;
  }

  async function geocodeUsAddress(address) {
    const geocodeUrl = `https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress?address=${encodeURIComponent(address)}&benchmark=Public_AR_Current&vintage=Current_Current&format=json`;
    const geoR = await globalThis.fetch(geocodeUrl);
    if (!geoR.ok) return null;
    const geoData = await geoR.json();
    const match = (geoData?.result?.addressMatches || [])[0];
    const lat = Number(match?.coordinates?.y);
    const lng = Number(match?.coordinates?.x);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng };
  }

  registerLensAction("realestate", "school-ratings", async (_ctx, _a, params = {}) => {
    const address = String(params.address || "").trim();
    if (!address) return { ok: false, error: "address required" };
    const key = String(process.env.GREATSCHOOLS_API_KEY || "").trim();
    if (!key) return providerUnavailable("greatschools_not_configured", "GREATSCHOOLS_API_KEY");
    try {
      const coords = await geocodeUsAddress(address);
      if (!coords) return providerUnavailable("address_not_geocoded");
      const url = `https://gs-api.greatschools.org/nearby-schools?lat=${encodeURIComponent(coords.lat)}&lon=${encodeURIComponent(coords.lng)}&limit=12&distance=5`;
      const r = await globalThis.fetch(url, { headers: { "x-api-key": key, Accept: "application/json" } });
      if (!r.ok) return providerUnavailable("greatschools_unavailable");
      const data = await r.json();
      const raw = Array.isArray(data?.schools) ? data.schools
        : Array.isArray(data?.data?.schools) ? data.data.schools
        : null;
      if (!raw) return providerUnavailable("greatschools_unavailable");
      const schools = [];
      for (const s of raw) {
        const name = typeof s?.name === "string" ? s.name.trim() : "";
        if (!name) continue;
        const row = { name };
        const kind = typeof s["level-codes"] === "string" && s["level-codes"].trim()
          ? s["level-codes"].trim()
          : (typeof s.level === "string" ? s.level.trim() : "");
        if (kind) row.kind = kind;
        const rating = finiteProviderNumber(s.rating);
        if (rating != null) row.rating = rating;
        const distance = finiteProviderNumber(s.distance);
        if (distance != null) row.distance = Math.round(distance * 10) / 10;
        schools.push(row);
      }
      const ratings = schools.map((s) => s.rating).filter((n) => typeof n === "number");
      const district = raw.find((s) => typeof s?.["district-name"] === "string" && s["district-name"].trim());
      const result = { available: true, schools, source: "greatschools" };
      if (ratings.length) {
        result.averageRating = Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10;
      }
      if (district) result.districtName = district["district-name"].trim();
      return { ok: true, result };
    } catch {
      return providerUnavailable("greatschools_unavailable");
    }
  });

  registerLensAction("realestate", "walk-score", async (_ctx, _a, params = {}) => {
    const address = String(params.address || "").trim();
    if (!address) return { ok: false, error: "address required" };
    const key = String(process.env.WALKSCORE_API_KEY || "").trim();
    if (!key) return providerUnavailable("walkscore_not_configured", "WALKSCORE_API_KEY");
    try {
      const coords = await geocodeUsAddress(address);
      if (!coords) return providerUnavailable("address_not_geocoded");
      const url = `https://api.walkscore.com/score?format=json&address=${encodeURIComponent(address)}&lat=${encodeURIComponent(coords.lat)}&lon=${encodeURIComponent(coords.lng)}&transit=1&bike=1&wsapikey=${encodeURIComponent(key)}`;
      const r = await globalThis.fetch(url, { headers: { Accept: "application/json" } });
      if (!r.ok) return providerUnavailable("walkscore_unavailable");
      const data = await r.json();
      if (Number(data?.status) !== 1) return providerUnavailable("walkscore_unavailable");
      const result = { available: true, source: "walkscore" };
      const walk = finiteProviderNumber(data.walkscore);
      if (walk != null) result.walkScore = walk;
      if (typeof data.description === "string" && data.description.trim()) result.walkDesc = data.description.trim();
      const transit = finiteProviderNumber(data?.transit?.score);
      if (transit != null) result.transitScore = transit;
      if (typeof data?.transit?.description === "string" && data.transit.description.trim()) result.transitDesc = data.transit.description.trim();
      const bike = finiteProviderNumber(data?.bike?.score);
      if (bike != null) result.bikeScore = bike;
      if (typeof data?.bike?.description === "string" && data.bike.description.trim()) result.bikeDesc = data.bike.description.trim();
      if (result.walkScore == null && result.transitScore == null && result.bikeScore == null) {
        return providerUnavailable("walkscore_unavailable");
      }
      return { ok: true, result };
    } catch {
      return providerUnavailable("walkscore_unavailable");
    }
  });

  const COMMUTE_MODES = { drive: "driving", transit: "transit", bike: "bicycling", walk: "walking" };

  registerLensAction("realestate", "commute-estimate", async (_ctx, _a, params = {}) => {
    const from = String(params.from || "").trim();
    const to = String(params.to || "").trim();
    const mode = Object.prototype.hasOwnProperty.call(COMMUTE_MODES, params.mode) ? params.mode : "drive";
    if (!from || !to) return { ok: false, error: "from and to required" };
    const key = String(process.env.GOOGLE_MAPS_API_KEY || "").trim();
    if (!key) return providerUnavailable("routing_not_configured", "GOOGLE_MAPS_API_KEY");
    try {
      const url = `https://maps.googleapis.com/maps/api/distancematrix/json?origins=${encodeURIComponent(from)}&destinations=${encodeURIComponent(to)}&mode=${COMMUTE_MODES[mode]}&key=${encodeURIComponent(key)}`;
      const r = await globalThis.fetch(url, { headers: { Accept: "application/json" } });
      if (!r.ok) return providerUnavailable("routing_unavailable");
      const data = await r.json();
      const el = data?.rows?.[0]?.elements?.[0];
      if (data?.status !== "OK" || el?.status !== "OK") return providerUnavailable("routing_unavailable");
      const seconds = finiteProviderNumber(el?.duration?.value);
      const meters = finiteProviderNumber(el?.distance?.value);
      if (seconds == null || meters == null) return providerUnavailable("routing_unavailable");
      const result = {
        available: true,
        source: "google-distance-matrix",
        mode,
        minutes: Math.round(seconds / 60),
        distanceMi: Math.round((meters / 1609.344) * 10) / 10,
      };
      const trafficSeconds = finiteProviderNumber(el?.duration_in_traffic?.value);
      if (trafficSeconds != null) result.rushHourMinutes = Math.round(trafficSeconds / 60);
      return { ok: true, result };
    } catch {
      return providerUnavailable("routing_unavailable");
    }
  });

  // ── Hot-home algorithm (Redfin-shape) ──────────────────────────

  registerLensAction("realestate", "hot-score", (ctx, _a, params = {}) => {
  try {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const id = String(params.listingId || "");
    if (!id) return { ok: false, error: "listingId required" };
    const listing = ensureREBucket(s, "listings", userId).find(l => l.id === id);
    if (!listing) return { ok: false, error: "listing not found" };
    let score = 50;
    // F6: the score's basis travels with it — the surface prints the
    // breakdown, so a fresh listing's 75 reads as what it is (a
    // freshness bonus over the base), not as market heat.
    const basis = { base: 50, marketAge: 0, priceDrop: 0, tours: 0, favourite: 0 };
    if (listing.daysOnMarket < 3) { score += 25; basis.marketAge = 25; }
    else if (listing.daysOnMarket < 7) { score += 15; basis.marketAge = 15; }
    else if (listing.daysOnMarket > 30) { score -= 15; basis.marketAge = -15; }
    else if (listing.daysOnMarket > 60) { score -= 25; basis.marketAge = -25; }
    const hist = listing.priceHistory || [];
    if (hist.length >= 2) {
      const first = hist[0].price;
      const last = hist[hist.length - 1].price;
      if (last < first) { score -= 10; basis.priceDrop = -10; }
    }
    const tours = ensureREBucket(s, "tours", userId).filter(t => t.listingId === id);
    basis.tours = Math.min(20, tours.length * 5);
    score += basis.tours;
    const favIds = ensureREBucket(s, "favourites", userId);
    if (favIds.includes(id)) { score += 5; basis.favourite = 5; }
    score = Math.max(0, Math.min(100, score));
    const tag = score >= 80 ? "🔥 Very hot" : score >= 65 ? "🔥 Hot" : score >= 45 ? "Warm" : "Cooling";
    return { ok: true, result: { listingId: id, score, tag, daysOnMarket: listing.daysOnMarket, tourCount: tours.length, basis } };
    } catch (e) { return handlerFailure(e); }
});

  // ── AI conversational search parser ────────────────────────────

  registerLensAction("realestate", "parse-search-query", (_ctx, _a, params = {}) => {
    const query = String(params.query || "").toLowerCase();
    if (!query.trim()) return { ok: false, error: "query required" };
    const filters = {};
    let bedM = query.match(/(\d+)\s*\+?\s*(?:bed|br|bedroom)/);
    if (bedM) filters.minBeds = Number(bedM[1]);
    let bathM = query.match(/(\d+)\s*\+?\s*(?:bath|ba|bathroom)/);
    if (bathM) filters.minBaths = Number(bathM[1]);
    let priceUnder = query.match(/under\s*\$?(\d+)\s*(k|m)?/);
    if (priceUnder) filters.maxPrice = Number(priceUnder[1]) * (priceUnder[2] === "m" ? 1_000_000 : priceUnder[2] === "k" ? 1_000 : 1);
    let priceOver = query.match(/over\s*\$?(\d+)\s*(k|m)?/);
    if (priceOver) filters.minPrice = Number(priceOver[1]) * (priceOver[2] === "m" ? 1_000_000 : priceOver[2] === "k" ? 1_000 : 1);
    let sqftM = query.match(/(\d+)\s*\+?\s*(?:sq\s*ft|sqft|square\s*feet)/);
    if (sqftM) filters.minSqft = Number(sqftM[1]);
    const kinds = [];
    if (/condo/.test(query)) kinds.push("condo");
    if (/townhouse|townhome/.test(query)) kinds.push("townhouse");
    if (/single\s*family|sfh|house/.test(query)) kinds.push("single_family");
    if (/multi\s*family|duplex|triplex/.test(query)) kinds.push("multi_family");
    if (kinds.length > 0) filters.kinds = kinds;
    let cityM = query.match(/\bin\s+([a-z][a-z\s]{1,30}?)(?=\s+(?:with|near|and|under|over|that|having)|[,.]|$)/);
    if (cityM) filters.city = cityM[1].trim();
    const tags = [];
    if (/pool/.test(query)) tags.push("pool");
    if (/garage/.test(query)) tags.push("garage");
    if (/yard|backyard/.test(query)) tags.push("yard");
    if (/walkable|walk\s*score/.test(query)) tags.push("walkable");
    return {
      ok: true,
      result: { filters, tags, query, parsedFieldCount: Object.keys(filters).length + tags.length },
    };
  });

  // ── Side-by-side comparison ────────────────────────────────────

  registerLensAction("realestate", "compare", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const ids = Array.isArray(params.ids) ? params.ids.slice(0, 4) : [];
    if (ids.length < 2) return { ok: false, error: "at least 2 listing ids required" };
    const all = ensureREBucket(s, "listings", userId);
    const listings = ids.map(id => all.find(l => l.id === id)).filter(Boolean);
    if (listings.length < 2) return { ok: false, error: "could not resolve listings" };
    const rows = [
      { field: "Price", values: listings.map(l => l.price) },
      { field: "Beds", values: listings.map(l => l.beds) },
      { field: "Baths", values: listings.map(l => l.baths) },
      { field: "Sqft", values: listings.map(l => l.sqft) },
      { field: "$/Sqft", values: listings.map(l => l.sqft > 0 ? Math.round(l.price / l.sqft) : null) },
      { field: "Year built", values: listings.map(l => l.yearBuilt) },
      { field: "Days on market", values: listings.map(l => l.daysOnMarket) },
      { field: "Kind", values: listings.map(l => l.kind) },
    ];
    return { ok: true, result: { listings, rows } };
  });

  // ── Agent messaging ────────────────────────────────────────────

  registerLensAction("realestate", "agents-list", (ctx, _a, _p = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const agents = ensureREBucket(s, "agents", userId);
    return { ok: true, result: { agents } };
  });

  registerLensAction("realestate", "agents-add", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    const agent = {
      id: uidRE("agent"), name,
      brokerage: String(params.brokerage || ""),
      phone: String(params.phone || ""),
      email: String(params.email || ""),
      rating: params.rating == null || params.rating === "" ? null : Math.max(0, Math.min(5, Number(params.rating) || 0)),
      reviewCount: params.reviewCount == null || params.reviewCount === "" ? null : Math.max(0, Math.floor(finiteOrNull(params.reviewCount) ?? 0)),
      addedAt: new Date().toISOString(),
    };
    ensureREBucket(s, "agents", userId).push(agent);
    saveREState();
    return { ok: true, result: { agent } };
  });

  registerLensAction("realestate", "agent-message", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const agentId = String(params.agentId || "");
    const text = String(params.text || "").trim();
    if (!agentId || !text) return { ok: false, error: "agentId and text required" };
    const msg = {
      id: uidRE("msg"), agentId, text,
      from: "user",
      delivered: false,
      recordedOnly: true,
      note: "Recorded in Concord only — nothing was sent to the agent.",
      timestamp: new Date().toISOString(),
      listingId: params.listingId ? String(params.listingId) : null,
    };
    ensureREBucket(s, "messages", userId).push(msg);
    saveREState();
    return { ok: true, result: { message: msg } };
  });

  registerLensAction("realestate", "messages-list", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const agentId = params.agentId ? String(params.agentId) : null;
    const all = ensureREBucket(s, "messages", userId);
    const messages = agentId ? all.filter(m => m.agentId === agentId) : all;
    return { ok: true, result: { messages } };
  });

  // ── Open house calendar ────────────────────────────────────────

  registerLensAction("realestate", "open-houses-upcoming", (ctx, _a, params = {}) => {
  try {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const days = Math.max(1, Math.min(30, Number(params.days) || 14));
    const all = ensureREBucket(s, "listings", userId).filter(l => l.status === "for_sale");
    const today = new Date().toISOString().slice(0, 10);
    const todayMs = Date.parse(`${today}T00:00:00Z`);
    const events = [];
    let undated = 0;
    for (const l of all) {
      const house = reOpenHouse(l.openHouse);
      if (!house) { undated += 1; continue; }
      const dayOffset = (Date.parse(`${house.date}T00:00:00Z`) - todayMs) / 86400000;
      if (dayOffset < 0 || dayOffset > days) continue;
      events.push({
        listingId: l.id,
        address: l.address,
        date: house.date,
        startTime: house.startTime,
        endTime: house.endTime,
        price: l.price,
      });
    }
    events.sort((a, b) => a.date.localeCompare(b.date));
    const unavailable = events.length === 0 && undated > 0 ? "no open-house dates on file" : null;
    return { ok: true, result: { events, days, unavailable } };
    } catch (e) { return handlerFailure(e); }
});

  // ── Per-listing private notes ──────────────────────────────────

  registerLensAction("realestate", "notes-list", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const listingId = params.listingId ? String(params.listingId) : null;
    const all = ensureREBucket(s, "notes", userId);
    const notes = listingId ? all.filter(n => n.listingId === listingId) : all;
    return { ok: true, result: { notes } };
  });

  registerLensAction("realestate", "notes-save", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const listingId = String(params.listingId || "");
    const text = String(params.text || "").trim();
    if (!listingId || !text) return { ok: false, error: "listingId and text required" };
    const note = {
      id: uidRE("note"), listingId, text,
      timestamp: new Date().toISOString(),
    };
    ensureREBucket(s, "notes", userId).push(note);
    saveREState();
    return { ok: true, result: { note } };
  });

  registerLensAction("realestate", "notes-delete", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const id = String(params.id || "");
    const notes = ensureREBucket(s, "notes", userId);
    const idx = notes.findIndex(n => n.id === id);
    if (idx < 0) return { ok: false, error: "note not found" };
    notes.splice(idx, 1);
    saveREState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Dashboard summary (RealtorShell data source) ───────────────

  registerLensAction("realestate", "dashboard-summary", (ctx, _a, _p = {}) => {
  try {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const listings = ensureREBucket(s, "listings", userId);
    const favIds = ensureREBucket(s, "favourites", userId);
    const tours = ensureREBucket(s, "tours", userId);
    const searches = s.searches?.get(userId) ? Array.from(s.searches.get(userId).values()) : [];
    const messages = ensureREBucket(s, "messages", userId);
    const forSale = listings.filter(l => l.status === "for_sale");
    const medianPrice = forSale.length > 0
      ? [...forSale.map(l => l.price)].sort((a, b) => a - b)[Math.floor(forSale.length / 2)]
      : 0;
    return {
      ok: true,
      result: {
        totalListings: listings.length,
        forSaleCount: forSale.length,
        favouriteCount: favIds.length,
        upcomingTourCount: tours.filter(t => t.status === "requested").length,
        savedSearchCount: searches.length,
        unreadMessageCount: null,
        recordedMessageCount: messages.length,
        medianListPrice: medianPrice,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ─── 2026 Zillow-parity backlog ──────────────────────────────────
  //
  // Adds the consumer-facing essentials still missing vs Zillow/Redfin:
  // interactive map / draw-area search, per-listing photo galleries +
  // virtual tours, Zestimate-style price-history time series, mortgage
  // pre-approval / lender-connect flow, saved-search alert checks,
  // full property detail (tax history + lot + similar homes), and a
  // contact-agent lead form with scheduling.

  // ── Interactive map: draw-area / bounding-box search ───────────────

  registerLensAction("realestate", "listings-in-bounds", (ctx, _a, params = {}) => {
  try {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const b = params.bounds || {};
    const north = Number(b.north);
    const south = Number(b.south);
    const east = Number(b.east);
    const west = Number(b.west);
    if (![north, south, east, west].every(Number.isFinite)) {
      return { ok: false, error: "bounds {north,south,east,west} required" };
    }
    if (north <= south) return { ok: false, error: "north must be > south" };
    const f = params.filters || {};
    const minPrice = Number(f.minPrice) || 0;
    const maxPrice = Number(f.maxPrice) || Infinity;
    const minBeds = Number(f.minBeds) || 0;
    const all = ensureREBucket(s, "listings", userId);
    const withCoords = all.filter(l => Number.isFinite(l.lat) && Number.isFinite(l.lng));
    const inBox = withCoords.filter(l => {
      if (l.lat > north || l.lat < south) return false;
      // Handle the antimeridian-free common case (west <= east).
      if (west <= east) { if (l.lng < west || l.lng > east) return false; }
      else { if (l.lng < west && l.lng > east) return false; }
      if (l.price < minPrice || l.price > maxPrice) return false;
      if (l.beds < minBeds) return false;
      return true;
    });
    return {
      ok: true,
      result: {
        listings: inBox,
        total: inBox.length,
        withoutCoords: all.length - withCoords.length,
        bounds: { north, south, east, west },
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── Per-listing photo gallery + virtual tour ──────────────────────

  function findListing(s, userId, id) {
    return ensureREBucket(s, "listings", userId).find(l => l.id === id) || null;
  }

  registerLensAction("realestate", "listing-photos-list", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const listing = findListing(s, userId, String(params.listingId || ""));
    if (!listing) return { ok: false, error: "listing not found" };
    return {
      ok: true,
      result: {
        photos: Array.isArray(listing.photos) ? listing.photos : [],
        virtualTourUrl: listing.virtualTourUrl || "",
      },
    };
  });

  registerLensAction("realestate", "listing-photos-add", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const listing = findListing(s, userId, String(params.listingId || ""));
    if (!listing) return { ok: false, error: "listing not found" };
    const url = String(params.url || "").trim();
    if (!url) return { ok: false, error: "url required" };
    if (!/^https?:\/\//i.test(url) && !url.startsWith("data:image/")) {
      return { ok: false, error: "url must be an http(s) URL or data:image" };
    }
    if (!Array.isArray(listing.photos)) listing.photos = [];
    const photo = {
      id: uidRE("photo"),
      url,
      caption: String(params.caption || "").slice(0, 160),
      room: String(params.room || "").slice(0, 40),
      addedAt: new Date().toISOString(),
    };
    listing.photos.push(photo);
    if (listing.photos.length === 1) listing.imageUrl = url;
    saveREState();
    return { ok: true, result: { photo, photoCount: listing.photos.length } };
  });

  registerLensAction("realestate", "listing-photos-delete", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const listing = findListing(s, userId, String(params.listingId || ""));
    if (!listing) return { ok: false, error: "listing not found" };
    const id = String(params.photoId || "");
    const arr = Array.isArray(listing.photos) ? listing.photos : [];
    const idx = arr.findIndex(p => p.id === id);
    if (idx < 0) return { ok: false, error: "photo not found" };
    arr.splice(idx, 1);
    listing.imageUrl = arr[0]?.url || "";
    saveREState();
    return { ok: true, result: { photoId: id, deleted: true, photoCount: arr.length } };
  });

  registerLensAction("realestate", "listing-tour-set", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const listing = findListing(s, userId, String(params.listingId || ""));
    if (!listing) return { ok: false, error: "listing not found" };
    const url = String(params.virtualTourUrl || "").trim();
    if (url && !/^https?:\/\//i.test(url)) return { ok: false, error: "virtualTourUrl must be an http(s) URL" };
    listing.virtualTourUrl = url;
    saveREState();
    return { ok: true, result: { listingId: listing.id, virtualTourUrl: url } };
  });

  // ── Price history time series (Zestimate-style) ───────────────────

  registerLensAction("realestate", "price-history-add", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const listing = findListing(s, userId, String(params.listingId || ""));
    if (!listing) return { ok: false, error: "listing not found" };
    const price = Number(params.price);
    if (!Number.isFinite(price) || price <= 0) return { ok: false, error: "price required" };
    if (price > LISTING_PRICE_MAX) return { ok: false, error: "price must be at most 100,000,000" };
    const kind = ["listed", "price_change", "pending", "sold", "relisted", "estimate"].includes(params.kind)
      ? params.kind : "price_change";
    const date = String(params.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    if (!Array.isArray(listing.priceHistory)) listing.priceHistory = [];
    const entry = { id: uidRE("ph"), date, price, kind };
    listing.priceHistory.push(entry);
    listing.priceHistory.sort((a, b) => a.date.localeCompare(b.date));
    if (kind === "price_change" || kind === "relisted" || kind === "listed") listing.price = price;
    saveREState();
    return { ok: true, result: { entry, history: listing.priceHistory } };
  });

  registerLensAction("realestate", "price-history", (ctx, _a, params = {}) => {
  try {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const listing = findListing(s, userId, String(params.listingId || ""));
    if (!listing) return { ok: false, error: "listing not found" };
    const history = (Array.isArray(listing.priceHistory) ? listing.priceHistory : [])
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date));
    let totalChangePct = 0, firstPrice = 0, lastPrice = 0, lowestPrice = 0, highestPrice = 0;
    if (history.length > 0) {
      firstPrice = history[0].price;
      lastPrice = history[history.length - 1].price;
      lowestPrice = Math.min(...history.map(h => h.price));
      highestPrice = Math.max(...history.map(h => h.price));
      totalChangePct = firstPrice > 0
        ? Math.round(((lastPrice - firstPrice) / firstPrice) * 10000) / 100 : 0;
    }
    return {
      ok: true,
      result: {
        listingId: listing.id,
        address: listing.address,
        history,
        firstPrice, lastPrice, lowestPrice, highestPrice,
        totalChangePct,
        pricePerSqft: listing.sqft > 0 ? Math.round(lastPrice / listing.sqft) : null,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── Mortgage pre-approval / lender connect flow ───────────────────

  registerLensAction("realestate", "lenders-list", (ctx, _a, _p = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const lenders = ensureREBucket(s, "lenders", userId);
    return { ok: true, result: { lenders } };
  });

  registerLensAction("realestate", "lenders-add", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    const lender = {
      id: uidRE("lender"),
      name: name.slice(0, 80),
      loanType: ["conventional", "fha", "va", "usda", "jumbo"].includes(params.loanType) ? params.loanType : "conventional",
      quotedRate: Math.max(0, Math.min(30, Number(params.quotedRate) || 0)),
      phone: String(params.phone || ""),
      email: String(params.email || ""),
      nmlsId: String(params.nmlsId || ""),
      addedAt: new Date().toISOString(),
    };
    ensureREBucket(s, "lenders", userId).push(lender);
    saveREState();
    return { ok: true, result: { lender } };
  });

  registerLensAction("realestate", "preapproval-request", (ctx, _a, params = {}) => {
  try {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const lenderId = String(params.lenderId || "");
    const lender = ensureREBucket(s, "lenders", userId).find(l => l.id === lenderId);
    if (!lender) return { ok: false, error: "lender not found — add a lender first" };
    const annualIncome = Number(params.annualIncome);
    const monthlyDebts = Math.max(0, Number(params.monthlyDebts) || 0);
    const downPayment = Math.max(0, Number(params.downPayment) || 0);
    const creditScore = Math.max(300, Math.min(850, Number(params.creditScore) || 0));
    if (!Number.isFinite(annualIncome) || annualIncome <= 0) return { ok: false, error: "annualIncome must be > 0" };
    if (creditScore < 300) return { ok: false, error: "creditScore required (300-850)" };
    // 28/36 DTI arithmetic at the lender's stated quoted rate. No rate
    // is assumed, and the result is an estimate — never a lender decision.
    if (!(lender.quotedRate > 0)) return { ok: false, error: "lender quotedRate required — no interest rate is assumed" };
    const rate = lender.quotedRate;
    const monthlyGross = annualIncome / 12;
    const maxPITI = Math.min(monthlyGross * 0.28, monthlyGross * 0.36 - monthlyDebts);
    const piEquivalent = Math.max(0, maxPITI * 0.75);
    const n = 30 * 12;
    const r = rate / 100 / 12;
    const maxLoan = r === 0 ? piEquivalent * n
      : piEquivalent * (Math.pow(1 + r, n) - 1) / (r * Math.pow(1 + r, n));
    const maxHomePrice = maxLoan + downPayment;
    let tier;
    if (creditScore >= 740) tier = "excellent";
    else if (creditScore >= 670) tier = "good";
    else if (creditScore >= 580) tier = "fair";
    else tier = "poor";
    const status = "estimate_only";
    const preapproval = {
      id: uidRE("preapp"),
      lenderId, lenderName: lender.name,
      loanType: lender.loanType,
      annualIncome, monthlyDebts, downPayment, creditScore, creditTier: tier,
      rate,
      maxLoanAmount: Math.round(maxLoan),
      maxHomePrice: Math.round(maxHomePrice),
      maxMonthlyPayment: Math.round(maxPITI),
      status,
      isPreapproval: false,
      decision: null,
      estimateOnly: true,
      assumptions: ["28/36 DTI rule of thumb", "25% of housing payment assumed for taxes/insurance/PMI", `Rate ${rate}% as recorded for this lender`, "Not a pre-approval, approval, or lender decision — only a lender can decide"],
      requestedAt: new Date().toISOString(),
      expiresAt: null,
    };
    ensureREBucket(s, "preapprovals", userId).push(preapproval);
    saveREState();
    return { ok: true, result: { preapproval } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("realestate", "preapprovals-list", (ctx, _a, _p = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const preapprovals = ensureREBucket(s, "preapprovals", userId)
      .slice()
      .sort((a, b) => new Date(b.requestedAt).getTime() - new Date(a.requestedAt).getTime());
    return { ok: true, result: { preapprovals } };
  });

  // ── Saved-search alerts: find new listings matching a saved search ─

  registerLensAction("realestate", "saved-search-check-alerts", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const searchId = String(params.searchId || "");
    const map = s.searches.get(userId);
    const search = map ? map.get(searchId) : null;
    if (!search) return { ok: false, error: "saved search not found" };
    const f = search.filters || {};
    const minPrice = Number(f.minPrice) || 0;
    const maxPrice = Number(f.maxPrice) || Infinity;
    const minBeds = Number(f.minBeds) || 0;
    const minBaths = Number(f.minBaths) || 0;
    const minSqft = Number(f.minSqft) || 0;
    const kinds = Array.isArray(f.kinds) ? f.kinds : null;
    const city = f.city ? String(f.city).toLowerCase() : null;
    const since = search.lastCheckedAt ? new Date(search.lastCheckedAt).getTime() : 0;
    const all = ensureREBucket(s, "listings", userId);
    const matches = all.filter(l => {
      if (l.price < minPrice || l.price > maxPrice) return false;
      if (l.beds < minBeds) return false;
      if (l.baths < minBaths) return false;
      if (l.sqft < minSqft) return false;
      if (kinds && !kinds.includes(l.kind)) return false;
      if (city && !l.city.toLowerCase().includes(city)) return false;
      return true;
    });
    const newMatches = matches.filter(l => new Date(l.createdAt).getTime() > since);
    search.lastCheckedAt = new Date().toISOString();
    search.lastMatchCount = matches.length;
    saveREState();
    return {
      ok: true,
      result: {
        searchId, searchName: search.name,
        totalMatches: matches.length,
        newMatches,
        newMatchCount: newMatches.length,
        checkedAt: search.lastCheckedAt,
      },
    };
  });

  // ── Full property detail: tax history + lot + similar homes ───────

  registerLensAction("realestate", "property-detail", (ctx, _a, params = {}) => {
  try {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const listing = findListing(s, userId, String(params.listingId || ""));
    if (!listing) return { ok: false, error: "listing not found" };
    const thisYear = new Date().getFullYear();
    // Tax is shown only from figures stored on the listing. A hash of the
    // listing id is not a mill rate.
    const assessed = Number.isFinite(listing.assessedValue) ? listing.assessedValue : null;
    const annualTax = Number.isFinite(listing.annualTax) ? listing.annualTax : null;
    const millRatePct = Number.isFinite(listing.millRatePct) ? listing.millRatePct : null;
    let taxHistory = [];
    let taxHistoryUnavailable = null;
    if (assessed != null && assessed > 0 && annualTax != null) {
      taxHistory = [{
        year: Number.isInteger(listing.taxYear) ? listing.taxYear : thisYear,
        assessedValue: assessed,
        taxPaid: Math.round(annualTax),
        effectiveRatePct: Math.round((annualTax / assessed) * 10000) / 100,
        source: "listing",
      }];
    } else if (assessed != null && assessed > 0 && millRatePct != null) {
      const taxPaid = Math.round(assessed * millRatePct / 100);
      taxHistory = [{
        year: Number.isInteger(listing.taxYear) ? listing.taxYear : thisYear,
        assessedValue: assessed,
        taxPaid,
        effectiveRatePct: Math.round(millRatePct * 100) / 100,
        source: "listing",
      }];
    } else {
      taxHistoryUnavailable = "no assessed value or mill rate on this listing";
    }
    // Lot facts.
    const lot = {
      lotSqft: listing.lotSqft || 0,
      lotAcres: listing.lotSqft ? Math.round((listing.lotSqft / 43560) * 1000) / 1000 : 0,
      yearBuilt: listing.yearBuilt || null,
      ageYears: listing.yearBuilt ? Math.max(0, thisYear - listing.yearBuilt) : null,
      pricePerSqft: listing.sqft > 0 ? Math.round(listing.price / listing.sqft) : null,
      pricePerLotSqft: listing.lotSqft > 0 ? Math.round(listing.price / listing.lotSqft) : null,
    };
    // Similar homes: nearest by price + sqft among the user's own listings.
    const others = ensureREBucket(s, "listings", userId).filter(l => l.id !== listing.id);
    const scored = others.map(l => {
      const priceDiff = listing.price > 0 ? Math.abs(l.price - listing.price) / listing.price : 1;
      const sqftDiff = listing.sqft > 0 ? Math.abs(l.sqft - listing.sqft) / listing.sqft : 1;
      const bedDiff = Math.abs((l.beds || 0) - (listing.beds || 0)) * 0.1;
      const kindMatch = l.kind === listing.kind ? 0 : 0.15;
      return { listing: l, distance: priceDiff + sqftDiff + bedDiff + kindMatch };
    }).sort((a, b) => a.distance - b.distance).slice(0, 6);
    const similarHomes = scored.map(x => ({
      id: x.listing.id,
      address: x.listing.address,
      price: x.listing.price,
      beds: x.listing.beds,
      baths: x.listing.baths,
      sqft: x.listing.sqft,
      pricePerSqft: x.listing.sqft > 0 ? Math.round(x.listing.price / x.listing.sqft) : null,
      similarityPct: Math.round(Math.max(0, 100 - x.distance * 100)),
    }));
    return {
      ok: true,
      result: {
        listing,
        taxHistory,
        taxHistoryUnavailable,
        lot,
        similarHomes,
        photoCount: Array.isArray(listing.photos) ? listing.photos.length : 0,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── Contact-agent lead form with scheduling ───────────────────────

  registerLensAction("realestate", "agent-lead-submit", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const name = String(params.name || "").trim();
    const contact = String(params.contact || "").trim();
    const message = String(params.message || "").trim();
    if (!name) return { ok: false, error: "name required" };
    if (!contact) return { ok: false, error: "contact (phone or email) required" };
    if (!message) return { ok: false, error: "message required" };
    const intent = ["buying", "selling", "renting", "investing", "general"].includes(params.intent)
      ? params.intent : "general";
    const lead = {
      id: uidRE("lead"),
      name: name.slice(0, 80),
      contact: contact.slice(0, 120),
      message: message.slice(0, 1000),
      intent,
      listingId: params.listingId ? String(params.listingId) : null,
      agentId: params.agentId ? String(params.agentId) : null,
      preferredDate: params.preferredDate ? String(params.preferredDate).slice(0, 10) : null,
      preferredTime: params.preferredTime ? String(params.preferredTime).slice(0, 8) : null,
      status: "new",
      submittedAt: new Date().toISOString(),
    };
    ensureREBucket(s, "leads", userId).push(lead);
    saveREState();
    return { ok: true, result: { lead } };
  });

  registerLensAction("realestate", "leads-list", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const all = ensureREBucket(s, "leads", userId);
    const listingId = params.listingId ? String(params.listingId) : null;
    const leads = (listingId ? all.filter(l => l.listingId === listingId) : all)
      .slice()
      .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
    return { ok: true, result: { leads, total: leads.length } };
  });

  registerLensAction("realestate", "lead-update-status", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const id = String(params.id || "");
    const lead = ensureREBucket(s, "leads", userId).find(l => l.id === id);
    if (!lead) return { ok: false, error: "lead not found" };
    const status = ["new", "contacted", "scheduled", "closed", "lost"].includes(params.status)
      ? params.status : null;
    if (!status) return { ok: false, error: "status must be new|contacted|scheduled|closed|lost" };
    lead.status = status;
    saveREState();
    return { ok: true, result: { lead } };
  });

  // ── Estate Agent Window (approved look 2026-12-22, Tier 2) ──────
  // Money is OFF: no prices are surfaced by these macros, no offer is
  // sent, nothing is bought or paid. Places/viewings/offers/documents
  // are the user's records. A viewing is "booked" only after the
  // Calendar events-create macro confirms; before that it is a request.
  const RE_STALE_DAYS = 30;
  const RE_DOC_KINDS = ["survey", "floor_plan", "photo", "ownership_record", "id", "proof_of_funds", "energy_certificate", "other"];
  function reNumOrNull(v, min, max) {
    if (v == null || v === "") return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) return undefined;
    return n;
  }
  function reSafeUrl(v) {
    const u = String(v || "").trim();
    if (!u) return "";
    return /^https?:\/\//i.test(u) || u.startsWith("data:image/") ? u.slice(0, 2000) : null;
  }
  function rePlaceView(l, docs, nowMs) {
    const myDocs = docs.filter(d => d.listingId === l.id);
    const basis = l.sourceType === "imported" ? (l.sourceDate || l.createdAt) : (l.lastCheckedAt || l.updatedAt || l.createdAt);
    const basisMs = basis ? Date.parse(basis) : NaN;
    const stale = Number.isFinite(basisMs) ? (nowMs - basisMs) > RE_STALE_DAYS * 86400000 : false;
    const photos = Array.isArray(l.photos) ? l.photos : [];
    return {
      id: l.id,
      title: l.title || "",
      address: l.address || "",
      area: l.area || l.city || "",
      city: l.city || "",
      region: l.state || "",
      postalCode: l.zip || "",
      beds: l.beds > 0 ? l.beds : null,
      baths: l.baths > 0 ? l.baths : null,
      sqft: l.sqft > 0 ? l.sqft : null,
      lotSqft: l.lotSqft > 0 ? l.lotSqft : null,
      yearBuilt: l.yearBuilt || null,
      kind: l.kind && l.kind !== "single_family" ? l.kind : (l.kindRecorded ? l.kind : (l.kind || "")),
      description: l.description || "",
      lat: Number.isFinite(l.lat) ? l.lat : null,
      lng: Number.isFinite(l.lng) ? l.lng : null,
      status: l.status || "",
      viewingOpen: l.viewingOpen === true || l.status === "for_sale",
      sourceType: l.sourceType === "imported" ? "imported" : "recorded",
      sourceLabel: l.sourceType === "imported" ? "Imported listing" : "Recorded by you",
      sourceName: l.sourceName || "",
      sourceDate: l.sourceDate || null,
      sourceRef: l.sourceRef || "",
      createdAt: l.createdAt || null,
      updatedAt: l.updatedAt || l.createdAt || null,
      lastCheckedAt: l.lastCheckedAt || null,
      stale,
      staleBasis: Number.isFinite(basisMs) ? new Date(basisMs).toISOString().slice(0, 10) : null,
      photoUrl: l.imageUrl || photos[0]?.url || "",
      photos: photos.map(ph => ({ id: ph.id, url: ph.url, caption: ph.caption || "", room: ph.room || "", addedAt: ph.addedAt || null })),
      floorPlanUrl: l.floorPlanUrl || "",
      openHouse: reOpenHouse(l.openHouse),
      documentCount: myDocs.length,
      documentsMissing: myDocs.length === 0,
    };
  }
  function reWindow(s, userId) {
    const listings = ensureREBucket(s, "listings", userId);
    const docs = ensureREBucket(s, "reDocuments", userId);
    const nowMs = Date.now();
    const places = listings.map(l => rePlaceView(l, docs, nowMs));
    const byAreaMap = new Map();
    for (const p of places) {
      const area = p.area || "Area not recorded";
      byAreaMap.set(area, (byAreaMap.get(area) || 0) + 1);
    }
    const byArea = [...byAreaMap.entries()].map(([area, count]) => ({ area, count })).sort((a, b) => b.count - a.count || a.area.localeCompare(b.area));
    const titleOf = (id) => places.find(p => p.id === id)?.title || places.find(p => p.id === id)?.address || "Place not recorded";
    const viewings = ensureREBucket(s, "tours", userId)
      .filter(t => t.windowViewing === true || listings.some(l => l.id === t.listingId))
      .map(t => ({
        id: t.id, listingId: t.listingId, listingTitle: titleOf(t.listingId),
        date: t.date, time: t.time || null, kind: t.kind || "in_person",
        status: t.status === "booked" ? "booked" : t.status === "cancelled" ? "cancelled" : "requested",
        calendarEventId: t.calendarEventId || null,
        requestedAt: t.requestedAt || null, notes: t.notes || "",
      }))
      .sort((a, b) => `${a.date} ${a.time || ""}`.localeCompare(`${b.date} ${b.time || ""}`));
    const offers = ensureREBucket(s, "reOffers", userId).map(o => ({
      id: o.id, listingId: o.listingId, listingTitle: titleOf(o.listingId),
      status: o.status, sent: false, checklist: o.checklist || [],
      externalSource: o.externalSource || null, externalDate: o.externalDate || null,
      notes: o.notes || "", createdAt: o.createdAt, updatedAt: o.updatedAt,
    })).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    const documents = docs.map(d => ({
      id: d.id, listingId: d.listingId, listingTitle: titleOf(d.listingId),
      title: d.title, kind: d.kind, source: d.source, url: d.url || "",
      recordedAt: d.recordedAt,
    })).sort((a, b) => String(b.recordedAt).localeCompare(String(a.recordedAt)));
    const documentsMissing = places.filter(p => p.documentsMissing)
      .map(p => ({ listingId: p.id, listingTitle: p.title || p.address }));
    return {
      places, total: places.length, byArea, staleAfterDays: RE_STALE_DAYS,
      viewings, offers, documents, documentsMissing,
      favouriteIds: [...ensureREBucket(s, "favourites", userId)],
      countsBasis: "Counts are your recorded places, grouped by the area on each record. Prices are not shown — transactions are not open.",
    };
  }

  registerLensAction("realestate", "window-list", (ctx, _a, _p = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: reWindow(s, reActor(ctx)) };
  });

  registerLensAction("realestate", "place-record", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const listings = ensureREBucket(s, "listings", userId);
    const existing = params.id ? listings.find(l => l.id === String(params.id)) : null;
    if (params.id && !existing) return { ok: false, error: "place not found in your records" };
    const address = String(params.address ?? existing?.address ?? "").trim();
    if (!address) return { ok: false, error: "address required — a place record needs the address as you recorded it" };
    const beds = reNumOrNull(params.beds === undefined ? existing?.beds : params.beds, 0, 100);
    const baths = reNumOrNull(params.baths === undefined ? existing?.baths : params.baths, 0, 100);
    const sqft = reNumOrNull(params.sqft === undefined ? existing?.sqft : params.sqft, 0, 10000000);
    const lotSqft = reNumOrNull(params.lotSqft === undefined ? existing?.lotSqft : params.lotSqft, 0, 100000000);
    const yearBuilt = reNumOrNull(params.yearBuilt === undefined ? existing?.yearBuilt : params.yearBuilt, 1000, 3000);
    const lat = reNumOrNull(params.lat === undefined ? existing?.lat : params.lat, -90, 90);
    const lng = reNumOrNull(params.lng === undefined ? existing?.lng : params.lng, -180, 180);
    if ([beds, baths, sqft, lotSqft, yearBuilt, lat, lng].some(v => v === undefined)) {
      return { ok: false, error: "beds/baths/area/year/coordinates must be numbers in range, or left blank when not recorded" };
    }
    const photoUrl = params.photoUrl == null ? (existing?.imageUrl || "") : reSafeUrl(params.photoUrl);
    const floorPlanUrl = params.floorPlanUrl == null ? (existing?.floorPlanUrl || "") : reSafeUrl(params.floorPlanUrl);
    if (photoUrl === null || floorPlanUrl === null) return { ok: false, error: "photo/floor-plan must be an http(s) URL or data:image you recorded" };
    const sourceType = params.sourceType === "imported" || existing?.sourceType === "imported" && params.sourceType == null ? "imported" : "recorded";
    const now = new Date().toISOString();
    const rec = existing || { id: uidRE("lst"), createdAt: now, photos: [], priceHistory: [] };
    Object.assign(rec, {
      title: String(params.title ?? existing?.title ?? "").trim().slice(0, 200),
      address: address.slice(0, 300),
      area: String(params.area ?? existing?.area ?? params.city ?? existing?.city ?? "").trim().slice(0, 120),
      city: String(params.city ?? existing?.city ?? "").trim().slice(0, 120),
      state: String(params.region ?? params.state ?? existing?.state ?? "").trim().slice(0, 120),
      zip: String(params.postalCode ?? params.zip ?? existing?.zip ?? "").trim().slice(0, 40),
      beds: beds ?? 0, baths: baths ?? 0, sqft: sqft ?? 0, lotSqft: lotSqft ?? 0,
      yearBuilt: yearBuilt == null ? null : Math.floor(yearBuilt),
      kind: String(params.kind ?? existing?.kind ?? "").trim().slice(0, 80),
      kindRecorded: Boolean(String(params.kind ?? existing?.kind ?? "").trim()),
      description: String(params.description ?? existing?.description ?? "").slice(0, 2000),
      lat, lng,
      imageUrl: photoUrl, floorPlanUrl,
      viewingOpen: params.viewingOpen == null ? existing?.viewingOpen === true : params.viewingOpen === true,
      status: existing?.status || "",
      sourceType,
      sourceName: String(params.sourceName ?? existing?.sourceName ?? "").trim().slice(0, 160),
      sourceDate: params.sourceDate == null ? (existing?.sourceDate || null) : reIsoDate(params.sourceDate),
      sourceRef: String(params.sourceRef ?? existing?.sourceRef ?? "").trim().slice(0, 160),
      openHouse: params.openHouse == null ? (existing?.openHouse || null) : reOpenHouse(params.openHouse),
      updatedAt: now,
      lastCheckedAt: params.markChecked === true ? now : (existing?.lastCheckedAt || null),
    });
    // Money off: a price sent to this macro is never stored or surfaced.
    delete rec.price;
    if (!existing) listings.push(rec);
    saveREState();
    const docs = ensureREBucket(s, "reDocuments", userId);
    return { ok: true, result: { place: rePlaceView(rec, docs, Date.now()) } };
  });

  registerLensAction("realestate", "place-delete", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const listings = ensureREBucket(s, "listings", userId);
    const idx = listings.findIndex(l => l.id === String(params.id || ""));
    if (idx < 0) return { ok: false, error: "place not found in your records" };
    const [removed] = listings.splice(idx, 1);
    const favs = ensureREBucket(s, "favourites", userId);
    const fi = favs.indexOf(removed.id); if (fi >= 0) favs.splice(fi, 1);
    saveREState();
    return { ok: true, result: { id: removed.id, deleted: true, note: "Record removed. Viewings/offers/documents that named it keep their recorded title history in their own records." } };
  });

  registerLensAction("realestate", "places-import", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const rows = Array.isArray(params.rows) ? params.rows.slice(0, 500) : null;
    if (!rows) return { ok: false, error: "rows[] required" };
    const sourceName = String(params.sourceName || "").trim().slice(0, 160);
    if (!sourceName) return { ok: false, error: "sourceName required — imported listings name where they came from" };
    const listings = ensureREBucket(s, "listings", userId);
    let added = 0, deduped = 0;
    const rejected = [];
    rows.forEach((row, i) => {
      const address = String(row?.address || "").trim();
      if (!address) { rejected.push({ row: i + 1, reason: "address missing" }); return; }
      const sourceRef = String(row?.sourceRef || "").trim();
      const dupe = listings.some(l => (sourceRef && l.sourceRef === sourceRef && l.sourceName === sourceName)
        || (!sourceRef && l.address?.toLowerCase() === address.toLowerCase() && l.sourceName === sourceName));
      if (dupe) { deduped += 1; return; }
      const beds = reNumOrNull(row?.beds, 0, 100);
      const baths = reNumOrNull(row?.baths, 0, 100);
      const sqft = reNumOrNull(row?.sqft, 0, 10000000);
      if ([beds, baths, sqft].some(v => v === undefined)) { rejected.push({ row: i + 1, reason: "beds/baths/area not a number in range" }); return; }
      const now = new Date().toISOString();
      listings.push({
        id: uidRE("lst"), createdAt: now, updatedAt: now, photos: [], priceHistory: [],
        title: String(row?.title || "").trim().slice(0, 200), address: address.slice(0, 300),
        area: String(row?.area || row?.city || "").trim().slice(0, 120),
        city: String(row?.city || "").trim().slice(0, 120),
        state: String(row?.region || row?.state || "").trim().slice(0, 120),
        zip: String(row?.postalCode || row?.zip || "").trim().slice(0, 40),
        beds: beds ?? 0, baths: baths ?? 0, sqft: sqft ?? 0, lotSqft: 0, yearBuilt: null,
        kind: String(row?.kind || "").trim().slice(0, 80), kindRecorded: Boolean(String(row?.kind || "").trim()),
        description: String(row?.description || "").slice(0, 2000), lat: null, lng: null,
        imageUrl: reSafeUrl(row?.photoUrl) || "", floorPlanUrl: "",
        viewingOpen: row?.viewingOpen === true, status: "",
        sourceType: "imported", sourceName,
        sourceDate: reIsoDate(row?.sourceDate) || now.slice(0, 10),
        sourceRef: sourceRef.slice(0, 160), lastCheckedAt: null, openHouse: null,
      });
      added += 1;
    });
    saveREState();
    return { ok: true, result: { added, deduped, rejected, sourceName, note: "Imported rows are records from the named source. Prices in import rows are not stored or shown — transactions are not open." } };
  });

  registerLensAction("realestate", "viewing-request", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const listing = findListing(s, userId, String(params.listingId || ""));
    if (!listing) return { ok: false, error: "place not found in your records" };
    const date = reIsoDate(params.date);
    if (!date) return { ok: false, error: "a real viewing date (YYYY-MM-DD) is required" };
    const time = String(params.time || "").trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { ok: false, error: "a viewing time (HH:MM) is required — none is assumed" };
    if (date < new Date().toISOString().slice(0, 10)) return { ok: false, error: "viewing date is in the past" };
    const tours = ensureREBucket(s, "tours", userId);
    const dupe = tours.some(t => t.listingId === listing.id && t.date === date && t.time === time && t.status !== "cancelled");
    if (dupe) return { ok: false, error: "a viewing for this place at that date and time is already recorded" };
    const tour = {
      id: uidRE("tour"), listingId: listing.id, date, time,
      kind: ["in_person", "video", "self_tour"].includes(params.kind) ? params.kind : "in_person",
      status: "requested", calendarEventId: null, windowViewing: true,
      requestedAt: new Date().toISOString(), notes: String(params.notes || "").slice(0, 500),
    };
    tours.push(tour);
    saveREState();
    return { ok: true, result: { viewing: { ...tour, listingTitle: listing.title || listing.address }, note: "Requested only — nothing is booked until you confirm in Calendar." } };
  });

  registerLensAction("realestate", "viewing-confirm", async (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const tour = ensureREBucket(s, "tours", userId).find(t => t.id === String(params.id || ""));
    if (!tour) return { ok: false, error: "viewing not found in your records" };
    const listing = findListing(s, userId, tour.listingId);
    const view = () => ({ ...tour, listingTitle: listing?.title || listing?.address || "Place not recorded" });
    if (tour.status === "cancelled") return { ok: false, error: "this viewing was cancelled — request a new one" };
    if (tour.status === "booked" && tour.calendarEventId) {
      return { ok: true, result: { viewing: view(), alreadyBooked: true } };
    }
    const start = `${tour.date}T${tour.time || "12:00"}:00`;
    const eventInput = {
      title: `Viewing — ${listing?.title || listing?.address || "recorded place"}`,
      start, location: listing?.address || "",
      description: "Real Estate viewing confirmed from the Estate Agent Window. Recorded viewing; Concord did not contact the seller or agent.",
    };
    // calendar.events-create is a lens action (LENS_ACTIONS), not a
    // runMacro macro — calling ctx.macro.run throws "macro not found"
    // (walk-caught). Try an injected macro runner first (tests), then
    // the lens-action registry, same pattern as domains/code.js.
    let res = null;
    const run = ctx?.macro?.run;
    if (typeof run === "function") {
      try { res = await run("calendar", "events-create", eventInput); }
      catch (e) { if (!/macro (domain )?not found/.test(String(e?.message || e))) res = { ok: false, error: String(e?.message || e) }; }
    }
    if (!res) {
      const handler = (ctx?.lensActions || globalThis.__concordLensActions)?.get?.("calendar.events-create");
      if (typeof handler !== "function") return { ok: false, error: "Calendar is unavailable here, so the viewing stays a request — nothing is booked." };
      try { res = await handler(ctx, { id: null, domain: "calendar", title: "", data: {}, meta: {} }, eventInput); }
      catch (e) { res = { ok: false, error: String(e?.message || e) }; }
    }
    const eventId = res?.result?.event?.id || res?.event?.id || null;
    if (!res?.ok || !eventId) return { ok: false, error: res?.error || "Calendar did not confirm, so the viewing stays a request — nothing is booked." };
    tour.status = "booked";
    tour.calendarEventId = eventId;
    tour.confirmedAt = new Date().toISOString();
    saveREState();
    return { ok: true, result: { viewing: view() } };
  });

  registerLensAction("realestate", "viewing-cancel", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const tour = ensureREBucket(s, "tours", userId).find(t => t.id === String(params.id || ""));
    if (!tour) return { ok: false, error: "viewing not found in your records" };
    tour.status = "cancelled";
    tour.cancelledAt = new Date().toISOString();
    saveREState();
    const listing = findListing(s, userId, tour.listingId);
    return { ok: true, result: { viewing: { ...tour, listingTitle: listing?.title || listing?.address || "Place not recorded" }, note: tour.calendarEventId ? "Viewing record cancelled here. The Calendar event is still on your Calendar — remove it there if you no longer want it." : "Viewing request cancelled." } };
  });

  registerLensAction("realestate", "offer-record", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const offers = ensureREBucket(s, "reOffers", userId);
    const existing = params.id ? offers.find(o => o.id === String(params.id)) : null;
    if (params.id && !existing) return { ok: false, error: "offer record not found" };
    const listingId = String(params.listingId || existing?.listingId || "");
    const listing = findListing(s, userId, listingId);
    if (!listing) return { ok: false, error: "place not found in your records" };
    const status = ["draft_recorded", "waiting_for_documents", "submitted_recorded", "outcome_recorded"].includes(params.status)
      ? params.status : (existing?.status || "draft_recorded");
    const externalSource = String(params.externalSource ?? existing?.externalSource ?? "").trim().slice(0, 200);
    const externalDate = params.externalDate == null ? (existing?.externalDate || null) : reIsoDate(params.externalDate);
    if ((status === "submitted_recorded" || status === "outcome_recorded") && (!externalSource || !externalDate)) {
      return { ok: false, error: "recording an external submission/outcome needs its source and date — Concord sends nothing, so the record must say where the fact came from" };
    }
    const checklist = Array.isArray(params.checklist)
      ? params.checklist.map(x => String(x).slice(0, 120)).filter(Boolean).slice(0, 20)
      : (existing?.checklist || []);
    const now = new Date().toISOString();
    const offer = existing || { id: uidRE("offer"), createdAt: now };
    Object.assign(offer, {
      listingId, status, sent: false, checklist,
      externalSource: externalSource || null, externalDate,
      notes: String(params.notes ?? existing?.notes ?? "").slice(0, 1000),
      updatedAt: now,
    });
    delete offer.amount;
    if (!existing) offers.push(offer);
    saveREState();
    return { ok: true, result: { offer: { ...offer, listingTitle: listing.title || listing.address }, note: "Offer draft recorded here only. Nothing is sent or paid, and no amount is stored while transactions are closed." } };
  });

  registerLensAction("realestate", "offer-delete", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const offers = ensureREBucket(s, "reOffers", reActor(ctx));
    const idx = offers.findIndex(o => o.id === String(params.id || ""));
    if (idx < 0) return { ok: false, error: "offer record not found" };
    offers.splice(idx, 1);
    saveREState();
    return { ok: true, result: { deleted: true } };
  });

  registerLensAction("realestate", "document-record", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = reActor(ctx);
    const listing = findListing(s, userId, String(params.listingId || ""));
    if (!listing) return { ok: false, error: "place not found in your records — a document record names its listing" };
    const title = String(params.title || "").trim();
    if (!title) return { ok: false, error: "document title required" };
    const url = reSafeUrl(params.url);
    if (url === null) return { ok: false, error: "document link must be an http(s) URL you recorded" };
    const doc = {
      id: uidRE("redoc"), listingId: listing.id, title: title.slice(0, 200),
      kind: RE_DOC_KINDS.includes(params.kind) ? params.kind : "other",
      source: ["On your computer", "Imported listing", "Recorded by you", "Link you recorded"].includes(params.source) ? params.source : "Recorded by you",
      url, recordedAt: new Date().toISOString(),
    };
    ensureREBucket(s, "reDocuments", userId).push(doc);
    saveREState();
    return { ok: true, result: { document: { ...doc, listingTitle: listing.title || listing.address }, note: "Document record only — Concord has not verified the document or its contents." } };
  });

  registerLensAction("realestate", "document-delete", (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const docs = ensureREBucket(s, "reDocuments", reActor(ctx));
    const idx = docs.findIndex(d => d.id === String(params.id || ""));
    if (idx < 0) return { ok: false, error: "document record not found" };
    docs.splice(idx, 1);
    saveREState();
    return { ok: true, result: { deleted: true } };
  });

  // feed — ingest real median home-value data by US state from the
  // Census Bureau American Community Survey as visible DTUs. Free, no key.
  registerLensAction("realestate", "feed", async (ctx, _a, params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.feedSeen instanceof Set)) s.feedSeen = new Set();
    const limit = Math.max(1, Math.min(52, Math.round(Number(params.limit) || 15)));
    try {
      const censusKey = process.env.CENSUS_API_KEY;
      const r = await fetch(`https://api.census.gov/data/2023/acs/acs1?get=NAME,B25077_001E&for=state:*${censusKey ? `&key=${encodeURIComponent(censusKey)}` : ""}`);
      if (!r.ok) return { ok: false, error: `census ${r.status}`, reason: "upstream_unavailable" };
      const data = await r.json();
      const rows = (Array.isArray(data) ? data.slice(1) : []).slice(0, limit);
      let ingested = 0, skipped = 0; const dtuIds = [];
      for (const row of rows) {
        const [name, value, stateFips] = row;
        const id = `acs_homevalue_${stateFips}_2023`;
        if (s.feedSeen.has(id)) { skipped++; continue; }
        const median = Number(value);
        const title = `Median home value: ${name} (2023)`;
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${title}\n\nMedian owner-occupied home value: $${median.toLocaleString()}\nSource: US Census Bureau American Community Survey 1-Year (B25077_001E)`,
          tags: ["realestate", "feed", "home-value", "census"],
          source: "census-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { state: name, fips: stateFips, medianValue: median, year: 2023 },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); s.feedSeen.add(id); }
      }
      saveREState();
      return { ok: true, result: { ingested, skipped, source: "census-home-values", dtuIds } };
    } catch (e) {
      // Never echo the optional CENSUS_API_KEY back in an error message.
      const censusKey = process.env.CENSUS_API_KEY;
      let msg = e instanceof Error ? e.message : String(e);
      if (censusKey) msg = msg.split(censusKey).join("[redacted]").split(encodeURIComponent(censusKey)).join("[redacted]");
      return { ok: false, error: `census unreachable: ${msg}`, reason: "upstream_unavailable" };
    }
  });

  // feed-items — F4: the ingested feed DTUs, readable in the lens.
  // The pull above stores real Census ACS median home values as
  // public DTUs, but nothing in the lens could view one and no panel
  // named the source ("unverifiable by construction" — Review 5).
  // This reads the ingested DTUs back and names the source.
  registerLensAction("realestate", "feed-items", async (ctx, _a, _params = {}) => {
    const s = getREState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const source = "US Census Bureau — American Community Survey 1-Year, variable B25077_001E (median owner-occupied home value by state)";
    const run = ctx?.macro?.run;
    if (typeof run !== "function") return { ok: false, error: "macro unavailable" };
    const ids = s.feedSeen instanceof Set ? Array.from(s.feedSeen) : [];
    const items = [];
    for (const id of ids) {
      try {
        const res = await run("dtu", "get", { id });
        const dtu = res?.dtu;
        if (!dtu) continue;
        const meta = dtu.meta || {};
        let medianValue = Number(meta.medianValue);
        if (!Number.isFinite(medianValue)) {
          const text = String(dtu.creti || dtu.content || dtu.body || "");
          const m = text.match(/home value: \$([\d,]+)/i);
          medianValue = m ? Number(m[1].replace(/,/g, "")) : NaN;
        }
        items.push({
          id,
          title: dtu.title || id,
          state: meta.state || null,
          medianValue: Number.isFinite(medianValue) ? medianValue : null,
          year: meta.year || 2023,
        });
      } catch { /* a missing DTU is skipped, never fatal */ }
    }
    items.sort((a, b) => String(a.state || a.title).localeCompare(String(b.state || b.title)));
    return { ok: true, result: { items, source } };
  });
};
