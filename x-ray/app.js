/* ============================================================
   Property Decision X-Ray — interface
   Vanilla JS, no dependencies, no build step.
   One Decision Case object (spec §7) drives every step and the
   report; the engine (engine.js) does all the arithmetic.
   ============================================================ */

(function () {
  "use strict";

  const E = window.XRayEngine, D = window.XRayData;
  const app = document.getElementById("app");
  const STORE = "zenca.xray.v1";

  /* ---------- Small utilities -------------------------------------- */

  const esc = (s) => String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const uid = () => "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const isBlank = (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);

  function get(obj, path) {
    return path.split(".").reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);
  }
  function set(obj, path, val) {
    const ks = path.split(".");
    let o = obj;
    ks.slice(0, -1).forEach((k) => { if (o[k] === undefined || o[k] === null || typeof o[k] !== "object") o[k] = {}; o = o[k]; });
    o[ks[ks.length - 1]] = val;
  }

  // Money shorthand: 3cr, 45L, 1.2m, 850k, 30,00,000
  function parseMoney(s) {
    if (s === null || s === undefined) return "";
    s = String(s).trim().toLowerCase().replace(/[₹$€£¥,\s]/g, "").replace(/^(inr|usd|rs\.?)/, "");
    if (!s) return "";
    const m = s.match(/^(-?\d*\.?\d+)(cr|crore|crores|l|lac|lakh|lakhs|k|m|mn|b|bn)?$/);
    if (!m) return NaN;
    const mult = { cr: 1e7, crore: 1e7, crores: 1e7, l: 1e5, lac: 1e5, lakh: 1e5, lakhs: 1e5, k: 1e3, m: 1e6, mn: 1e6, b: 1e9, bn: 1e9 }[m[2]] || 1;
    return Math.round(parseFloat(m[1]) * mult);
  }

  /* ---------- State & persistence ---------------------------------- */

  let state = load();
  function load() {
    try { const s = JSON.parse(localStorage.getItem(STORE)); if (s && s.cases) return s; } catch (e) { /* storage unavailable */ }
    return { cases: {}, current: null };
  }
  let saveT = null;
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(() => { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* ignore */ } }, 250);
  }
  // A shared link renders someone else's case read-only. While it is on
  // screen it is the "current" case for rendering, but it is never stored.
  let viewCase = null;
  const cur = () => viewCase || state.cases[state.current];
  function flushSave() { clearTimeout(saveT); try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* ignore */ } }

  const SCEN_DEFAULTS = {
    base_appr: 5, upside_appr: 8, inflation: 5, rent_growth: "", vacancy_base_months: 1,
    flat_years: 5, price_fall_pct: 20, rate_rise_bps: 200, income_months: 6, vacancy_months: 6,
    delay_a: 12, delay_b: 24, shock_amount: "", shock_year: 3, compound: ["rate", "income"],
    thesis_b_appr: 2, thesis_c_appr: -2, thesis_c_exit_extra: 3,
  };

  function blankCase() {
    return {
      meta: { name: "New property case", created: new Date().toISOString() },
      decision: { purpose: "", status: "", occupancy: "", holding_years: "", move_risk: "" },
      market: { country: "IN", currency: "INR", city: "", micro_market: "", city_stage: "", signals: {} },
      property: { acq: {}, owner: {}, comps: [], return_engine: [] },
      diligence: { items: {}, schedule: [] },
      financing: { mode: "", rate_type: "floating" },
      household: { outlays: [], fi_active: false },
      life: { utility: [], alt_invests: "yes" },
      constraints: { min_liquid_mode: "amount", max_outflow_mode: "amount", legal_required: [] },
      scenarios: Object.assign(clone(SCEN_DEFAULTS), { _touched: {} }),
    };
  }

  // Cases can arrive from elsewhere on the same origin (the Worksheet writes
  // into this tool's storage) or from older versions of this tool, with
  // fields missing. Merge every stored case over a blank case so the
  // interface never meets an undefined branch.
  const isPlain = (v) => v && typeof v === "object" && !Array.isArray(v);
  function mergeOver(base, incoming) {
    Object.keys(incoming || {}).forEach((k) => {
      const v = incoming[k];
      if (v === undefined) return;
      base[k] = isPlain(v) && isPlain(base[k]) ? mergeOver(base[k], v) : v;
    });
    return base;
  }
  const normaliseCase = (c) => mergeOver(blankCase(), c || {});
  Object.keys(state.cases).forEach((k) => { state.cases[k] = normaliseCase(state.cases[k]); });

  // Optional site services (analytics, sibling-tool links) from the shared
  // site script. Absent when the tool is opened on its own — then a no-op.
  const site = () => window.ZencaSite || null;
  function track(name) { try { const s = site(); if (s && s.track) s.track(name, true); } catch (e) { /* analytics never breaks the tool */ } }
  let reportTracked = null;

  function openCase(c) {
    c = normaliseCase(c);
    const id = uid();
    c.meta = c.meta || {};
    c.meta.created = c.meta.created || new Date().toISOString();
    c.meta.updated = new Date().toISOString();
    state.cases[id] = c; state.current = id; save();
    return id;
  }

  /* ---------- Option lists ----------------------------------------- */

  const O = {
    purpose: [["home", "A home to live in", "Mainly for living in, though the money side still matters."], ["investment", "An investment", "To earn rent and a rise in price."], ["mixed", "Both", "A home to live in that is also meant to be a serious investment."], ["speculative", "To sell later at a profit", "Mainly a bet that prices in the area will rise."]],
    status: [["ready", "Ready / completed"], ["uc", "Under construction"]],
    occupancy: [["self", "Live in it"], ["rent", "Rent it out"], ["mixed", "Live in part / let part"], ["resale", "Hold for resale"]],
    move: [["low", "Low"], ["plausible", "Plausible"], ["likely", "Likely"]],
    country: Object.keys(D.COUNTRIES).map((k) => [k, D.COUNTRIES[k].name]),
    currency: Object.keys(E.CCY).map((k) => [k, k]),
    ptype: [["apartment", "Apartment"], ["house", "House"], ["plot", "Plot + structure"], ["other", "Other residential"]],
    areaBasis: [["carpet", "Carpet / usable"], ["builtup", "Built-up"], ["superbuiltup", "Super built-up"], ["other", "Other / unsure"]],
    cityStage: [["early", "Still being developed"], ["mid", "Growing fast"], ["mature", "Established"], ["declining", "Losing ground"]],
    signal: [["unknown", "Don't know"], ["tailwind", "Helps"], ["headwind", "Hurts"], ["mixed", "Mixed"]],
    compType: [["transaction", "Transaction"], ["listing", "Listing"], ["lender", "Lender valuation"], ["broker", "Broker estimate"], ["reference", "Reference / circle rate"]],
    similarity: [["high", "High"], ["medium", "Medium"], ["low", "Low"]],
    projectStage: [["launch", "Launch"], ["early", "Early"], ["structure", "Structure"], ["finishing", "Finishing"], ["near", "Near completion"]],
    regStatus: [["registered", "Registered"], ["pending", "Pending"], ["not", "Not registered"], ["na", "Not applicable"], ["unknown", "Unknown"]],
    fundMode: [["cash", "Cash: no loan"], ["loan", "With a loan"]],
    rateType: [["floating", "Floating"], ["fixed", "Fixed"], ["hybrid", "Hybrid"]],
    stability: [["stable", "Stable"], ["variable", "Variable"], ["concentrated", "Concentrated"], ["uncertain", "Uncertain"]],
    zat: [["yes", "Yes, I'd still want it"], ["unsure", "Unsure"], ["no", "No, I'm counting on prices rising"]],
    utility: Object.keys(E.UTILITY).map((k) => [k, E.UTILITY[k].replace(/^./, (c) => c.toUpperCase())]),
    engines: Object.keys(E.ENGINES).map((k) => [k, E.ENGINES[k].replace(/^./, (c) => c.toUpperCase())]),
    alt: [["rent", "Rent the same home"], ["cheaper", "Buy a cheaper home"], ["ready", "Buy a ready alternative"], ["wait", "Wait"], ["invest", "Invest elsewhere"], ["larger_down", "Larger down payment"], ["custom", "Something else"]],
    yesno: [["yes", "Yes"], ["no", "No"]],
    liqMode: [["amount", "Amount"], ["months", "Months of living expenses"]],
    outMode: [["amount", "Amount / month"], ["pct", "% of after-tax income"]],
    apprMax: [["zero", "Not at all: it must work even if prices don't rise"], ["base", "Up to my base-case growth"], ["", "No limit"]],
    accessType: [["public", "Public road"], ["private_own", "Own private road"], ["shared", "Shared / association road"], ["via_other_land", "Through another landowner's property"], ["unknown", "Unknown"]],
    lastMile: [["good", "Good"], ["fair", "Fair"], ["poor", "Poor"], ["unknown", "Unknown"]],
    yearRound: [["yes", "Year-round"], ["seasonal", "Seasonal problems"], ["no", "Not year-round"], ["unknown", "Unknown"]],
    accessDeps: [["neighbour_land", "A neighbouring landowner"], ["private_road", "A private road owner"], ["shared_infra", "Shared facilities (sewage plant, pumps, generator)"], ["association", "Association-run services"], ["developer", "The developer (before handover)"], ["pending_connection", "An electricity or water connection still pending"], ["other", "Another third party"]],
    waterSources: Object.keys(E.WATER_SOURCES).map((k) => [k, E.WATER_SOURCES[k]]),
    drySeason: [["none", "None"], ["occasional", "Occasional"], ["frequent", "Frequent"], ["unknown", "Unknown"]],
    ynu: [["yes", "Yes"], ["no", "No"], ["unknown", "Unknown"]],
    tankerFreq: [["never", "Never"], ["occasional", "Occasional"], ["regular", "Regular"], ["unknown", "Unknown"]],
    borewellStatus: [["working", "All working"], ["some_failed", "Some failed / dry"], ["all_failed", "All failed / dry"], ["unknown", "Unknown"]],
    groundwater: [["stable", "Stable"], ["declining", "Declining"], ["unknown", "Unknown / no credible source"]],
    potable: [["direct", "Directly usable"], ["after_treatment", "Usable after treatment"], ["not_usable", "Not usable"], ["unknown", "Unknown"]],
    waterControl: [["utility", "City water supplier"], ["association", "Owners' association"], ["developer", "Developer"], ["tanker_vendors", "Private tanker vendors"], ["neighbour", "Neighbour / shared borewell"], ["self", "Self-owned"]],
    rating: [["strong", "Strong"], ["adequate", "Adequate"], ["weak", "Weak"]],
    importance: [["high", "High"], ["medium", "Medium"], ["low", "Low"]],
    happy: [["yes", "Yes"], ["unsure", "Unsure"], ["no", "No"]],
    dilStatus: [["resolved", "Done, all clear"], ["open", "Being checked"], ["unknown", "Not checked yet"], ["problem", "Problem found"]],
    areaUnit: [["sqft", "Square feet"], ["sqm", "Square metres"]],
    compound: [["rate", "Rate rise"], ["income", "Income interruption"], ["vacancy", "No tenant for a while"], ["delay", "Construction delay"], ["fall", "Price fall"], ["shock", "A big unexpected expense"]],
  };

  /* ---------- Field schema (spec §8) ------------------------------- */
  // t: choice | select | money | num | pct | text | textarea | multi | toggle | custom
  const C = () => cur() || blankCase();
  const P = (c) => (c.decision || {}).purpose;
  const isUC = (c) => (c.decision || {}).status === "uc";
  const letting = (c) => ["rent", "mixed"].indexOf((c.decision || {}).occupancy) >= 0;
  const selfUse = (c) => ["self", "mixed"].indexOf((c.decision || {}).occupancy) >= 0;
  const loan = (c) => (c.financing || {}).mode === "loan";
  const homeish = (c) => P(c) === "home" || P(c) === "mixed";
  const finObjective = (c) => P(c) && P(c) !== "home";

  const STEPS = [
    { id: "frame", title: "Frame the decision", short: "Frame", groups: [
      { title: "What job is this property meant to do?", intro: "The same property needs different analysis depending on the job you expect it to perform.", fields: [
        { k: "decision.purpose", t: "choice", label: "Purpose", opts: O.purpose, req: true, wide: true },
        { k: "decision.status", t: "choice", label: "Property status", opts: O.status, req: true },
        { k: "decision.occupancy", t: "choice", label: "Occupancy intent", opts: O.occupancy, req: true },
        { k: "decision.holding_years", t: "num", label: "Years you expect to hold it", unit: "years", req: true, help: "Buying and selling costs weigh much more on a short hold, so this matters a lot." },
        { k: "decision.move_risk", t: "choice", label: "Chance you'll need to move", opts: O.move },
      ], more: [{ k: "decision.move_note", t: "text", label: "Why might you move?", wide: true }] },
      { title: "Where is it?", intro: "The country sets the housing-system context. City and neighbourhood only name your case: the X-Ray has no local data and gives no neighbourhood-level insight.", fields: [
        { k: "market.country", t: "select", label: "Country", opts: O.country, req: true, onChange: (c) => { const cc = D.COUNTRIES[c.market.country]; if (cc && cc.currency) c.market.currency = cc.currency; } },
        { k: "market.currency", t: "select", label: "Currency", opts: O.currency, req: true, help: "All cash flows are stored in this currency." },
        { k: "market.city", t: "text", label: "City", req: true },
        { k: "market.micro_market", t: "text", label: "Neighbourhood or area", placeholder: "For your own reference" },
        { t: "custom", render: renderFingerprintPreview, wide: true },
      ] },
      { title: "What you know about the area", intro: "Your own judgement: for each item, does it help or hurt demand for homes here? Leave anything you don't know as Don't know. The X-Ray doesn't look anything up.", fields: [
        { k: "market.city_stage", t: "choice", label: "How developed is this area?", opts: O.cityStage, wide: true, help: "Neither end is better in itself. Prices in established areas usually already reflect it." },
        { t: "custom", render: renderSignals, wide: true },
      ] },
    ] },
    { id: "property", title: "Property and price", short: "Property", groups: [
      { title: "The home itself", fields: [
        { k: "property.purchase_price", t: "money", label: "Property price", req: true },
        { k: "property.property_type", t: "select", label: "Property type", opts: O.ptype, req: true },
        { k: "property.expected_monthly_rent", t: "money", label: "Expected monthly rent", show: letting, req: letting, help: "What you expect a tenant to pay each month, before any months it sits empty." },
        { k: "property.equivalent_market_rent", t: "money", label: "Rent for a similar home", show: selfUse, help: "What it would cost to rent this home or one very like it. Needed to compare owning with renting." },
      ], more: [
        { k: "property.area", t: "num", label: "Area", unit: (c) => (c.property.area_unit === "sqm" ? "m²" : "sq ft") },
        { k: "property.area_unit", t: "choice", label: "Area measured in", opts: O.areaUnit, help: "Use the same unit for the recent sales of similar homes." },
        { k: "property.area_basis", t: "select", label: "Area definition", opts: O.areaBasis, help: "Kept explicit: no carpet-to-saleable conversion is assumed." },
        { k: "property.age_years", t: "num", label: "Age of building", unit: "years" },
      ] },
      { title: "Costs", intro: "Leave a cost blank and the X-Ray uses a stated default: purchase-related costs like registration and stamp duty " + E.DEFAULT_COSTS.acqPct + "% of the price, upkeep " + E.DEFAULT_COSTS.ownerPct + "% a year, selling costs " + E.DEFAULT_COSTS.exitPct + "%.", fields: [
        { k: "property.acq.stamp", t: "money", label: "Stamp duty / transfer tax" },
        { k: "property.acq.registration", t: "money", label: "Registration" },
        { k: "property.acq.brokerage", t: "money", label: "Brokerage" },
        { k: "property.acq.legal", t: "money", label: "Legal fees and checks" },
        { k: "property.owner.maintenance", t: "money", label: "Maintenance / society charges", unit: "/ year" },
        { k: "property.owner.property_tax", t: "money", label: "Property tax", unit: "/ year" },
        { k: "property.owner.repairs", t: "money", label: "Repairs reserve", unit: "/ year" },
        { k: "property.exit_cost_pct", t: "pct", label: "Selling costs at exit", unit: "% of sale price" },
      ], more: [
        { k: "property.acq.other", t: "money", label: "Other acquisition costs" },
        { k: "property.owner.insurance", t: "money", label: "Insurance", unit: "/ year" },
        { k: "property.initial_work", t: "money", label: "Renovation / fit-out / furnishing" },
        { k: "property.mgmt_pct", t: "pct", label: "Agent's fee for managing the tenancy", unit: "% of rent collected", show: letting, help: "Leave blank or 0 if you manage it yourself." },
        { k: "property.letting_costs_annual", t: "money", label: "Cost of finding new tenants", unit: "/ year", show: letting, help: "Brokerage, ads, and painting or repairs between tenants, averaged per year. Months it sits empty are entered separately, under Scenarios and stress tests." },
        { k: "property.exit_tax", t: "money", label: "Tax payable on sale (if you know it)" },
      ] },
      { title: "Recent sales and price", intro: "What is today's price actually based on? Transactions and listings are kept separate: one recent sale is evidence, not a valuation (the Last-Deal Fallacy).", fields: [
        { t: "custom", render: renderComps, wide: true },
        { k: "property.price_evidence_note", t: "textarea", label: "Why do you believe this price is supported?", wide: true },
        { k: "property.return_engine", t: "multi", label: "Which part of this property do you expect to create the return?", opts: O.engines, wide: true, help: "Every price forecast is a driver forecast in disguise. If you can't name one, that's useful information." },
      ] },
      { title: "Access and services", intro: "Owning a home and being able to use it are not the same. A property can be legally yours and still depend on roads, neighbours or services you don't control. Record what you know: this is a checklist, not a legal opinion.", fields: [
        { t: "custom", render: renderLegalAccess, wide: true },
        { k: "property.access.type", t: "choice", label: "How is the property reached?", opts: O.accessType, wide: true },
        { k: "property.access.last_mile", t: "choice", label: "Last-mile road quality", opts: O.lastMile },
        { k: "property.access.year_round", t: "choice", label: "Usable year-round?", opts: O.yearRound },
      ], more: [
        { k: "property.access.dependencies", t: "multi", label: "Day-to-day use depends on…", opts: O.accessDeps, wide: true },
        { k: "property.access.dependency_note", t: "text", label: "Notes on these dependencies", wide: true },
        { t: "custom", render: renderServices, wide: true },
      ] },
      { title: "Water supply", intro: "Water is part of the asset and its infrastructure, not just a line in the maintenance bill. Low water cost today does not prove long-term water security.", fields: [
        { k: "property.water.sources", t: "multi", label: "Water sources", opts: O.waterSources, wide: true },
        { k: "property.water.primary", t: "select", label: "Primary source", opts: (c) => { const s = ((c.property.water || {}).sources || []); return (s.length ? s : Object.keys(E.WATER_SOURCES)).map((k) => [k, E.WATER_SOURCES[k]]); } },
        { k: "property.water.storage_days", t: "num", label: "Storage capacity", unit: "days of normal use" },
        { k: "property.water.dry_season", t: "choice", label: "Dry-season interruptions", opts: O.drySeason },
        { k: "property.water.tanker_freq", t: "choice", label: "Reliance on tankers", opts: O.tankerFreq },
        { k: "property.water.potable", t: "choice", label: "Is the water directly usable?", opts: O.potable },
        { k: "property.water.backup", t: "choice", label: "Backup if the primary source fails?", opts: O.ynu },
      ], more: [
        { k: "property.water.shortages", t: "choice", label: "History of shortages", opts: O.ynu },
        { k: "property.water.borewells", t: "num", label: "Number of borewells", show: (c) => ((c.property.water || {}).sources || []).indexOf("borewell") >= 0 },
        { k: "property.water.borewell_status", t: "choice", label: "Borewell status", opts: O.borewellStatus, show: (c) => ((c.property.water || {}).sources || []).indexOf("borewell") >= 0, help: "Deeper borewell does not automatically mean more secure water. Depth alone says nothing reliable about recharge or the groundwater trend." },
        { k: "property.water.groundwater", t: "choice", label: "Groundwater trend: only with credible information", opts: O.groundwater, wide: true, help: "The X-Ray does not infer groundwater security. Leave unknown unless you have a credible source." },
        { k: "property.water.groundwater_note", t: "text", label: "Source for that view" },
        { k: "property.water.contingency", t: "text", label: "What happens if the primary source fails?" },
        { k: "property.water.treatment", t: "text", label: "Treatment / filtration in place or needed" },
        { k: "property.water.quality_issues", t: "text", label: "Known quality issues (hardness, TDS…)" },
        { k: "property.water.controlled_by", t: "multi", label: "Who controls the supply?", opts: O.waterControl, wide: true },
        { k: "property.water.tanker_monthly", t: "money", label: "Tanker cost", unit: "/ month, average", help: "Added to owner costs." },
        { k: "property.water.treatment_annual", t: "money", label: "Treatment / filtration upkeep", unit: "/ year", help: "Added to owner costs." },
        { k: "property.water.pumping_annual", t: "money", label: "Pumping / water common-area cost", unit: "/ year", help: "Only if not already in maintenance. Added to owner costs." },
        { k: "property.water.maintenance_share", t: "money", label: "Water share of maintenance, if identifiable", unit: "/ year", help: "For information: already inside maintenance, not added again." },
      ] },
      { title: "Travel times", intro: "Distance is not access. Economic location is the property's actual relationship with the places your household needs to reach: measured in time, reliability and alternatives, not kilometres. Add only the destinations that matter to you.", fields: [
        { t: "custom", render: renderDestinations, wide: true },
      ] },
      { title: "Under construction", show: isUC, intro: "The less finished the home, the more you are trusting the builder rather than inspecting what you get.", fields: [
        { k: "diligence.months_to_possession", t: "num", label: "Months until you get possession", unit: "months", req: isUC },
        { k: "diligence.ready_comparable_price", t: "money", label: "Price of a similar home that is ready now", help: "Needed to measure how much you save by buying before it is built (the Uncertainty Discount), and how much delay would use that saving up." },
        { k: "diligence.developer", t: "text", label: "Developer" },
        { k: "diligence.project_stage", t: "choice", label: "Project stage", opts: O.projectStage, wide: true },
        { k: "diligence.registration_status", t: "choice", label: "Project registration (RERA or equivalent)", opts: O.regStatus, wide: true },
      ], more: [
        { k: "diligence.registration_id", t: "text", label: "Registration ID" },
        { k: "diligence.developer_evidence", t: "textarea", label: "Developer execution evidence", placeholder: "Past delivery, current project load, anything you've verified", wide: true },
        { t: "custom", render: renderSchedule, wide: true },
      ] },
      { title: "Legal and documentation checks", intro: "For each check, pick one: Done, all clear (checked and fine); Being checked (in progress, or waiting for a document); Not checked yet; Problem found (something is wrong). The X-Ray records what you tell it; it does not certify title, approvals or a developer.", fields: [
        { t: "custom", render: renderDiligence, wide: true },
      ] },
    ] },
    { id: "financing", title: "Financing", short: "Financing", groups: [
      { title: "How is it funded?", intro: "Use the terms you have actually been offered; no generic mortgage rate is assumed.", fields: [
        { k: "financing.mode", t: "choice", label: "Funding", opts: O.fundMode, req: true, wide: true },
        { k: "financing.loan_amount", t: "money", label: "Loan amount", show: loan, req: loan, echo: loanEcho },
        { k: "financing.rate", t: "pct", label: "Interest rate", unit: "% a year", show: loan, req: loan },
        { k: "financing.rate_type", t: "choice", label: "Rate type", opts: O.rateType, show: loan },
        { k: "financing.tenure_years", t: "num", label: "Loan length", unit: "years", show: loan, req: loan },
        { k: "financing.loan_fees", t: "money", label: "Loan fees", show: loan, help: "Kept separate from the purchase price." },
        { t: "custom", show: (c) => loan(c) && isUC(c), render: () => '<p class="field-note wide">Under construction: interest-only (pre-EMI) is charged on disbursed amounts until possession; the full EMI starts at possession. Your own contribution is paid first, then the loan funds the remaining instalments.</p>', wide: true },
      ] },
    ] },
    { id: "household", title: "The household", short: "Household", groups: [
      { title: "Income and obligations", intro: "The asset is only half the decision. The buyer is the other half.", fields: [
        { k: "household.income", t: "money", label: "Household after-tax income", unit: "/ month", req: true, help: "Cash income after tax, not gross salary." },
        { k: "household.stability", t: "choice", label: "Income stability", opts: O.stability, req: true },
        { k: "household.existing_debt_service", t: "money", label: "Existing debt payments", unit: "/ month", req: true, help: "All other loan payments. Zero is fine." },
        { k: "household.living_expenses", t: "money", label: "Living expenses, excluding housing", unit: "/ month", help: "Recommended: without it, the tool can't tell how much you have left each month, or how long savings last if income stops." },
        { k: "household.current_housing_cost", t: "money", label: "Rent you pay today", unit: "/ month", help: "Stops when you move in; continues while you wait for an under-construction home." },
      ], more: [{ k: "household.stability_note", t: "text", label: "Notes on income stability", wide: true }] },
      { title: "Assets", fields: [
        { k: "household.liquid", t: "money", label: "Savings you can get at quickly", req: true, help: "Cash, bank deposits and investments you could sell within weeks, including what you've set aside for this purchase." },
        { k: "household.financial", t: "money", label: "Long-term financial assets", req: true, help: "Investments, separate from cash." },
        { k: "household.funding_from_financial", t: "money", label: "Of the cash needed, how much comes from selling long-term investments?", echo: cashNeedEcho, wide: true },
        { k: "household.existing_re_value", t: "money", label: "Other property you own (value)", req: true, help: "Zero is fine." },
        { k: "household.existing_re_debt", t: "money", label: "Loans on other property you own", req: true, help: "Zero is fine." },
      ], more: [
        { k: "household.existing_primary_value", t: "money", label: "…of which your current home" },
        { k: "household.existing_re_same_city", t: "money", label: "…of which in this same city" },
        { k: "household.income_same_city", t: "toggle", label: "Our income depends materially on this city's economy" },
        { k: "household.retirement", t: "money", label: "Retirement-restricted assets" },
        { t: "custom", render: renderOutlays, wide: true },
      ] },
      { title: "Financial independence (optional)", intro: "Only if you have a plan to reach financial independence (enough wealth to stop depending on a salary) and want the purchase tested against it. Otherwise this part is left out.", fields: [
        { k: "household.fi_active", t: "toggle", label: "Test this purchase against my financial independence plan", wide: true },
        { k: "household.fi_target", t: "money", label: "Usable wealth your plan needs", show: (c) => c.household.fi_active },
        { k: "household.fi_target_with_home", t: "money", label: "…needed if you own this home", show: (c) => c.household.fi_active && selfUse(c), help: "Owning may lower the spending your plan must fund." },
        { k: "household.fi_return", t: "pct", label: "Return on usable assets", unit: "% a year", show: (c) => c.household.fi_active, help: "Your scenario, not a forecast." },
        { k: "household.fi_monthly_invest", t: "money", label: "Invested each month today", show: (c) => c.household.fi_active },
        { k: "household.fi_monetise", t: "toggle", label: "My plan will sell or downsize this property", show: (c) => c.household.fi_active, help: "Otherwise your share of this home counts toward your net worth, but not as money you can live off.", wide: true },
      ] },
    ] },
    { id: "life", title: "Life objective and alternative", short: "Objective", groups: [
      { title: "Would you want it if prices never rose?", show: homeish, intro: "The test tells you why you are buying, not whether you should.", fields: [
        { k: "life.zat", t: "choice", label: "If this home's price only kept up with inflation, so it never made you richer, would you still want to own it?", opts: O.zat, req: homeish, wide: true },
        { k: "life.zat_note", t: "textarea", label: "Why?", wide: true },
        { k: "life.utility", t: "multi", label: "What are you buying for your life?", opts: O.utility, wide: true, req: homeish },
      ] },
      { title: "The home that would be enough", show: homeish, intro: "What is the least expensive home that would genuinely satisfy your household? The gap is the Housing-Consumption Premium; it may be worth paying, but it is paid with something.", fields: [
        { k: "life.enough_price", t: "money", label: "Price of a home that would be enough" },
        { k: "life.enough_rent", t: "money", label: "…or its monthly rent" },
      ] },
      { title: "How it compares on what matters to you", intro: "Rate only what you have a view on, and say how much each matters. These are ranked by your importance, never added up into a score, and never make up for a problem with title, access, water or your finances.", fields: [
        { t: "custom", render: renderCompare, wide: true },
      ] },
      { title: "What you would do instead", intro: "Compare against what you would actually do, not a theoretically perfect alternative. Equities are never assumed.", fields: [
        { k: "life.alt_type", t: "choice", label: "If you don't buy this, you would most likely…", opts: O.alt, req: true, wide: true },
        { k: "life.alt_rent", t: "money", label: "Rent you'd pay", unit: "/ month", show: (c) => c.life.alt_type === "rent", help: "Defaults to the equivalent rent you entered." },
        { k: "life.alt_invests", t: "choice", label: "Would you genuinely invest the money you didn't put into the home?", opts: O.yesno, show: (c) => ["rent", "invest", "wait"].indexOf(c.life.alt_type) >= 0, help: "If the real answer is 'rent and spend the difference', compare against that." },
        { k: "life.enough_price", t: "money", label: "Price of the cheaper home", show: (c) => c.life.alt_type === "cheaper" && !homeish(c) },
        { k: "life.alt_wait_months", t: "num", label: "How long would you wait?", unit: "months", show: (c) => c.life.alt_type === "wait" },
        { k: "life.alt_extra_down", t: "money", label: "Extra down payment", show: (c) => c.life.alt_type === "larger_down" },
        { k: "life.alt_custom", t: "textarea", label: "Describe the alternative", show: (c) => c.life.alt_type === "custom", wide: true },
        { k: "life.opp_rate", t: "pct", label: "What your money would earn if invested elsewhere", unit: "% a year", help: "Your own estimate, used only for comparisons. Leave blank and the tool doesn't count what your money could have earned elsewhere." },
      ] },
    ] },
    { id: "redlines", title: "Your red lines", short: "Red lines", groups: [
      { title: "Money you need to keep", intro: "Set red lines before you see the result. Leave any blank and it isn't tested; nothing is pre-filled.", fields: [
        { k: "constraints.min_liquid_mode", t: "choice", label: "Minimum savings to keep, as", opts: O.liqMode },
        { k: "constraints.min_liquid", t: (c) => (c.constraints.min_liquid_mode === "months" ? "num" : "money"), label: "Minimum savings after buying", unit: (c) => (c.constraints.min_liquid_mode === "months" ? "months" : "") },
        { k: "constraints.max_outflow_mode", t: "choice", label: "Maximum monthly spend on the property, as", opts: O.outMode },
        { k: "constraints.max_outflow", t: (c) => (c.constraints.max_outflow_mode === "pct" ? "pct" : "money"), label: "Maximum monthly spend on the property", unit: (c) => (c.constraints.max_outflow_mode === "pct" ? "% of income" : "/ month"), help: "EMI plus upkeep, minus any rent you receive." },
        { k: "constraints.max_debt_service_pct", t: "pct", label: "Maximum share of income for all EMIs", unit: "% of income" },
      ] },
      { title: "Returns and price growth", intro: "What the purchase has to earn, and how much it may count on prices rising.", fields: [
        { k: "constraints.min_return", t: "pct", label: "Minimum return on your own money", unit: "% a year", show: finObjective, help: "Leave blank and the X-Ray describes the return without calling it enough or not." },
        { k: "constraints.min_net_yield", t: "pct", label: "Minimum rent after costs, as a share of the price", unit: "% a year", show: letting },
        { k: "constraints.max_appr_dependency", t: "choice", label: "How much may the case rely on prices rising?", opts: O.apprMax, wide: true },
      ] },
      { title: "Under construction", show: isUC, fields: [
        { k: "constraints.max_delay_months", t: "num", label: "Longest delay you'd accept", unit: "months" },
        { k: "constraints.min_uc_gap", t: "money", label: "Smallest saving versus a ready home that makes it worth it" },
      ] },
      { title: "Legal checks that must be clear first", fields: [
        { k: "constraints.legal_required", t: "multi", label: "Which checks must be Done, all clear before you go ahead?", opts: (c) => E.DILIGENCE.filter((x) => x.when === "all" || x.when === ((c.decision || {}).status || "ready")).map((x) => [x.id, x.label]), wide: true },
      ] },
      { title: "Financial independence", show: (c) => c.household.fi_active, fields: [
        { k: "constraints.max_fi_delay_years", t: "num", label: "Don't push my financial-independence date back by more than", unit: "years" },
      ] },
    ] },
    { id: "scenarios", title: "Scenarios", short: "Scenarios", groups: [
      { title: "Price growth and inflation", intro: "These test what you can survive, not what will happen. Values marked Example are placeholders, not expectations: replace them with your own view. Each one is listed in the report, under Where each number comes from.", fields: [
        { k: "scenarios.base_appr", t: "pct", label: "Price growth you expect (base case)", unit: "% a year", scen: true },
        { k: "scenarios.upside_appr", t: "pct", label: "Price growth if things go well (upside)", unit: "% a year", scen: true },
        { k: "scenarios.inflation", t: "pct", label: "Inflation", unit: "% a year", scen: true, help: "Leave blank and returns after inflation are not shown." },
        { k: "scenarios.rent_growth", t: "pct", label: "Rent growth", unit: "% a year", scen: true, help: "Blank = same as inflation." },
        { k: "scenarios.vacancy_base_months", t: "num", label: "Months it sits empty in a normal year", unit: "months / year", scen: true, show: letting },
      ] },
      { title: "Three futures for the area", intro: "If part of the case is that this location will grow, test three versions of that story. No probabilities: the point is how much of the decision depends on the first one, and whether you can live with the other two.", fields: [
        { t: "custom", render: (c) => '<p class="field-note"><b>A · The area grows as you hope</b>: jobs, infrastructure and demand grow; homes here keep selling well. Uses your upside price growth (' + (isBlank(c.scenarios.upside_appr) ? "not set" : c.scenarios.upside_appr + "% a year") + ').</p>', wide: true },
        { k: "scenarios.thesis_b_appr", t: "pct", label: "B · The area improves, but new building holds prices back", unit: "% a year", scen: true, help: "Roads and services improve and the area becomes more useful, but many new homes nearby keep price growth modest." },
        { k: "scenarios.thesis_c_appr", t: "pct", label: "C · The growth doesn't come", unit: "% a year", scen: true, help: "Jobs or infrastructure fall short, water and access problems remain, and prices fall. Rents also stop growing." },
        { k: "scenarios.thesis_c_exit_extra", t: "pct", label: "C · Extra cost of selling when buyers are scarce", unit: "% of sale price", scen: true },
        { k: "life.thesis_b_happy", t: "choice", label: "Would you still be happy owning this property under Scenario B?", opts: O.happy, wide: true },
        { k: "life.thesis_c_survive", t: "choice", label: "Could your finances and life plans cope with Scenario C?", opts: O.happy, wide: true },
        { k: "life.thesis_note", t: "textarea", label: "Why?", wide: true },
      ] },
      { title: "Stress tests", fields: [
        { k: "scenarios.flat_years", t: "num", label: "Flat market for", unit: "years", scen: true },
        { k: "scenarios.price_fall_pct", t: "pct", label: "Price fall", unit: "% of value", scen: true },
        { k: "scenarios.rate_rise_bps", t: "num", label: "Interest rate rise", unit: "basis points (100 = 1 percentage point)", scen: true, show: loan },
        { k: "scenarios.income_months", t: "num", label: "Income interruption", unit: "months", scen: true },
        { k: "scenarios.vacancy_months", t: "num", label: "No tenant for a while", unit: "months empty", scen: true, show: letting },
        { k: "scenarios.delay_a", t: "num", label: "Construction delay A", unit: "months", scen: true, show: isUC },
        { k: "scenarios.delay_b", t: "num", label: "Construction delay B", unit: "months", scen: true, show: isUC },
        { k: "scenarios.shock_amount", t: "money", label: "A big unexpected expense: amount", scen: true },
        { k: "scenarios.shock_year", t: "num", label: "…in year", scen: true },
        { k: "scenarios.compound", t: "multi", label: "Combine into one compound stress (pick two or more)", opts: O.compound, wide: true, scen: true },
      ] },
    ] },
    { id: "review", title: "Review assumptions and evidence", short: "Review" },
    { id: "report", title: "The X-Ray", short: "X-Ray" },
  ];

  /* ---------- Echo helpers ----------------------------------------- */

  function ccy() { const c = cur(); return (c && c.market && c.market.currency) || "INR"; }
  const $m = (v) => E.money(v, ccy());

  function loanEcho(c) {
    const p = +c.property.purchase_price, l = +c.financing.loan_amount;
    if (!p || !l) return "";
    return "Loan is " + E.pct(l / p, 0) + " of the price; your down payment " + $m(p - l) + ".";
  }
  function cashNeedEcho(c) {
    try {
      const m = E.model(c), hh = E.household(m);
      if (!m.P) return "";
      return "Cash needed at purchase: " + $m(hh.cashNeed) + " (down payment, costs, fees, work)." + (hh.L1 !== null ? " Savings left after buying: " + $m(hh.L1) + "." : "");
    } catch (e) { return ""; }
  }

  /* ---------- Field rendering -------------------------------------- */

  const resolve = (x, c) => (typeof x === "function" ? x(c) : x);
  const visible = (f, c) => (f.show ? !!f.show(c) : true);
  const required = (f, c) => !!resolve(f.req, c);

  function fieldHTML(f, c) {
    if (!visible(f, c)) return "";
    if (f.t === "custom") return '<div class="field' + (f.wide ? " wide" : "") + '">' + f.render(c) + "</div>";
    const t = resolve(f.t, c), v = f.get ? f.get(c) : get(c, f.k), id = "f-" + f.k.replace(/\./g, "-");
    const unit = resolve(f.unit, c);
    const req = required(f, c) ? '<span class="req" title="Needed for a complete X-Ray of this branch">Required</span>' : "";
    const illus = f.scen && !(c.scenarios._touched || {})[f.k.split(".")[1]] && !isBlank(v) ? '<span class="tag-illus">Example</span>' : "";
    const lab = '<label class="field-label" for="' + id + '">' + esc(f.label) + req + illus + "</label>";
    let ctl = "";
    const opts = resolve(f.opts, c) || [];
    if (t === "choice") {
      ctl = '<div class="choices" role="group" aria-label="' + esc(f.label) + '">' + opts.map((o) =>
        '<button type="button" class="choice' + (o[2] ? " has-desc" : "") + (v === o[0] ? " is-on" : "") + '" data-k="' + f.k + '" data-v="' + esc(o[0]) + '" aria-pressed="' + (v === o[0]) + '"><span>' + esc(o[1]) + "</span>" + (o[2] ? '<small>' + esc(o[2]) + "</small>" : "") + "</button>").join("") + "</div>";
      return '<div class="field' + (f.wide ? " wide" : "") + '"><span class="field-label">' + esc(f.label) + req + illus + "</span>" + ctl + help(f) + "</div>";
    }
    if (t === "multi") {
      const arr = Array.isArray(v) ? v : [];
      ctl = '<div class="chips" role="group" aria-label="' + esc(f.label) + '">' + opts.map((o) =>
        '<button type="button" class="chip' + (arr.indexOf(o[0]) >= 0 ? " is-on" : "") + '" data-multi="' + f.k + '" data-v="' + esc(o[0]) + '" aria-pressed="' + (arr.indexOf(o[0]) >= 0) + '">' + esc(o[1]) + "</button>").join("") + "</div>";
      return '<div class="field' + (f.wide ? " wide" : "") + '"><span class="field-label">' + esc(f.label) + req + illus + "</span>" + ctl + help(f) + "</div>";
    }
    if (t === "toggle") {
      return '<div class="field' + (f.wide ? " wide" : "") + '"><label class="switch"><input type="checkbox" id="' + id + '" data-toggle="' + f.k + '"' + (v ? " checked" : "") + ' /><span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span><span class="switch-label">' + esc(f.label) + "</span></label>" + help(f) + "</div>";
    }
    if (t === "select") {
      ctl = '<select id="' + id + '" data-k="' + f.k + '" data-sel="1"><option value="">Choose…</option>' + opts.map((o) => '<option value="' + esc(o[0]) + '"' + (v === o[0] ? " selected" : "") + ">" + esc(o[1]) + "</option>").join("") + "</select>";
    } else if (t === "textarea") {
      ctl = '<textarea id="' + id + '" data-k="' + f.k + '" rows="2" placeholder="' + esc(f.placeholder || "") + '">' + esc(v) + "</textarea>";
    } else {
      const inputmode = t === "text" ? "text" : "decimal";
      const shown = t === "money" && !isBlank(v) ? Number(v).toLocaleString(E.CCY[ccy()] ? E.CCY[ccy()].locale : "en-US") : esc(v === undefined || v === null ? "" : v);
      ctl = '<div class="input-wrap">' + (t === "money" ? '<span class="pre">' + esc((E.CCY[ccy()] || {}).sym || "") + "</span>" : "") +
        '<input id="' + id + '" type="text" inputmode="' + inputmode + '" autocomplete="off" data-k="' + f.k + '" data-type="' + t + '" value="' + shown + '" placeholder="' + esc(f.placeholder || (t === "money" ? (ccy() === "INR" ? (f.monthly ? "e.g. 45k, 1.2L" : "e.g. 3cr, 45L") : (f.monthly ? "e.g. 25k" : "e.g. 1.2m, 850k")) : "")) + '" />' +
        (unit ? '<span class="post">' + esc(unit) + "</span>" : "") + "</div>";
    }
    const echo = '<div class="echo" data-echo="' + f.k + '">' + esc(echoText(f, c)) + "</div>";
    return '<div class="field' + (f.wide ? " wide" : "") + '">' + lab + ctl + echo + help(f) + "</div>";
  }
  const help = (f) => (f.help ? '<p class="help">' + esc(f.help) + "</p>" : "");
  function echoText(f, c) {
    const t = resolve(f.t, c), v = f.get ? f.get(c) : get(c, f.k);
    if (f.echo) return f.echo(c) || "";
    if (t === "money" && !isBlank(v)) return "= " + $m(+v);
    return "";
  }

  function groupHTML(g, c) {
    if (g.show && !g.show(c)) return "";
    const main = g.fields.map((f) => fieldHTML(f, c)).join("");
    const more = g.more && g.more.some((f) => visible(f, c))
      ? '<details class="more"' + (g.more.some((f) => f.k && !isBlank(get(c, f.k))) ? " open" : "") + '><summary>More detail (optional)</summary><div class="grid">' + g.more.map((f) => fieldHTML(f, c)).join("") + "</div></details>" : "";
    return '<section class="card group"><h3>' + esc(g.title) + "</h3>" + (g.intro ? '<p class="group-intro">' + esc(g.intro) + "</p>" : "") + '<div class="grid">' + main + "</div>" + more + "</section>";
  }

  /* ---------- Custom field renderers -------------------------------- */

  function renderFingerprintPreview(c) {
    const cc = D.COUNTRIES[c.market.country];
    if (!cc || !cc.fingerprint) return '<p class="field-note">No curated Housing System Fingerprint is bundled for this country. The Country layer will be shown as unavailable; the financial core still works.</p>';
    return '<div class="fp-mini"><span class="eyebrow-sm">Housing System Fingerprint · ' + esc(cc.name) + '</span><strong>' + esc(cc.fingerprint) + "</strong><p>" + esc(cc.meaning) + "</p></div>";
  }

  function renderSignals(c) {
    const sig = c.market.signals || {};
    return '<div class="signals">' + E.CITY_SIGNALS.map((s) => {
      const v = (sig[s.id] || {}).status || "unknown";
      return '<div class="signal"><span class="signal-name">' + esc(s.label) + '</span><div class="seg" role="group" aria-label="' + esc(s.label) + '">' +
        O.signal.map((o) => '<button type="button" class="seg-btn' + (v === o[0] ? " is-on" : "") + '" data-signal="' + s.id + '" data-v="' + o[0] + '" aria-pressed="' + (v === o[0]) + '">' + o[1] + "</button>").join("") +
        '</div><input type="text" class="signal-note" data-k="market.signals.' + s.id + '.note" value="' + esc((sig[s.id] || {}).note || "") + '" placeholder="Evidence / source (optional)" /></div>';
    }).join("") + "</div>";
  }

  function renderComps(c) {
    const rows = c.property.comps || [];
    const sel = (i, key, opts, v) => '<select data-row="property.comps" data-i="' + i + '" data-f="' + key + '">' + opts.map((o) => '<option value="' + o[0] + '"' + (v === o[0] ? " selected" : "") + ">" + o[1] + "</option>").join("") + "</select>";
    const inp = (i, key, v, ph, mode) => '<input type="text" inputmode="' + (mode || "decimal") + '" data-row="property.comps" data-i="' + i + '" data-f="' + key + '" value="' + esc(v === undefined ? "" : v) + '" placeholder="' + ph + '" />';
    return '<span class="field-label">Recent sales of similar homes</span><p class="help">Add what you actually have. Area is optional; prices per area are shown only when every record has one.</p>' +
      '<div class="rows">' + rows.map((r, i) => '<div class="row comp-row">' +
        '<label>Price' + inp(i, "price", r.price !== undefined && r.price !== "" ? Number(r.price).toLocaleString((E.CCY[ccy()] || {}).locale) : "", "price") + "</label>" +
        '<label>Area' + inp(i, "area", r.area, "optional") + "</label>" +
        '<label>Month' + '<input type="month" data-row="property.comps" data-i="' + i + '" data-f="date" value="' + esc(r.date || "") + '" /></label>' +
        '<label>Source type' + sel(i, "type", O.compType, r.type || "transaction") + "</label>" +
        '<label>Similarity' + sel(i, "similarity", O.similarity, r.similarity || "medium") + "</label>" +
        '<label class="row-note">Note' + inp(i, "note", r.note, "optional", "text") + "</label>" +
        '<button type="button" class="row-del" data-del="property.comps" data-i="' + i + '" aria-label="Remove this sale">×</button></div>').join("") +
      '</div><button type="button" class="btn-ghost" data-add="property.comps">+ Add a sale</button>';
  }

  function renderSchedule(c) {
    const rows = c.diligence.schedule || [];
    return '<span class="field-label">Payment schedule</span><p class="help">Month from booking and % of price. Payments at or after the promised possession month move with any delay. Leave empty to use an example plan paid in stages as construction progresses (20% at booking, the rest evenly to possession): flagged in the report.</p><div class="rows">' +
      rows.map((r, i) => '<div class="row sched-row"><label>Month<input type="text" inputmode="numeric" data-row="diligence.schedule" data-i="' + i + '" data-f="month" value="' + esc(r.month) + '" /></label><label>% of price<input type="text" inputmode="decimal" data-row="diligence.schedule" data-i="' + i + '" data-f="pct" value="' + esc(r.pct) + '" /></label><button type="button" class="row-del" data-del="diligence.schedule" data-i="' + i + '" aria-label="Remove instalment">×</button></div>').join("") +
      '</div><button type="button" class="btn-ghost" data-add="diligence.schedule">+ Add an instalment</button>';
  }

  function renderOutlays(c) {
    const rows = c.household.outlays || [];
    return '<span class="field-label">Known future outlays</span><p class="help">Education, caregiving, a business, anything material and dated.</p><div class="rows">' +
      rows.map((r, i) => '<div class="row outlay-row"><label class="row-note">What<input type="text" data-row="household.outlays" data-i="' + i + '" data-f="label" value="' + esc(r.label) + '" /></label><label>Amount<input type="text" inputmode="decimal" data-row="household.outlays" data-i="' + i + '" data-f="amount" value="' + esc(r.amount !== undefined && r.amount !== "" ? Number(r.amount).toLocaleString((E.CCY[ccy()] || {}).locale) : "") + '" /></label><label>In year<input type="text" inputmode="numeric" data-row="household.outlays" data-i="' + i + '" data-f="year" value="' + esc(r.year) + '" /></label><button type="button" class="row-del" data-del="household.outlays" data-i="' + i + '" aria-label="Remove outlay">×</button></div>').join("") +
      '</div><button type="button" class="btn-ghost" data-add="household.outlays">+ Add an outlay</button>';
  }

  function renderLegalAccess(c) {
    const v = (c.diligence.items || {}).legal_access || "unknown";
    return '<span class="field-label">Legally documented road / right-of-way access</span><div class="seg" role="group" aria-label="Legal access">' +
      O.dilStatus.map((o) => '<button type="button" class="seg-btn' + (v === o[0] ? " is-on" : "") + '" data-dil="legal_access" data-v="' + o[0] + '" aria-pressed="' + (v === o[0]) + '">' + o[1] + "</button>").join("") +
      '</div><p class="help">A road that exists is not the same as a right to use it. Recorded, not certified.</p>';
  }

  function renderServices(c) {
    const sv = (c.property.access || {}).services || {};
    return '<span class="field-label">Who provides essential services?</span><p class="help">Water is covered in the next section. Services run by a developer, private vendor or neighbour are dependencies you don\'t control.</p><div class="svc-grid">' +
      E.SERVICES.map((x) => '<label class="svc"><span>' + esc(x.label) + '</span><select data-k="property.access.services.' + x.id + '" data-sel="1"><option value="">—</option>' +
        Object.keys(E.PROVIDERS).map((k) => '<option value="' + k + '"' + (sv[x.id] === k ? " selected" : "") + ">" + esc(E.PROVIDERS[k]) + "</option>").join("") + "</select></label>").join("") + "</div>";
  }

  function renderDestinations(c) {
    const rows = c.property.destinations || [];
    const sel = (i, f, opts, v) => '<select data-row="property.destinations" data-i="' + i + '" data-f="' + f + '"><option value="">—</option>' + opts.map((o) => '<option value="' + o[0] + '"' + (v === o[0] ? " selected" : "") + ">" + esc(o[1]) + "</option>").join("") + "</select>";
    const inp = (i, f, v, ph, mode) => '<input type="text" inputmode="' + (mode || "decimal") + '" data-row="property.destinations" data-i="' + i + '" data-f="' + f + '" value="' + esc(v === undefined ? "" : v) + '" placeholder="' + ph + '" />';
    const kinds = Object.keys(E.DEST_KINDS).map((k) => [k, E.DEST_KINDS[k]]);
    return '<div class="rows">' + rows.map((r, i) => '<div class="row dest-row">' +
        "<label>Destination" + sel(i, "kind", kinds, r.kind) + "</label>" +
        '<label class="row-note">Name' + inp(i, "label", r.label, "optional", "text") + "</label>" +
        "<label>Km" + inp(i, "km", r.km, "km") + "</label>" +
        "<label>Normal min" + inp(i, "normal", r.normal, "min") + "</label>" +
        "<label>Peak min" + inp(i, "peak", r.peak, "min") + "</label>" +
        "<label>Last mile" + sel(i, "last_mile", O.lastMile, r.last_mile) + "</label>" +
        "<label>Other route?" + sel(i, "alt", O.ynu, r.alt) + "</label>" +
        '<button type="button" class="row-del" data-del="property.destinations" data-i="' + i + '" aria-label="Remove destination">×</button></div>').join("") +
      '</div><div class="chips">' + kinds.map((k) => '<button type="button" class="chip" data-add-dest="' + k[0] + '">+ ' + esc(k[1]) + "</button>").join("") + "</div>";
  }

  function renderCompare(c) {
    const cmp = c.life.compare || {};
    const seg = (d, f, opts, v) => '<div class="seg" role="group">' + opts.map((o) => '<button type="button" class="seg-btn' + (v === o[0] ? " is-on" : "") + '" data-cmp="' + d + '" data-f="' + f + '" data-v="' + o[0] + '" aria-pressed="' + (v === o[0]) + '">' + o[1] + "</button>").join("") + "</div>";
    return '<div class="cmp"><div class="cmp-row cmp-head"><span></span><span>How this home does</span><span>How much it matters</span></div>' + E.COMPARE_DIMS.map((d) => {
      const v = cmp[d.id] || {};
      return '<div class="cmp-row"><span class="cmp-label">' + esc(d.label) + "</span>" + seg(d.id, "rating", O.rating, v.rating) + seg(d.id, "importance", O.importance, v.importance) + "</div>";
    }).join("") + '</div><p class="help">Financial attractiveness isn\'t rated here: the X-Ray derives it from the economics, separately.</p>';
  }

  function renderDiligence(c) {
    const st = (c.decision || {}).status || "ready";
    const items = E.DILIGENCE.filter((x) => (x.when === "all" || x.when === st) && x.id !== "legal_access");
    const vals = c.diligence.items || {};
    return '<div class="dil">' + items.map((x) => {
      const v = vals[x.id] || "unknown";
      return '<div class="dil-row"><span class="dil-label">' + esc(x.label) + '</span><div class="seg" role="group" aria-label="' + esc(x.label) + '">' +
        O.dilStatus.map((o) => '<button type="button" class="seg-btn' + (v === o[0] ? " is-on" : "") + '" data-dil="' + x.id + '" data-v="' + o[0] + '" aria-pressed="' + (v === o[0]) + '">' + o[1] + "</button>").join("") + "</div></div>";
    }).join("") + "</div>";
  }

  /* ---------- Routing (v2.0) ---------------------------------------- */
  // Start here (#/) → 1 Your numbers → 2 The answer → 3 Full report, with
  // Refine (#/case/refine/<topic>) and How it works (#/method) one click away.

  // v1 step routes still resolve (saved links, the Worksheet's old hand-off).
  const OLD_STEPS = { frame: "decision", property: "property", financing: "loan", household: "household", life: "objective", redlines: "redlines", scenarios: "scenarios" };

  function route() {
    const h = location.hash.replace(/^#\/?/, "");
    const [a, b, x] = h.split("/");
    if (a !== "shared" && a !== "explore") { viewCase = null; ro = null; }
    if (a === "shared") return renderShared(h.slice("shared/".length));
    if (a === "explore") return renderExplore(b || "");
    if (a === "method") return renderMethod();
    if (a === "case") {
      if (!cur()) { if (b === "numbers") openCase(blankCase()); else return renderHome(); }
      if (OLD_STEPS[b]) { location.replace("#/case/refine/" + OLD_STEPS[b]); return; }
      if (b === "review") { location.replace("#/case/report/sources"); return; }
      if (b === "numbers") return renderNumbers();
      if (b === "answer") return renderAnswer();
      if (b === "report") return renderReport(x || "summary");
      if (b === "refine") return renderRefine(x || REFINE[0].id);
      return renderNumbers();
    }
    return renderHome();
  }
  window.addEventListener("hashchange", () => { route(); window.scrollTo(0, 0); });

  // The tool's page menu, pinned under the top bar on every page.
  function toolNav(active) {
    const has = !!cur() && !viewCase;
    const a = (href, key, label) => '<a href="' + href + '"' + (active === key ? ' aria-current="page"' : "") + ">" + label + "</a>";
    return '<nav class="toolnav" aria-label="X-Ray pages"><div class="wrap toolnav-inner">' +
      a("#/", "home", "Start here") + '<span class="toolnav-sep" aria-hidden="true"></span>' +
      a("#/case/numbers", "numbers", "1. Your numbers") +
      (has ? a("#/case/answer", "answer", "2. The answer") + a("#/case/report", "report", "3. Full report") : '<span class="toolnav-off">2. The answer</span><span class="toolnav-off">3. Full report</span>') +
      '<span class="toolnav-sep" aria-hidden="true"></span>' +
      (has ? a("#/case/refine", "refine", "Refine") : "") + a("#/method", "method", "How it works") +
      "</div></nav>";
  }

  /* ---------- Start here -------------------------------------------- */

  function renderHome() {
    const saved = Object.keys(state.cases).map((id) => ({ id, c: state.cases[id] })).sort((a, b) => (b.c.meta.updated || "").localeCompare(a.c.meta.updated || ""));
    const card = (h, p) => '<div class="o-card"><h3 class="o-h">' + h + "</h3><p>" + p + "</p></div>";
    app.innerHTML = toolNav("home") + '<main class="wrap page">' +
      '<section class="hero-intro"><h1>Property Decision X-Ray</h1><p class="lede">Does this property, at this price, financed this way, make sense for your household?</p></section>' +
      '<div class="o-four">' +
      card("What you get", "Four answers on one screen: what you are buying, the monthly gap between owning and renting, the price growth the purchase needs, and what it does to your savings. Then the top risks and what to check before signing.") +
      card("What you need", "Thirteen numbers you already know: price, the rent it would fetch, your loan, income, other EMIs, savings left after the down payment, and how long you will hold. Everything else starts at a stated default you can change.") +
      card("How long", "About 10 minutes: 5 to enter your numbers, 5 to read the answer. The full report and the Refine panels are there when you want more.") +
      card("What it won't do", "Give a score or a buy or don't-buy verdict. It shows what the purchase depends on. Your numbers stay in this browser.") +
      "</div>" +
      '<div class="home-actions"><button type="button" class="btn btn-gold" data-act="new">Start with your numbers</button>' +
      '<span class="home-or">or open an example from Article 14 (same apartment, same price, two households):</span>' +
      '<button type="button" class="btn-ghost" data-act="example" data-ex="A">Household A: the long-stay family</button>' +
      '<button type="button" class="btn-ghost" data-act="example" data-ex="B">Household B: the leveraged bet</button></div>' +
      (saved.length ? '<section class="o-sec"><h2 class="o-h2">Your cases</h2><p class="o-small">Stored only in this browser.</p><div class="saved">' +
        saved.map((s) => '<div class="saved-row"><a href="#/case/answer" data-open="' + s.id + '"><strong>' + esc(s.c.meta.name || "Untitled case") + "</strong><span>" +
          esc([s.c.market.city, s.c.property.purchase_price ? E.money(+s.c.property.purchase_price, s.c.market.currency) : ""].filter(Boolean).join(" · ")) +
          '</span></a><button type="button" class="btn-ghost small" data-delcase="' + s.id + '">Delete</button></div>').join("") + "</div></section>" : "") +
      "</main>";
  }

  /* ---------- Case header (name and case actions) -------------------- */

  function caseHeader() {
    const c = cur();
    return '<div class="case-head"><div class="case-name"><label for="case-name" class="sr">Case name</label><input id="case-name" data-k="meta.name" value="' + esc(c.meta.name || "") + '" /></div>' +
      '<div class="case-actions"><button type="button" class="btn-ghost small" data-act="newhh" title="Keep the property; enter a different household">Same property, another household</button><a class="btn-ghost small" href="#/">All cases</a></div></div>';
  }

  /* ---------- 1 Your numbers ------------------------------------------ */
  // About a dozen things a normal buyer knows. Everything else keeps a stated
  // default and lives under Refine.

  const NUM_FIELDS = [
    { k: "market.country", t: "select", label: "Country", opts: O.country, onChange: (c) => { const cc = D.COUNTRIES[c.market.country]; if (cc && cc.currency) c.market.currency = cc.currency; } },
    { k: "property.purchase_price", t: "money", label: "Property price" },
    { k: "decision.status", t: "choice", label: "Ready or under construction?", opts: O.status, onChange: (c) => { if (c.decision.status === "uc" && isBlank(c.diligence.months_to_possession)) c.diligence.months_to_possession = 36; } },
    { k: "_use", t: "choice", label: "Will you live in it or rent it out?", opts: [["self", "Live in it"], ["rent", "Rent it out"]],
      get: (c) => (c.decision.occupancy === "rent" || c.decision.occupancy === "resale" ? "rent" : c.decision.occupancy ? "self" : ""),
      set: (c, v) => { c.decision.occupancy = v; c.decision.purpose = v === "rent" ? (c.decision.purpose === "speculative" ? "speculative" : "investment") : (c.decision.purpose === "mixed" ? "mixed" : "home"); } },
    { k: "_rent", t: "money", label: "Monthly rent it would fetch", monthly: true, help: "What a tenant would pay for this home today.",
      get: (c) => (!isBlank(c.property.equivalent_market_rent) ? c.property.equivalent_market_rent : c.property.expected_monthly_rent),
      set: (c, v) => { c.property.equivalent_market_rent = v; c.property.expected_monthly_rent = v; } },
    { k: "decision.holding_years", t: "num", label: "Years you expect to hold it", unit: "years" },
    { k: "_loan", t: "money", label: "Loan amount", help: "Leave blank or 0 if you are paying cash.", echo: loanEcho,
      get: (c) => (c.financing.mode === "cash" ? 0 : c.financing.loan_amount),
      set: (c, v) => { c.financing.loan_amount = v; c.financing.mode = +v > 0 ? "loan" : "cash"; } },
    { k: "financing.rate", t: "pct", label: "Loan interest rate", unit: "% a year", show: (c) => c.financing.mode === "loan" },
    { k: "financing.tenure_years", t: "num", label: "Loan length", unit: "years", show: (c) => c.financing.mode === "loan" },
    { k: "household.income", t: "money", label: "Household income after tax", unit: "/ month", monthly: true },
    { k: "household.existing_debt_service", t: "money", label: "Other EMIs you already pay", monthly: true, unit: "/ month", help: "Car, personal or other home loans. 0 if none." },
    { k: "_savings", t: "money", label: "Savings left after the down payment", help: "Cash and investments you could reach within a month, after the down payment and purchase costs.",
      get: (c) => {
        if (!isBlank(c.household.liquid_after)) return c.household.liquid_after;
        if (isBlank(c.household.liquid)) return "";
        try { const l1 = E.household(E.model(c)).L1; return l1 === null ? "" : Math.round(l1); } catch (e) { return ""; }
      },
      set: (c, v) => { c.household.liquid_after = v; c.household.liquid = ""; } },
    { k: "life.opp_rate", t: "pct", label: "What your money would earn elsewhere", unit: "% a year", help: "For example a fixed deposit or your usual investments." },
    { k: "diligence.months_to_possession", t: "num", label: "Months until you get possession", unit: "months", show: isUC },
  ];
  const DEFAULT_KEYS = ["market.country", "property.purchase_price", "decision.status", "decision.holding_years", "financing.mode", "financing.loan_amount", "financing.rate", "financing.tenure_years", "household.income", "household.existing_debt_service", "household.liquid", "life.opp_rate"];

  function defaultsLine(c) {
    const m = E.model(c), sc = c.scenarios || {};
    const bits = [];
    if (m.defaulted.indexOf("acq") >= 0) bits.push("purchase-related costs like registration and stamp duty cost " + E.DEFAULT_COSTS.acqPct + "% of the price");
    if (m.defaulted.indexOf("owner") >= 0) bits.push("upkeep costs " + E.DEFAULT_COSTS.ownerPct + "% of the price a year");
    if (m.defaulted.indexOf("exit") >= 0) bits.push("selling costs " + E.DEFAULT_COSTS.exitPct + "% of the sale price");
    if (!(sc._touched || {}).base_appr && !isBlank(sc.base_appr)) bits.push("prices rise " + sc.base_appr + "% a year");
    if (!(sc._touched || {}).inflation && !isBlank(sc.inflation)) bits.push("inflation is " + sc.inflation + "% a year");
    return bits.length ? "Until you change them under Refine, the X-Ray assumes: " + bits.join("; ") + "." : "";
  }

  function renderNumbers() {
    const c = cur();
    const miss = E.coreMissing(c).map((x) => x.label);
    if (isBlank(c.life.opp_rate)) miss.push("What your money would earn elsewhere");
    app.innerHTML = toolNav("numbers") + '<main class="wrap page">' + caseHeader() +
      '<div class="pg-head"><h2>1. Your numbers</h2><p class="o-small">Amounts accept shorthand: 3cr, 45L, 1.2m, 850k.</p></div>' +
      '<section class="card num-card"><div class="grid num-grid">' + NUM_FIELDS.map((f) => fieldHTML(f, c)).join("") + "</div></section>" +
      '<div class="num-foot"><p class="o-small" id="defaults-line">' + esc(defaultsLine(c)) + ' <a href="#/case/refine">Refine</a></p>' +
      (miss.length ? '<p class="o-small need-line">Still needed: ' + esc(miss.join(", ")) + ".</p>" : "") +
      '<a class="btn btn-gold" href="#/case/answer">See the answer →</a></div></main>';
  }

  /* ---------- 2 The answer -------------------------------------------- */
  // Article 14's four questions, one line each, then the top risks and what to
  // check before signing. Fits one screen; the full report is one click away.

  function renderAnswer() {
    const c = cur();
    const core = E.coreMissing(c);
    if (core.length) {
      app.innerHTML = toolNav("answer") + '<main class="wrap page">' + caseHeader() + '<section class="card"><h3>Not enough to answer yet</h3><p class="group-intro">Fill in: ' +
        core.map((x) => esc(x.label)).join(", ") + '.</p><a class="btn" href="#/case/numbers">Back to your numbers</a></section></main>';
      return;
    }
    const R = E.run(c);
    lastR = R;
    app.innerHTML = toolNav("answer") + '<main class="wrap page">' + caseHeader() + answerHTML(R, false) + "</main>";
    if (reportTracked !== state.current) { reportTracked = state.current; track("report-viewed"); }
  }

  function answerHTML(R, readOnly) {
    const m = R.m, a = R.answer, $ = (v) => E.money(v, m.ccy), pc = (x, d) => E.pct(x, d === undefined ? 1 : d);
    const ec = a.econ, g = a.growth, f = a.finances;
    // 1. What am I buying?
    const q1 = esc(a.lead);
    const q1s = $(m.P) + ", " + (m.uc ? "under construction (possession in " + m.T0 + " months)" : "ready") + ", held for " + E.years(m.H) + (m.financed ? ", " + $(m.L) + " loan at " + m.rate + "%" : ", no loan") + ".";
    // 2. What drives its economics?
    let q2, q2s;
    if (ec.mode === "let") {
      // Say it as a monthly budget: what the tenant pays, what reaches you, what goes out, and who pays the gap.
      const vacM = m.R * m.vacBase / 12, agentM = m.R * (1 - m.vacBase / 12) * m.mgmtPct, findM = m.letCost / 12, outM = ec.emi + ec.ownerM;
      q2 = "The tenant pays " + $(m.R) + " a month. After allowing for months it sits empty and the costs of renting it out, about " + $(ec.rentNetM) + " a month reaches you. " +
        (m.financed ? "Your EMI (" + $(ec.emi) + ") and upkeep (" + $(ec.ownerM) + ") come to " + $(outM) + " a month. " : "Upkeep comes to " + $(ec.ownerM) + " a month. ") +
        (ec.topUpM > 0 ? "The rent covers only part of that, so you pay the other " + $(ec.topUpM) + " a month yourself, from your salary or savings."
          : "The rent covers all of it, with " + $(-ec.topUpM) + " a month left over for you.");
      const bits = [(m.vacBase ? "empty " + (m.vacBase === 1 ? "1 month" : m.vacBase + " months") + " a year (" + $(vacM) + " a month on average)" : "never empty"),
        (m.mgmtPct ? "an agent's fee of " + pc(m.mgmtPct, 0) + " of the rent (" + $(agentM) + " a month)" : "no agent's fee"),
        (m.letCost ? $(m.letCost) + " a year to find new tenants, such as brokerage (" + $(findM) + " a month)" : "nothing for finding new tenants")];
      q2s = "Assumed: " + esc(bits.join("; ")) + ". Change the empty months under " + refineLink("scenarios") + ", and the fees under " + refineLink("property") + "." +
        (ec.oppM !== null ? esc(" Separately, the " + $(ec.ownCap) + " of your own money in it could earn about " + $(ec.oppM) + " a month if invested elsewhere at " + pc(m.opp) + ".") : "");
    } else {
      q2 = "Owning costs about " + $(ec.costM) + " a month in the first year" + (ec.rentM ? "; renting the same home costs " + $(ec.rentM) + ". Owning costs " + $(Math.abs(ec.gapM)) + " a month " + (ec.gapM >= 0 ? "more" : "less") + "." : ". Enter the rent it would fetch on Your numbers to compare.");
      q2s = esc("Made up of: loan interest " + $(ec.interestM) + " · upkeep " + $(ec.ownerM) + " · buying and selling costs spread over " + E.years(ec.years) + " " + $(ec.txM) +
        (ec.oppM !== null ? " · what your own " + $(ec.ownCap) + " could have earned invested elsewhere at " + pc(m.opp) + ": " + $(ec.oppM) : "") + ". The part of the EMI that repays the loan is not counted as a cost: that money stays yours, as a bigger share of the home.");
    }
    // 3. What is the return relying on?
    let q3;
    const alt = g.kind === "rent" ? "renting and investing the difference at " + pc(m.opp || 0) : "investing at " + pc(m.opp || 0) + " elsewhere";
    if (m.opp === null) q3 = "Enter what your money would earn elsewhere to see this.";
    else if (g.kind === "none") q3 = "Enter the rent it would fetch to see this.";
    else if (!g.required) q3 = "Not enough inputs to work this out.";
    else if (g.required.bound === "below") q3 = "It beats " + alt + " even if prices fall.";
    else if (g.required.bound === "above") q3 = "Even 40% a year of price growth would not beat " + alt + ".";
    else q3 = "Prices need to rise about " + pc(g.required.value) + " a year to beat " + alt + ". Your base case assumes " + pc(m.base) + ".";
    const q3s = g.label ? "How much the case depends on price growth: " + g.label.toLowerCase() + "." : "";
    // 4. What does owning do to my finances?
    let q4;
    if (m.income === null) q4 = "Enter your income to see this.";
    else {
      q4 = (m.financed ? "The EMI takes " + pc(f.emiPct, 0) + " of your income (" + pc(f.dsPct, 0) + " with your other EMIs). " : "No loan. ") +
        (f.savings !== null ? "Savings left after buying: " + $(f.savings) + (f.months !== null ? ", enough for " + (f.months >= 120 ? "over 10 years" : E.months(f.months)) + " of " + (f.livingKnown ? "your outgoings" : "loan, upkeep and other EMIs") + " if income stopped." : ".") : "");
    }
    const qs = [["What am I buying?", q1, esc(q1s)], ["What does it cost or bring in each month?", q2, q2s], ["What is the return relying on?", q3, esc(q3s)], ["What does owning it do to my finances?", q4, f.livingKnown || m.income === null ? "" : "Add your living costs under " + refineLink("household") + " to include them."]];
    const gk = (l) => (l === "Potential disqualifier" ? "warn" : l === "Concern" ? "concern" : l === "Not assessed" || l === "Not checked yet" ? "none" : "");
    const secLink = (sec, label) => readOnly ? '<button type="button" class="link-btn" data-ro-sec="' + sec + '">' + label + "</button>" : '<a href="#/case/report/' + sec + '">' + label + "</a>";
    return '<div class="pg-head"><h2>2. The answer</h2><p class="o-small">A profile, not a verdict. Every number comes from the full report.</p></div>' +
      '<div class="ans-grid"><ol class="ans-q">' + qs.map((q, i) => '<li><span class="ans-n">' + (i + 1) + '</span><div><h3>' + q[0] + '</h3><p class="ans-line">' + q[1] + "</p>" + (q[2] ? '<p class="ans-sub">' + q[2] + "</p>" : "") + "</div></li>").join("") + "</ol>" +
      '<div class="ans-side">' +
      '<section class="card ans-card"><h3 class="o-h">Fundamental checks</h3><div class="gate-strip">' + a.gates.map((x) => '<span class="gs"><span>' + esc(x.name) + "</span>" + chip(x.label, gk(x.label)) + "</span>").join("") + "</div>" +
        '<p class="o-small">A serious problem in any one of these can\'t be made up for by strengths elsewhere. ' + secLink("summary", "Why each check reads this way") + "</p></section>" +
      '<section class="card ans-card"><h3 class="o-h">Top risks for this case: the purchase struggles if</h3>' + (a.risks.length ? '<ul class="ans-list">' + a.risks.map((x) => "<li>" + esc(x.text) + "</li>").join("") + "</ul>" : '<p class="o-small">No tested condition breaks.</p>') + "</section>" +
      '<section class="card ans-card"><h3 class="o-h">Check before signing</h3>' + (a.checks.length ? '<ul class="ans-list">' + a.checks.map((x) => "<li>" + (x.status === "problem" ? "<b>Problem found.</b> " : "") + esc(x.text) + "</li>").join("") + "</ul>" : '<p class="o-small">Everything you track is resolved.</p>') +
        (a.checksMore ? '<p class="o-small">' + a.checksMore + " more under " + secLink("questions", secTitle("questions")) + ".</p>" : "") + "</section>" +
      "</div></div>" +
      '<div class="ans-foot"><p class="o-small">' + esc(defaultsLine(viewCase || cur())) + "</p>" +
      '<div class="ans-actions">' + (readOnly ? '<button type="button" class="btn btn-gold" data-ro-tab="report">See the full report →</button>'
        : '<a class="btn btn-gold" href="#/case/report">See the full report →</a><a class="btn-ghost" href="#/case/numbers">Change your numbers</a><a class="btn-ghost" href="#/case/refine">Refine</a>' +
          (canShare ? '<button type="button" class="btn-ghost" data-act="share">Copy share link</button>' : "")) +
      '<button type="button" class="btn-ghost" data-act="print">Print / save memo</button></div></div>' +
      '<div id="share-box" class="share-box" hidden></div>';
  }

  /* ---------- Refine ---------------------------------------------------- */
  // Every v1 input, grouped by topic, one topic at a time. Fields that are on
  // Your numbers are not repeated here.

  const REFINE = [
    { id: "decision", title: "What the purchase is for", from: [["frame", "What job is this property meant to do?"]] },
    { id: "location", title: "City and neighbourhood", from: [["frame", "Where is it?"], ["frame", "What you know about the area"]] },
    { id: "property", title: "The property and its costs", from: [["property", "The home itself"], ["property", "Costs"]] },
    { id: "price", title: "Recent sales and price", from: [["property", "Recent sales and price"]] },
    { id: "access", title: "Access and services", from: [["property", "Access and services"]] },
    { id: "water", title: "Water supply", from: [["property", "Water supply"]] },
    { id: "getting-around", title: "Travel times", from: [["property", "Travel times"]] },
    { id: "construction", title: "Under-construction details", from: [["property", "Under construction"]], show: isUC },
    { id: "legal", title: "Legal checks", from: [["property", "Legal and documentation checks"]] },
    { id: "loan", title: "Loan details", from: [["financing", "How is it funded?"]] },
    { id: "household", title: "Your household's finances", layout: "pair", from: [["household", "Income and obligations"], ["household", "Assets"], ["household", "Financial independence (optional)"]] },
    { id: "objective", title: "What you want from it", from: [["life", "Would you want it if prices never rose?"], ["life", "The home that would be enough"], ["life", "How it compares on what matters to you"]] },
    { id: "alternative", title: "Your alternative", from: [["life", "What you would do instead"]] },
    { id: "redlines", title: "Your red lines", layout: "cols2", from: [["redlines", "Money you need to keep"], ["redlines", "Returns and price growth"], ["redlines", "Under construction"], ["redlines", "Legal checks that must be clear first"], ["redlines", "Financial independence"]] },
    { id: "scenarios", title: "Scenarios and stress tests", layout: "row", from: [["scenarios", "Price growth and inflation"], ["scenarios", "Three futures for the area"], ["scenarios", "Stress tests"]] },
  ];
  function refineGroups(topic) {
    return topic.from.map(([step, title]) => {
      const st = STEPS.find((s) => s.id === step), g = st && st.groups.find((x) => x.title === title);
      if (!g) return null;
      const keep = (f) => !f.k || DEFAULT_KEYS.indexOf(f.k) < 0;
      return Object.assign({}, g, { fields: g.fields.filter(keep), more: g.more ? g.more.filter(keep) : g.more });
    }).filter(Boolean);
  }

  // Layouts: "pair" = first two groups side by side (same height), the rest full width;
  // "row" = all groups side by side; "cols2" = groups two to a row.
  function refineBody(topic, c) {
    const gs = refineGroups(topic).filter((g) => !g.show || g.show(c)).map((g) => groupHTML(g, c));
    if (topic.layout === "pair") return '<div class="refine-pair">' + gs.slice(0, 2).join("") + "</div>" + gs.slice(2).join("");
    if (topic.layout === "row") return '<div class="refine-row">' + gs.join("") + "</div>";
    if (topic.layout === "cols2") return '<div class="refine-cols2">' + gs.join("") + "</div>";
    return gs.join("");
  }

  function renderRefine(id) {
    const c = cur();
    const topics = REFINE.filter((t) => !t.show || t.show(c));
    const topic = topics.find((t) => t.id === id) || topics[0];
    app.innerHTML = toolNav("refine") + '<main class="wrap page">' + caseHeader() +
      '<div class="pg-head"><h2>Refine</h2><p class="o-small">Optional. Change any default or add detail; the answer and the full report update.</p></div>' +
      '<div class="side-grid"><nav class="sec-nav" aria-label="Refine topics">' + topics.map((t) => '<a href="#/case/refine/' + t.id + '"' + (t === topic ? ' aria-current="page"' : "") + ">" + esc(t.title) + "</a>").join("") + "</nav>" +
      '<div class="side-main">' + refineBody(topic, c) +
      '<div class="step-foot"><a class="btn-ghost" href="#/case/numbers">← Your numbers</a><a class="btn btn-gold" href="#/case/answer">See the answer →</a></div></div></div></main>';
  }

  /* ---------- 3 Full report: one section at a time --------------------- */

  const SECTIONS = [
    { id: "summary", title: "Summary and key checks" }, { id: "profile", title: "At a glance" }, { id: "compare", title: "How the home rates for you" },
    { id: "thesis", title: "What the return relies on" }, { id: "conditions", title: "When it works, when it struggles" },
    { id: "stress", title: "Stress tests: if things go wrong" }, { id: "economics", title: "Returns, costs and the loan" },
    { id: "access", title: "Access, services and water" }, { id: "effective", title: "Travel times" }, { id: "finances", title: "Your savings and wealth" },
    { id: "alternative", title: "Compared with your alternative" }, { id: "market", title: "Country, city and price evidence" },
    { id: "questions", title: "Still to check" }, { id: "sources", title: "Where each number comes from" },
  ];
  const secTitle = (id) => esc((SECTIONS.find((x) => x.id === id) || {}).title || "");
  // Where each in-report link target lives (profile cards, gates, deep links).
  const ANCHOR_SECTION = {
    "x-gates": "summary", "x-compare": "compare", "x-effective": "effective", "x-thesis": "thesis", "x-scenarios": "thesis", "x-stress": "stress",
    "x-economics": "economics", "x-ledger": "economics", "x-rental": "economics", "x-housing": "economics", "x-uc": "economics",
    "x-access": "access", "x-household": "finances", "x-alt": "alternative", "x-market": "market", "x-price": "market", "x-open": "questions",
  };

  function renderReport(sec) {
    const c = cur();
    const core = E.coreMissing(c);
    if (core.length) { location.replace("#/case/answer"); return; }
    if (!SECTIONS.some((s) => s.id === sec)) sec = "summary";
    app.innerHTML = toolNav("report") + '<main class="wrap page">' + caseHeader() + reportShell(c, sec, false) + "</main>";
    afterReport(c);
  }

  function reportShell(c, sec, readOnly) {
    const R = E.run(c);
    lastR = R;
    const link = (s) => readOnly ? '<button type="button" data-ro-sec="' + s.id + '"' + (s.id === sec ? ' aria-current="page"' : "") + ">" + esc(s.title) + "</button>"
      : '<a href="#/case/report/' + s.id + '"' + (s.id === sec ? ' aria-current="page"' : "") + ">" + esc(s.title) + "</a>";
    return '<div class="pg-head"><h2>3. Full report</h2><span class="' + (R.completeness.complete ? "pill pill-ok" : "pill pill-partial") + '">' + (R.completeness.complete ? "Complete" : "Partial: " + esc(R.completeness.withheld.join("; ")) + " withheld") + "</span>" +
      '<span class="report-actions">' + (!readOnly && canShare ? '<button type="button" class="btn-ghost small" data-act="share">Copy share link</button>' : "") + '<button type="button" class="btn-ghost small" data-act="print">Print / save memo</button></span></div>' +
      '<div id="share-box" class="share-box" hidden></div>' +
      '<div class="side-grid"><nav class="sec-nav" aria-label="Report sections">' + SECTIONS.map(link).join("") + "</nav>" +
      '<div class="side-main report-main">' + sectionHTML(sec, R, c) + "</div></div>";
  }

  // Where to fix each kind of open question.
  const OQ_TOPIC = { Diligence: "legal", Price: "price", Costs: "property", Rent: "property", Household: "household", City: "location", Scenario: "scenarios",
    "Under construction": "construction", FI: "household", Water: "water", Access: "access", Objective: "objective" };
  const refineLink = (id) => { const t = REFINE.find((x) => x.id === id); return t ? '<a href="#/case/refine/' + id + '">Refine › ' + esc(t.title) + "</a>" : ""; };

  function sectionHTML(sec, R, c) {
    const m = R.m, $ = (v) => E.money(v, m.ccy);
    const cc = D.COUNTRIES[m.country] || D.COUNTRIES.OTHER;
    const purposeLabel = (O.purpose.find((x) => x[0] === m.purpose) || [, "—"])[1];
    if (sec === "summary") {
      return '<section class="memo"><span class="eyebrow-sm">Decision statement</span><dl class="memo-lines">' + (R.statementParts || []).map((x) => "<dt>" + esc(x.k) + "</dt><dd>" + esc(x.t) + "</dd>").join("") + '</dl><p class="memo-foot">A profile, not a verdict: each line stands on its own.</p></section>' +
        gatesHTML(R) +
        '<section class="block"><h3 class="block-h">What you are buying</h3><ol class="layers layers-case">' +
        "<li><b>Country</b><span>" + esc(cc.fingerprint ? cc.name + ": " + cc.fingerprint : (m.country === "OTHER" ? "No curated fingerprint" : cc.name)) + "</span></li>" +
        "<li><b>City</b><span>" + ([c.market.city, c.market.micro_market].filter(Boolean).length ? esc([c.market.city, c.market.micro_market].filter(Boolean).join(" · ")) : "Not entered (" + refineLink("location") + ")") + (R.city.stage ? " · " + esc((O.cityStage.find((x) => x[0] === R.city.stage) || [, ""])[1].toLowerCase()) : "") + "</span></li>" +
        "<li><b>Property</b><span>" + esc((O.ptype.find((x) => x[0] === c.property.property_type) || [, "Property"])[1]) + " · " + $(m.P) + " · " + (m.uc ? "under construction, possession in " + m.T0 + " months" : "ready") + "</span></li>" +
        "<li><b>Person</b><span>" + esc(purposeLabel) + " · " + esc((O.occupancy.find((x) => x[0] === m.occ) || [, ""])[1].toLowerCase()) + " · " + E.years(m.H) + " hold" + (m.financed ? " · loan " + E.pct(m.LTV, 0) + " of price" : " · no loan") + "</span></li></ol></section>";
    }
    if (sec === "profile") return '<section class="block"><h3 class="block-h">' + secTitle("profile") + '</h3><p class="block-sub">Each label belongs to its own card, with its rule in How it works. Nothing is added up.</p><div class="profile">' + profileCards(R, c).join("") + "</div></section>";
    if (sec === "compare") return compareHTML(R);
    if (sec === "thesis") return hiddenThesis(R);
    if (sec === "conditions") {
      return '<section class="block"><div class="ws-cols"><div class="wcol works"><h3 class="block-h">The purchase works if…</h3>' + (R.works.length ? "<ul>" + R.works.map((x) => "<li>" + esc(x.text) + "</li>").join("") + "</ul>" : '<p class="muted">Not enough inputs to state conditions.</p>') +
        '</div><div class="wcol struggles"><h3 class="block-h">The purchase struggles if…</h3>' + (R.struggles.length ? "<ul>" + R.struggles.map((x) => "<li>" + esc(x.text) + "</li>").join("") + "</ul>" : '<p class="muted">No tested condition breaches your red lines or exposes a fragile thesis.</p>') + "</div></div>" +
        '<div class="tradeoff"><span class="eyebrow-sm">Key trade-off</span>' + (R.tradeoff.pair.length ? '<div class="tradeoff-pair"><span>' + esc(R.tradeoff.pair[0]) + '</span><span class="tradeoff-arrow" aria-hidden="true">⇄</span><span>' + esc(R.tradeoff.pair[1]) + "</span></div>" : "") + "<p>" + esc(R.tradeoff.text) + "</p></div></section>";
    }
    if (sec === "stress") return stressHTML(R, c);
    if (sec === "economics") return economicsHTML(R, c);
    if (sec === "access" || sec === "effective") {
      const parts = accessHTML(R).split('<h4 class="sub-h">Travel times</h4>');
      return sec === "access" ? parts[0] + "</section>" : '<section class="block" id="x-effective"><h3 class="block-h">' + secTitle("effective") + '</h3>' + (parts[1] || "</section>");
    }
    if (sec === "finances") return householdHTML(R);
    if (sec === "alternative") return alternativeHTML(R, c);
    if (sec === "market") return marketHTML(R, c);
    if (sec === "questions") return '<section class="block" id="x-open"><h3 class="block-h">' + secTitle("questions") + '</h3><ul class="oq">' + R.openQuestions.map((q) => '<li><span class="oq-kind">' + esc(q.kind) + "</span><span>" + esc(q.text) + (OQ_TOPIC[q.kind] ? ' <span class="oq-where">' + refineLink(OQ_TOPIC[q.kind]) + "</span>" : "") + "</span></li>").join("") + "</ul></section>";
    if (sec === "sources") return provenanceTable(provenance(c, R));
    return "";
  }

  // Print / save memo: every report section, one after another.
  function allSectionsHTML(c) {
    const R = E.run(c);
    lastR = R;
    return '<div class="print-all">' + answerHTML(R, true) + SECTIONS.map((s) => '<section class="print-sec"><h2 class="print-h">' + esc(s.title) + "</h2>" + sectionHTML(s.id, R, c) + "</section>").join("") + "</div>";
  }

  // Jump to an in-report target, switching section first if needed.
  function goToAnchor(id) {
    const show = () => { const el = document.getElementById(id); if (el) { if (el.tagName === "DETAILS") el.open = true; el.scrollIntoView({ block: "start", behavior: "instant" }); } };
    if (document.getElementById(id)) return show();
    const sec = ANCHOR_SECTION[id];
    if (!sec) return;
    if (viewCase && ro) { ro.tab = "report"; ro.section = sec; paintRO(); setTimeout(show, 60); return; }
    location.hash = "#/case/report/" + sec;
    setTimeout(show, 80);
  }

  function provenance(c, R) {
    const rows = [];
    const tag = (src) => src;
    const add = (group, label, value, src, note) => rows.push({ group, label, value, src, note: note || "" });
    const $ = (v) => (isBlank(v) ? "—" : $m(+v));
    const pctv = (v) => (isBlank(v) ? "—" : v + "%");
    const u = (v) => (isBlank(v) ? "Not provided" : "Your input");
    const cc = D.COUNTRIES[c.market.country];
    add("Country", "Housing System Fingerprint", cc && cc.fingerprint ? cc.name + ": " + cc.fingerprint : "Unavailable", cc && cc.fingerprint ? "Curated framework" : "Not provided", cc && cc.fingerprint ? D.FINGERPRINT_SOURCE.source_name + " · " + D.FINGERPRINT_SOURCE.as_of_date : "");
    const sig = c.market.signals || {};
    const nSig = E.CITY_SIGNALS.filter((s) => (sig[s.id] || {}).status && sig[s.id].status !== "unknown").length;
    add("City", "City signals", nSig + " of " + E.CITY_SIGNALS.length + " marked", nSig ? "Your input" : "Not provided", "Your own observations; no external city data is used.");
    add("Property", "Property price", $(c.property.purchase_price), u(c.property.purchase_price));
    if (letting(c)) add("Property", "Expected rent", $(c.property.expected_monthly_rent), u(c.property.expected_monthly_rent));
    if (selfUse(c)) add("Property", "Equivalent market rent", $(c.property.equivalent_market_rent), u(c.property.equivalent_market_rent));
    const dflt = R ? R.m.defaulted : [];
    const acq = ["stamp", "registration", "brokerage", "legal", "other"].reduce((s, k) => s + (+c.property.acq[k] || 0), 0);
    if (dflt.indexOf("acq") >= 0) add("Property", "Purchase-related costs", $(R.m.acq), "Default", E.DEFAULT_COSTS.acqPct + "% of the price. Enter actual costs under Refine, The property and its costs.");
    else add("Property", "Purchase-related costs", acq ? $(acq) : "—", ["stamp", "registration", "brokerage", "legal", "other"].some((k) => !isBlank(c.property.acq[k])) ? "Your input" : "Not provided");
    const own = ["maintenance", "property_tax", "insurance", "repairs"].reduce((s, k) => s + (+c.property.owner[k] || 0), 0);
    if (dflt.indexOf("owner") >= 0) add("Property", "Upkeep a year", $(R.m.ownerAnnual - R.m.waterCostAnnual), "Default", E.DEFAULT_COSTS.ownerPct + "% of the price a year.");
    else add("Property", "Upkeep a year", own ? $(own) : "—", ["maintenance", "property_tax", "insurance", "repairs"].some((k) => !isBlank(c.property.owner[k])) ? "Your input" : "Not provided");
    if (dflt.indexOf("exit") >= 0) add("Property", "Selling costs", E.DEFAULT_COSTS.exitPct + "%", "Default", "Of the sale price.");
    else add("Property", "Selling costs", pctv(c.property.exit_cost_pct), u(c.property.exit_cost_pct));
    if (!isBlank(c.household.liquid_after)) add("Household", "Savings left after buying", $(c.household.liquid_after), "Your input", "Savings before buying are worked out from this plus the cash the purchase needs.");
    add("Property", "Recent sales of similar homes", (c.property.comps || []).length + " record(s)", (c.property.comps || []).length ? "Your input" : "Not provided", "Each keeps its source type: transaction, listing, valuation, estimate or reference.");
    if (isUC(c)) {
      add("Under construction", "Payment schedule", (c.diligence.schedule || []).length ? (c.diligence.schedule.length + " instalments") : "Example plan", (c.diligence.schedule || []).length ? "Your input" : "Example value");
      add("Under construction", "Price of a similar ready home", $(c.diligence.ready_comparable_price), u(c.diligence.ready_comparable_price));
    }
    if (loan(c)) {
      add("Financing", "Loan", $(c.financing.loan_amount), u(c.financing.loan_amount));
      add("Financing", "Rate", pctv(c.financing.rate) + " " + (c.financing.rate_type || ""), u(c.financing.rate), "Your offered terms; no market rate assumed.");
      add("Financing", "Loan length", isBlank(c.financing.tenure_years) ? "—" : c.financing.tenure_years + " years", u(c.financing.tenure_years));
    }
    add("Household", "After-tax income", $(c.household.income), u(c.household.income));
    add("Household", "Living expenses", $(c.household.living_expenses), u(c.household.living_expenses));
    add("Household", "Savings / long-term investments", $(c.household.liquid) + " / " + $(c.household.financial), isBlank(c.household.liquid) ? "Not provided" : "Your input");
    const w = c.property.water || {}, ac = c.property.access || {};
    add("Property", "Legal access", (O.dilStatus.find((o) => o[0] === ((c.diligence.items || {}).legal_access || "unknown")) || [, "Unknown"])[1], (c.diligence.items || {}).legal_access && c.diligence.items.legal_access !== "unknown" ? "Your input" : "Not provided", "Recorded, not certified.");
    add("Property", "Physical access", [ac.type, ac.last_mile, ac.year_round].filter(Boolean).length ? [ac.type, ac.last_mile, ac.year_round].filter(Boolean).join(" · ") : "—", [ac.type, ac.last_mile, ac.year_round].some(Boolean) ? "Your input" : "Not provided");
    add("Property", "Water", (w.sources || []).length ? (w.sources || []).length + " source(s)" + (w.primary ? ", primary " + w.primary : "") : "—", (w.sources || []).length ? "Your input" : "Not provided", "No groundwater or reliability data is fetched or inferred.");
    const wc = (+w.tanker_monthly || 0) * 12 + (+w.treatment_annual || 0) + (+w.pumping_annual || 0);
    if (wc) add("Property", "Water costs added to owner costs", $m(wc) + " / year", "Your input");
    add("Property", "Travel times", (c.property.destinations || []).length + " destination(s)", (c.property.destinations || []).length ? "Your input" : "Not provided");
    add("Alternative", "What your money would earn elsewhere", pctv(c.life.opp_rate), isBlank(c.life.opp_rate) ? "Not provided" : "Your scenario", "Never assumed to be shares.");
    const t = c.scenarios._touched || {};
    [["thesis_b_appr", "Scenario B price growth", "%"], ["thesis_c_appr", "Scenario C price growth", "%"], ["thesis_c_exit_extra", "Scenario C extra selling cost", "%"], ["base_appr", "Base-case price growth", "%"], ["upside_appr", "Upside price growth", "%"], ["inflation", "Inflation", "%"], ["rent_growth", "Rent growth", "%"], ["price_fall_pct", "Price-fall stress", "%"], ["rate_rise_bps", "Interest rate rise tested", " basis points (100 = 1 percentage point)"], ["income_months", "Income interruption", " months"]].forEach((x) => {
      const v = c.scenarios[x[0]];
      add("Scenarios", x[1], isBlank(v) ? (x[0] === "rent_growth" ? "= inflation" : "—") : v + x[2], isBlank(v) ? (x[0] === "rent_growth" ? "Model-derived" : "Not provided") : t[x[0]] ? "Your scenario" : "Example value");
    });
    if (R) {
      add("Derived", "Valuation confidence rule", R.evidence.label, "Product rule of thumb", E.EVIDENCE_RULES.note);
      add("Derived", "Where the return comes from", R.assetCharacter, "Product rule of thumb", "Price growth over 70% of the base-case gains = mostly from price growth; under 40% = mostly from rent.");
      add("Derived", "Fundamental checks", R.gates.map((g) => g.name + ": " + g.label).join(" · "), "Product rule of thumb", "Each check has its own visible rule; checks are never combined.");
      add("Derived", "Rush-hour rule", "≥ 1.5× and ≥ 20 min extra", "Product rule of thumb", E.ACCESS_RULES.note);
      if (c.household.fi_active) add("Derived", "Financial independence: no-change band", "± " + E.FI_NEUTRAL_YEARS + " years", "Product rule of thumb", "A change smaller than this in the years to financial independence is reported as no real change.");
    }
    return rows;
  }

  function provenanceTable(rows, open) {
    const cls = (s) => ({ "Default": "src-illus", "Your input": "src-user", "Your scenario": "src-user", "Example value": "src-illus", "Example plan": "src-illus", "Not provided": "src-none", "Curated framework": "src-ext", "Product rule of thumb": "src-heur", "Model-derived": "src-model" }[s] || "");
    // Two half-tables side by side on wide screens (one table on phones).
    const table = (part) => '<div class="table-scroll"><table class="grid prov"><thead><tr><th>Layer</th><th>Input</th><th>Value</th><th>Source</th></tr></thead><tbody>' +
      part.map((r) => "<tr><td>" + esc(r.group) + "</td><td>" + esc(r.label) + (r.note ? '<small class="prov-note">' + esc(r.note) + "</small>" : "") + "</td><td>" + esc(r.value) + '</td><td><span class="src ' + cls(r.src) + '">' + esc(r.src) + "</span></td></tr>").join("") + "</tbody></table></div>";
    const half = Math.ceil(rows.length / 2);
    return '<section class="card"><h3>' + secTitle("sources") + '</h3><div class="legend-row"><span class="src src-user">Your input</span><span class="src src-illus">Default</span><span class="src src-ext">Curated framework</span><span class="src src-heur">Product heuristic</span><span class="src src-none">Not provided</span></div>' +
      '<div class="prov-halves">' + table(rows.slice(0, half)) + table(rows.slice(half)) + "</div></section>";
  }

  /* ---------- Report (spec §14) ------------------------------------ */

  let lastR = null;

  // Status colours, one rule everywhere: green = good, amber = needs attention, red = bad,
  // grey = neutral or not assessed. An explicit kind still wins ("none" forces grey).
  const TONE = {
    good: ["Acceptable", "Low", "Strong", "All clear", "Positive", "Within your red lines", "No red line affected", "Above your minimum"],
    concern: ["Concern", "Moderate", "Mixed", "Partly cleared", "Neutral"],
    warn: ["Potential disqualifier", "High", "Weak", "Not cleared", "Negative", "Below your minimum"],
  };
  const toneOf = (label) => (TONE.good.indexOf(label) >= 0 ? "good" : TONE.warn.indexOf(label) >= 0 ? "warn" : TONE.concern.indexOf(label) >= 0 ? "concern" : (/^Breaks/.test(label) ? "warn" : ""));
  const chip = (label, kind) => { const k = kind === "none" ? "none" : (toneOf(label) || kind || ""); return '<span class="lbl' + (k ? " lbl-" + k : "") + '">' + esc(label) + "</span>"; };
  // Legal-check status in plain words (the engine's labels stay as data).
  const EXEC_LABEL = { "Resolved": "All clear", "Partially resolved": "Partly cleared", "Unresolved": "Not cleared", "Unknown": "Not checked" };

  function profileCards(R, c) {
    const m = R.m, $ = (v) => E.money(v, m.ccy), cards = [];
    const goTo = (anchor) => "Go to " + ((SECTIONS.find((x) => x.id === ANCHOR_SECTION[anchor]) || {}).title || "the detail") + " →";
    const card = (title, label, body, anchor, kind) => cards.push('<div class="pcard"><div class="pcard-top"><span class="pcard-t">' + esc(title) + "</span>" + (label ? chip(label, kind) : chip("Not labelled", "none")) + '</div><p>' + body + "</p>" + (anchor ? '<a class="pcard-more" href="#' + anchor + '" data-scroll="' + anchor + '">' + goTo(anchor) + '</a>' : "") + "</div>");
    const cc = D.COUNTRIES[m.country];
    card("Housing system", cc && cc.fingerprint ? "Context" : "Unavailable", cc && cc.fingerprint ? esc(cc.fingerprint) + ". Describes the machine; it does not grade it." : "No curated fingerprint for this country: shown as unavailable, not inferred.", "x-market");
    card("City context", R.city.insufficient ? "Insufficient data" : R.city.provided + " of " + R.city.total + " signals", R.city.insufficient ? "No local signals entered." : (R.city.tailwind.length ? "Helping demand: " + esc(R.city.tailwind.join(", ").toLowerCase()) + ". " : "") + (R.city.headwind.length ? "Working against demand: " + esc(R.city.headwind.join(", ").toLowerCase()) + ". " : "") + (R.city.unknown.length ? "Unknown: " + R.city.unknown.length + "." : ""), "x-market", R.city.insufficient ? "none" : "");
    card("Price evidence", R.evidence.label, esc(R.evidence.reason) + (R.evidence.indicative && R.evidence.position ? " Your price is <b>" + R.evidence.position + "</b> the range of " + (R.evidence.basisIsTx ? "transactions" : "observations") + "." : ""), "x-price", R.evidence.label === "Insufficient" ? "none" : "");
    const gk = (l) => (l === "Potential disqualifier" ? "warn" : l === "Concern" ? "concern" : l === "Not assessed" || l === "Not checked yet" ? "none" : "");
    const A = R.access;
    card("Access and services", A.gate.label, A.assessed ? "Reached by " + esc(E.ACCESS_TYPES[A.type] || "an unrecorded route") + "; last mile " + esc(A.lastMile || "not recorded") + "; " + ({ yes: "usable year-round", seasonal: "seasonal problems", no: "not usable year-round" }[A.yearRound] || "year-round use unknown") + ". Legal access: " + esc((O.dilStatus.find((o) => o[0] === A.legal) || [, "unknown"])[1].toLowerCase()) + "." : "Not recorded: ownership rights and functional control are not the same thing.", "x-access", gk(A.gate.label));
    card("Water security", R.water.gate.label, R.water.assessed ? esc(R.water.chain.map((x) => x.status).join(" → ")) + "." : "Not recorded: unknown, not assumed.", "x-access", gk(R.water.gate.label));
    const X = R.effective;
    card("Travel times", X.assessed ? X.rows.length + " destination" + (X.rows.length > 1 ? "s" : "") : "Not assessed", X.assessed ? (X.flagged.length ? esc(X.flagged.slice(0, 2).map((r) => r.label + ": " + r.flags.join(", ")).join("; ")) + "." : "No destination is peak-sensitive, single-route or behind a poor last mile.") : "Add the places your household needs to reach: distance alone isn't access.", "x-access", X.assessed ? "" : "none");
    const sh = R.apprShare;
    card("Where the return comes from", R.assetCharacter, sh === null ? "Not enough to split." : "In your base case, about " + E.pct(sh, 0) + " of the gain comes from prices rising and " + E.pct(1 - sh, 0) + " from " + (m.letting ? "rent after costs" : "living there instead of paying rent") + (R.rental ? ". Rent after costs is " + E.pct(R.rental.netYield, 1) + " of the price a year." : "."), "x-economics");
    const fd = R.apprDep.financial, hd = R.apprDep.home;
    if (fd) card(m.purpose === "mixed" ? "Reliance on price growth: as an investment" : "Reliance on price growth", fd.label, "Against " + esc(fd.objective) + ". " + esc(fd.reason), "x-thesis", fd.label === "High" ? "warn" : "");
    if (hd) card(m.purpose === "mixed" ? "Reliance on price growth: as a home" : "Reliance on price growth", hd.label, esc(hd.reason), "x-thesis", hd.label === "High" ? "warn" : "");
    card("Risk from the loan", R.leverage.label, esc(R.leverage.reason), "x-stress", R.leverage.label === "High" ? "warn" : R.leverage.label === "Not applicable" ? "none" : "");
    const hh = R.hh;
    card("Savings after buying", hh.L1 === null ? null : m.reserve === null ? "No minimum set" : (R.stress[0].breaches.some((t) => t.id === "min_liquid") ? "Below your minimum" : "Above your minimum"),
      hh.L1 === null ? "Savings not entered." : "Savings left after buying " + $(hh.L1) + (hh.before ? " (from " + $(hh.before.liquid) + ")" : "") + (m.reserve !== null ? "; the minimum you want to keep " + $(m.reserve) : "") + (hh.gapToFinancial ? ". The purchase needs " + $(hh.gapToFinancial) + " more than your savings, taken from long-term investments" : "") + ".", "x-household", hh.L1 !== null && m.reserve !== null && R.stress[0].breaches.some((t) => t.id === "min_liquid") ? "warn" : "");
    card("How much of your wealth is in property", "Facts only", hh.before && hh.after ? "What you own of property, after loans, goes from " + E.pct(hh.before.equityShare || 0, 0) + " to " + E.pct(hh.after.equityShare || 0, 0) + " of your net worth; property's full value goes from " + E.pct(hh.before.grossShare, 0) + " to " + E.pct(hh.after.grossShare, 0) + " of everything you own." + (hh.after.re ? " " + E.pct(hh.reCity1 / hh.after.re, 0) + " of your property is in this city" + (m.incomeSameCity ? ", where your income also depends." : ".") : "") + " No fixed limit is applied." : "Assets not entered.", "x-household", "none");
    card("How much you value living there", R.utility.label, esc(R.utility.reason), "x-thesis", R.utility.label === "Not the job of this purchase" ? "none" : "");
    card("Legal and project checks", EXEC_LABEL[R.execution.label] || R.execution.label, esc(R.execution.reason), "x-open", "");
    card("Effect on financial independence", R.fire.status, esc(R.fire.reason), "x-household", R.fire.status === "Not assessed" ? "none" : R.fire.status === "Negative" ? "warn" : "");
    return cards;
  }

  // How each bar of "What creates the return" is calculated, with this case's numbers.
  function waterfallKey(R) {
    const m = R.m, d = R.decomp, T = R.sims.base.totals, s = R.sims.base, $ = (v) => E.money(v, m.ccy), Y = E.years(m.H);
    const rows = [["Price change", $(d.capital), "Sale price after " + Y + " at your base case of " + E.pct(m.base) + " a year (" + $(s.V) + "), minus the price you pay (" + $(m.P) + ")."]];
    if (m.letting) rows.push(["Net rent", $(d.rentNet), "Rent collected over " + Y + ", after months it sits empty, the agent's fee and the cost of finding new tenants."]);
    if (m.selfUse && d.imputed) rows.push(["Housing received", $(d.imputed), "The rent you would otherwise pay for this home over " + Y + ". Shown for comparison; it is not cash."]);
    rows.push(["Owner costs", $(d.owner), "Upkeep over " + Y + ": maintenance, property tax, insurance, repairs and any water costs."]);
    rows.push(["Buying and selling costs", $(d.friction), "Purchase-related costs (" + $(m.acq) + ") + renovation or fit-out (" + $(m.work) + ") + selling costs (" + $(s.exitCost) + ")."]);
    const imp = m.selfUse && d.imputed ? d.imputed : 0, asset = d.capital + d.rentNet + imp + d.owner + d.friction;
    rows.push(["Asset gain", $(asset), "The sum of the bars above: what the property itself earns, before the loan."]);
    if (m.financed) {
      rows.push(["Interest & fees", $(d.financing), "Loan interest paid over " + Y + " (" + $(T.interest + T.preEmi) + ") plus loan fees (" + $(m.fees) + ")."]);
      rows.push(["Your gain", $(asset + d.financing), "Asset gain minus interest and fees: what the property earns for you after the loan."]);
    }
    // Each row carries the same colour as its bar: blue money in, red costs, gold asset gain, green (or red) your gain.
    const last = rows[rows.length - 1][0], val = { "Price change": d.capital, "Net rent": d.rentNet, "Asset gain": asset, "Your gain": asset + d.financing };
    const tone = (lab) => { const v = val[lab]; if (lab === last) return v >= 0 ? "good" : "bad"; if (lab === "Housing received") return "imp"; if (lab === "Asset gain") return "gold"; if (v != null && v >= 0) return "in"; return "bad"; };
    return '<table class="grid kv wf-key"><tbody>' + rows.map((r) => { const t = tone(r[0]); return '<tr><td><b><i class="sw sw-' + t + '"></i>' + r[0] + "</b><small>" + esc(r[2]) + '</small></td><td class="wf-' + t + '">' + r[1] + "</td></tr>"; }).join("") + "</tbody></table>" +
      '<p class="chart-hint">Totals are simply added up across the years, without adjusting for when each rupee arrives.</p>';
  }

  function hiddenThesis(R) {
    const m = R.m, $ = (v) => E.money(v, m.ccy);
    const eng = m.engines.filter((e) => e !== "none").map((e) => E.ENGINES[e]);
    let s = '<section class="block" id="x-thesis"><h3 class="block-h">' + secTitle("thesis") + '</h3>';
    s += '<p class="thesis">' + (eng.length ? "You expect the return to come from <b>" + esc(eng.join(", ")) + "</b>. " : m.engines.indexOf("none") >= 0 ? "You haven't identified what creates the return: <b>that is itself useful information</b>. " : "You didn't say what you expect to drive the return. ") +
      "In your base case (prices rising " + E.pct(m.base) + " a year), the property itself returns <b>" + E.pct(R.ledger.unlevIRR) + "</b>" + (m.selfUse && R.ledger.unlevIRRImp !== null ? " a year before the loan, or " + E.pct(R.ledger.unlevIRRImp) + " counting the rent you no longer pay" : " a year before the loan") +
      "; the return on your own money, after the loan, is <b>" + E.pct(R.ledger.eqIRR) + "</b> a year" + (m.selfUse && R.ledger.eqIRRImp !== null ? " (" + E.pct(R.ledger.eqIRRImp) + " counting rent saved)" : "") + ". The two differ because the loan changes how much of your own money is in it.</p>";
    s += '<div class="chart-card card"><div class="chart-title">How much does the case depend on prices rising?</div><div class="chart-wrap"><svg id="dep-chart" viewBox="0 0 720 300" role="img" aria-label="Outcome against yearly price growth, with your scenarios marked"></svg></div><p class="chart-hint" id="dep-hint"></p></div>';
    s += '<div class="chart-card card"><div class="chart-title">What creates the return: base case, before and after the loan</div><div class="chart-wrap"><svg id="wf-chart" viewBox="0 0 720 300" role="img" aria-label="Waterfall of the base-case return components"></svg></div><p class="chart-hint">Totals over ' + E.years(m.H) + ", simply added up. " + (m.selfUse ? "“Housing received” is the rent you would otherwise pay: shown for comparison, never counted as cash. " : "") + "The loan repaid is not shown: it is your own money moving into the home, not profit and not a cost.</p>" + waterfallKey(R) + "</div>";
    s += thesisHTML(R);
    return s + "</section>";
  }

  const capFirst = (x) => x.charAt(0).toUpperCase() + x.slice(1);

  function gatesHTML(R) {
    const kind = (l) => (l === "Potential disqualifier" ? "warn" : l === "Concern" ? "concern" : l === "Not assessed" || l === "Not checked yet" ? "none" : "");
    const empty = { title: "All title and approval checks are clear.", access: "No access information recorded.", water: "No water information recorded: unknown, not assumed.", finance: "You haven't set a limit on savings, monthly spending or EMIs yet, so there is nothing to test against." };
    const link = { title: "x-open", access: "x-access", water: "x-access", finance: "x-stress" };
    return '<section class="block" id="x-gates"><h3 class="block-h">Fundamental checks</h3><p class="block-sub">Some problems can\'t be made up for elsewhere: no view, finish, community or expected profit makes up for a serious problem with the title, access, water or loan. Each check has its own rule, and they are never averaged.</p><div class="gates">' +
      R.gates.map((g) => '<div class="gate gate-' + (kind(g.label) || "ok") + '"><div class="pcard-top"><span class="pcard-t">' + esc(g.name) + "</span>" + chip(g.label, kind(g.label)) + "</div>" +
        (g.reasons.length ? '<ul class="gate-reasons">' + g.reasons.map((r) => "<li>" + esc(capFirst(r)) + "</li>").join("") + "</ul>" : "<p>" + esc(g.label === "Acceptable" && g.id !== "title" ? "Nothing you entered raises a problem here." : empty[g.id]) + "</p>") +
        (g.notes.length ? '<p class="gate-note">' + esc(capFirst(g.notes.join("; "))) + ".</p>" : "") +
        '<details class="gate-rule"><summary>Rule</summary><p>' + esc(g.rule) + '</p></details><a class="pcard-more" href="#' + link[g.id] + '" data-scroll="' + link[g.id] + '">Go to ' + secTitle(ANCHOR_SECTION[link[g.id]]) + ' →</a></div>').join("") + "</div></section>";
  }

  function compareHTML(R) {
    const C = R.comparative;
    const rl = { strong: "Strong", adequate: "Adequate", weak: "Weak" }, il = { high: "Matters a lot", medium: "Matters", low: "Matters a little" };
    let s = '<section class="block" id="x-compare"><h3 class="block-h">' + secTitle("compare") + '</h3><p class="block-sub">How this home does on what matters to you, most important first. These are not added up, and they never make up for a problem in the fundamental checks.</p>';
    if (!C.assessed) s += '<p class="muted">Not rated yet: add your view under ' + refineLink("objective") + ".</p>";
    else s += '<div class="cmp-out">' + C.rows.map((r) => '<div class="cmp-out-row"><span class="cmp-imp">' + esc(il[r.importance] || "Importance not set") + "</span><b>" + esc(r.label) + "</b>" + (r.rating ? chip(rl[r.rating], r.rating === "weak" ? "concern" : "") : chip("Not rated", "none")) + (r.evidence ? "<small>" + esc(r.evidence) + "</small>" : "") + "</div>").join("") + "</div>";
    s += '<p class="detail-p"><b>Financial attractiveness</b>: derived from the economics, not rated: ' + esc(C.financial.text) + ".</p>";
    return s + "</section>";
  }

  function thesisHTML(R) {
    const m = R.m, T = R.thesis, $ = (v) => E.money(v, m.ccy);
    const hurdle = m.k.minReturn !== null && m.purpose !== "home";
    const ans = (v) => (v === "yes" ? "Yes, you said." : v === "no" ? "No, you said." : v === "unsure" ? "You're unsure." : 'Not answered: <a href="#/case/refine/scenarios">answer in Scenarios</a>.');
    let s = '<div class="card thesis-card" id="x-scenarios"><div class="chart-title">Three futures for the area over your ' + Math.round(m.H) + '-year hold: from today until you sell in year ' + Math.round(m.H) + '</div><div class="table-scroll"><table class="grid"><thead><tr><th>Scenario</th><th>Price growth</th><th>Value at sale (year ' + Math.round(m.H) + ')</th><th>Yours after repaying the loan</th><th>Your cash back v paid in</th><th>Return on your money</th>' + (hurdle ? "<th>Your " + m.k.minReturn + "% target</th>" : "") + "</tr></thead><tbody>" +
      T.rows.map((r) => "<tr><td><b>" + r.id + " · " + esc(r.name) + "</b><br><small class=\"muted\">" + esc(r.desc) + "</small></td><td>" + E.pct(r.appr) + "/yr</td><td>" + $(r.V) + "</td><td>" + $(r.eqSale) + (r.externalToExit ? '<br><small class="warn-text">needs ' + $(r.externalToExit) + " of your own money on top to sell</small>" : "") + "</td><td>" + $(r.net) + "</td><td>" + E.pct(r.eqIRR) + "</td>" + (hurdle ? "<td>" + (r.hurdleMet ? "Met" : "Missed") + "</td>" : "") + "</tr>").join("") +
      '</tbody></table></div><div class="thesis-q"><p><b>Would you still be happy owning it under Scenario B?</b> ' + ans(T.bHappy) + "</p><p><b>Could your finances and life plans cope with Scenario C?</b> " + ans(T.cSurvive) + "</p></div>" +
      '<p class="chart-hint">Values are your scenarios (B and C are example values until you edit them). "Cash back v paid in" adds up every rupee in and out, without adjusting for when it arrives. The question is not which scenario is likely; it is how much of the decision only works in A.</p></div>';
    return s;
  }

  function accessHTML(R) {
    const m = R.m, A = R.access, W = R.water, X = R.effective;
    let s = '<section class="block" id="x-access"><h3 class="block-h">' + secTitle("access") + '</h3><p class="block-sub">Owning a home and being able to use it are not the same. A property can be legally yours and still depend on roads, neighbours, infrastructure and services you don\'t control.</p>';
    s += '<h4 class="sub-h">Legal and physical access</h4>';
    if (!A.assessed) s += '<p class="muted">Not recorded: add it under ' + refineLink("access") + ".</p>";
    else s += '<div class="table-scroll"><table class="grid kv"><tbody>' +
      kv("Legal road / right-of-way access", esc((O.dilStatus.find((o) => o[0] === A.legal) || [, "Unknown"])[1])) +
      kv("Route", esc(capFirst(E.ACCESS_TYPES[A.type] || "not recorded"))) + kv("Last-mile road", esc(capFirst(A.lastMile || "not recorded"))) +
      kv("Year-round use", esc(({ yes: "Yes", seasonal: "Seasonal problems", no: "No", unknown: "Unknown" })[A.yearRound] || "Not recorded")) +
      kv("Depends on", A.deps.length ? esc(capFirst(A.deps.map((d) => E.ACCESS_DEPS[d]).join(", "))) : "Nothing recorded") +
      A.services.map((x) => kv(esc(x.label), esc(E.PROVIDERS[x.provider]))).join("") +
      (A.note ? kv("Notes", esc(A.note)) : "") + "</tbody></table></div>";
    s += '<h4 class="sub-h">Water security</h4><p class="detail-p">Source → reliability → quality → cost → fallback → dependency.</p>';
    if (!W.assessed) s += '<p class="muted">Not recorded, so water security is unknown, not assumed. Add it under ' + refineLink("water") + ".</p>";
    else s += '<div class="wchain">' + W.chain.map((x) => '<div class="wstep"><span class="wstep-k">' + esc(x.step) + "</span><b>" + esc(x.status) + "</b>" + (x.text ? "<small>" + esc(x.text) + "</small>" : "") + "</div>").join("") + "</div>" + (W.borewellNote ? '<p class="chart-hint">' + esc(W.borewellNote) + "</p>" : "");
    s += '<p class="chart-hint">Low water cost today does not prove long-term water security. The X-Ray does not infer groundwater security from borewell depth or anything else; it records what you know.</p>';
    s += '<h4 class="sub-h">Travel times</h4><p class="detail-p">Economic location is the property\'s actual relationship with the places your household needs to reach: time, reliability and alternatives, not kilometres.</p>';
    if (!X.assessed) s += '<p class="muted">No destinations entered: add them under ' + refineLink("getting-around") + ".</p>";
    else s += '<div class="table-scroll"><table class="grid"><thead><tr><th>Destination</th><th>Distance</th><th>Normal</th><th>Peak</th><th>Last mile</th><th>Other route</th><th>Watch</th></tr></thead><tbody>' +
      X.rows.map((r) => "<tr><td><b>" + esc(r.label) + '</b><br><small class="muted">' + esc(E.DEST_KINDS[r.kind] || "") + "</small></td><td>" + (r.km !== null ? r.km + " km" : "—") + "</td><td>" + (r.normal !== null ? r.normal + " min" : "—") + "</td><td>" + (r.peak !== null ? r.peak + " min" : "—") + "</td><td>" + esc(r.lastMile || "—") + "</td><td>" + esc(r.alt || "—") + "</td><td>" + esc(r.flags.join("; ") || "—") + "</td></tr>").join("") +
      "</tbody></table></div>";
    s += '<p class="chart-hint">' + esc(E.ACCESS_RULES.note) + "</p>";
    return s + "</section>";
  }

  let tuneOpen = false;
  function stressHTML(R, c) {
    const m = R.m;
    const stat = (r) => {
      if (r.status === "na") return chip("Not applicable", "none");
      if (r.status === "unset") return chip("No red line set", "none");
      if (r.status === "within-none") return chip("No red line affected");
      if (r.status === "within") return chip("Within your red lines");
      return chip("Breaks: " + uniq(r.breaches.map((t) => t.label)).join(", "), "warn");
    };
    let s = '<section class="block" id="x-stress"><h3 class="block-h">' + secTitle("stress") + '</h3><p class="block-sub">Not a prediction: what happens to your household if each of these goes wrong. Shocks marked "example" use example values you can change, not expectations.</p>';
    s += '<div class="stress">' + '<div class="stress-row stress-head"><span>What goes wrong</span><span>Each month</span><span>Your savings</span><span>Your share of the home</span><span>Your red lines</span></div>' +
      R.stress.map((r) => '<div class="stress-row' + (r.status === "breach" ? " is-breach" : "") + '"><span class="st-name"><b>' + esc(r.name) + "</b><small>" + esc(r.desc) + (r.illustrative ? " · example" : "") + '</small></span><span data-h="Each month">' + esc(r.cash) + '</span><span data-h="Your savings">' + esc(r.liquidity) + '</span><span data-h="Your share of the home">' + esc(r.equity) + '</span><span data-h="Red lines">' + stat(r) + (r.breaches.length ? '<small class="st-detail">' + esc(r.breaches.map((t) => t.detail).join("; ")) + "</small>" : "") + "</span></div>").join("") + "</div>";
    // compound builder + live scenario controls
    const avail = O.compound.filter((o) => R.stress.some((r) => r.id === o[0] || (o[0] === "delay" && r.id === "delay0") || (o[0] === "shock" && r.id === "shock")));
    const sel = c.scenarios.compound || [];
    s += '<details class="detail tune-wrap"' + (tuneOpen ? " open" : "") + '><summary>Change the scenarios and the combined stress</summary><div class="tune card"><div class="tune-head"><span class="muted">Changes re-run the X-Ray immediately and are saved to this case.</span></div>' +
      '<div class="controls">' + slider("base_appr", "Price growth: base case", -5, 15, 0.5, "%") + slider("upside_appr", "Price growth: upside", -5, 20, 0.5, "%") +
      (m.financed && m.floating ? slider("rate_rise_bps", "Interest rate rise", 0, 500, 25, " points", 100) : "") + slider("income_months", "Months without income", 0, 24, 1, " mo") +
      slider("price_fall_pct", "Price fall", 0, 50, 5, "%") + (m.letting ? slider("vacancy_months", "Months with no tenant", 0, 12, 1, " mo") : "") + (m.uc ? slider("delay_a", "Delay A", 0, 48, 3, " mo") + slider("delay_b", "Delay B", 0, 60, 3, " mo") : "") + "</div>" +
      '<div class="field wide"><span class="field-label">Combined stress: pick two or more</span><div class="chips">' + avail.map((o) => '<button type="button" class="chip' + (sel.indexOf(o[0]) >= 0 ? " is-on" : "") + '" data-multi="scenarios.compound" data-v="' + o[0] + '" data-live="1" aria-pressed="' + (sel.indexOf(o[0]) >= 0) + '">' + o[1] + "</button>").join("") + "</div></div></div>";
    s += "</details>";
    return s + "</section>";
  }
  const uniq = (a) => a.filter((x, i) => a.indexOf(x) === i);

  function slider(key, label, min, max, step, unit, div) {
    const c = cur();
    let v = c.scenarios[key];
    if (isBlank(v)) v = SCEN_DEFAULTS[key] !== undefined && SCEN_DEFAULTS[key] !== "" ? SCEN_DEFAULTS[key] : min;
    const illus = !(c.scenarios._touched || {})[key];
    return '<div class="ctrl"><label for="s-' + key + '">' + esc(label) + (illus ? ' <span class="tag-illus">Example</span>' : "") + ' <output id="o-' + key + '">' + (div ? v / div : v) + unit + '</output></label><input type="range" id="s-' + key + '" data-slider="' + key + '" data-unit="' + esc(unit) + '"' + (div ? ' data-div="' + div + '"' : "") + ' min="' + min + '" max="' + max + '" step="' + step + '" value="' + v + '" /></div>';
  }

  function economicsHTML(R, c) {
    const m = R.m, $ = (v) => E.money(v, m.ccy), L = R.ledger;
    let s = '<section class="block" id="x-economics"><h3 class="block-h">' + secTitle("economics") + '</h3>';
    if (L.incomplete) s += '<p class="partial-line">Incomplete: ' + [!m.acqKnown ? "purchase-related costs" : "", !m.ownerKnown ? "upkeep" : "", !m.exitKnown ? "selling costs" : ""].filter(Boolean).join(", ") + " not entered: figures below exclude them.</p>";
    // Return ledger
    s += '<details class="detail" open id="x-ledger"><summary>Returns: the property itself v your own money</summary><div class="table-scroll"><table class="grid kv"><tbody>' +
      kv("Price rise over the whole hold", E.pct(L.priceAppreciation, 0) + " (" + E.pct(m.base) + " a year, your base case)") +
      kv("Sale value / selling costs / net proceeds", $(L.saleValue) + " / " + $(L.exitCost) + " / " + $(L.netSale)) +
      kv("Return on the property itself, before the loan (a year)", E.pct(L.unlevIRR) + (L.unlevReal !== null ? " · " + E.pct(L.unlevReal) + " after inflation" : "")) +
      (L.unlevIRRImp !== null ? kv("…counting rent you no longer pay", E.pct(L.unlevIRRImp)) : "") +
      kv("Return on your own money, after the loan (a year)", E.pct(L.eqIRR) + (L.eqReal !== null ? " · " + E.pct(L.eqReal) + " after inflation" : "")) +
      (L.eqIRRImp !== null ? kv("…counting rent you no longer pay", E.pct(L.eqIRRImp)) : "") +
      (m.financed ? kv("Interest paid over the hold", $(L.interest)) + kv("Loan repaid (your money moved into the home: not profit, not a cost)", $(L.principal)) + kv("Loan outstanding at sale", $(L.balanceEnd)) : "") +
      kv("Buying and selling costs together", E.pct(R.roundTripFriction, 1) + " of the price" + (isFinite(R.frictionYears) ? " · price growth covers them in about " + E.years(R.frictionYears) : " · price growth never covers them at this rate")) +
      "</tbody></table></div></details>";
    // Rental P&L
    if (R.rental) {
      const r = R.rental;
      s += '<details class="detail" open id="x-rental"><summary>Rent in and out: year one</summary><div class="table-scroll"><table class="grid kv"><tbody>' +
        kv("Rent if it is never empty", $(r.sched)) + kv("Rent lost while it sits empty (the Vacancy Tax: " + E.pct(r.vacancyTax, 1) + " of the rent)", "−" + $(r.vac)) + kv("Rent actually collected", $(r.coll)) +
        kv("Upkeep", "−" + $(r.owner)) + (r.mgmt ? kv("Agent's fee", "−" + $(r.mgmt)) : "") + (r.letting ? kv("Finding new tenants (brokerage, ads, repairs between tenants)", "−" + $(r.letting)) : "") +
        kv("<b>Rent left after running costs</b>", "<b>" + $(r.noi) + "</b>", true) + kv("Rent as a share of the price: before / after costs", E.pct(r.grossYield, 2) + " / " + E.pct(r.netYield, 2)) +
        (m.financed ? kv("Loan payments (interest " + $(r.yr1Interest) + " + loan repaid " + $(r.yr1Principal) + ")", "−" + $(r.ds)) : "") +
        kv("<b>Left after loan payments</b>", "<b>" + $(r.afterDebt) + "</b>", true) + kv("That, as a share of the " + $(r.cashEq) + " of your own money put in", E.pct(r.cashOnCash, 1)) +
        "</tbody></table></div><p class=\"chart-hint\">Rent collected is not profit. The loan-repaid part of the payments stays yours as a bigger share of the home; it is shown here only so the monthly cash is complete.</p></details>";
    }
    // Housing cost
    if (R.housing) {
      const hc = R.housing;
      s += '<details class="detail" open id="x-housing"><summary>What owning really costs</summary><div class="table-scroll"><table class="grid kv"><tbody>' +
        kv("Interest (average a year)", $(hc.interestAnnual)) + kv("Upkeep (average a year)", $(hc.ownerAnnual)) + kv("Buying and selling costs, spread over the years you hold", $(hc.transactionAnnual)) +
        kv("<b>Cash cost of owning a year</b> (loan repayment excluded)", "<b>" + $(hc.annualCashCost) + "</b>", true) +
        (hc.oppAnnual !== null ? kv("What your " + $(hc.capitalCommitted) + " could earn elsewhere, at your " + E.pct(m.opp, 1), $(hc.oppAnnual) + " a year") : kv("What your money could earn elsewhere", "Not worked out: no rate entered")) +
        (hc.rentAnnual !== null ? kv("Rent for a similar home, year one", $(hc.rentAnnual)) : kv("Rent for a similar home", "Not entered, so no comparison")) +
        "</tbody></table></div><p class=\"chart-hint\">Don't compare rent with the whole EMI: the loan-repayment part of the EMI stays yours, as a bigger share of the home.</p></details>";
      if (R.rentVsOwn) {
        const rv = R.rentVsOwn, be = rv.breakEven;
        s += '<details class="detail" open><summary>Rent v own: every rupee over ' + E.years(m.H) + "</summary><p class=\"detail-p\">Owner: every payment above, ending with what is left after selling and repaying the loan. Renter: rents a similar home at " + $(rv.base.rent0) + "/mo (growing " + E.pct(m.rentGrowth, 1) + ") and invests the money the owner put in " + (rv.base.invests ? "and the monthly savings from renting" : "(but not the monthly savings from renting: you said they'd be spent)") + " at " + (m.opp !== null ? E.pct(m.opp, 1) : "0% (no rate entered)") + '.</p><div class="table-scroll"><table class="grid"><thead><tr><th>Price growth</th><th>Owner ends with</th><th>Renter ends with</th><th>Difference</th></tr></thead><tbody>' +
          [["Flat (0%)", rv.flat], ["Base (" + E.pct(m.base) + ")", rv.base], ["Upside (" + E.pct(m.upside) + ")", rv.upside]].map((x) => "<tr><td>" + x[0] + "</td><td>" + $(x[1].ownerWealth) + "</td><td>" + $(x[1].renterWealth) + "</td><td>" + $(x[1].ownerWealth - x[1].renterWealth) + "</td></tr>").join("") +
          "</tbody></table></div><p class=\"chart-hint\">" + (be ? (be.bound === null ? "Owning catches up with renting if prices rise about " + E.pct(be.value) + " a year." : be.bound === "below" ? "Owning ends ahead even with falling prices." : "Owning doesn't catch up within +40% a year.") : "") + " This measures money only: it says nothing about the other benefits of owning, which you weigh yourself.</p></details>";
      }
    }
    // Mortgage schedule
    if (m.financed) {
      s += '<details class="detail" open><summary>Mortgage schedule: all ' + Math.ceil(m.n / 12) + ' years' + (m.H <= Math.ceil(m.n / 12) ? ' (the highlighted row is year ' + Math.ceil(m.H) + ', when you plan to sell)' : '') + '</summary><div class="table-scroll"><table class="grid"><thead><tr><th>Year</th><th>Payments</th><th>Interest</th><th>Principal</th><th>Balance</th></tr></thead><tbody>' + scheduleRows(m) + "</tbody></table></div>" + (m.uc ? '<p class="chart-hint">Years count from possession; pre-EMI interest during construction is in the ledger above.</p>' : "") + "</details>";
    }
    // Under construction
    if (R.uc) {
      s += '<details class="detail" open id="x-uc"><summary>Under-construction economics</summary>';
      const d0 = R.uc.delays[0];
      if (d0.cmp) {
        s += '<p class="detail-p">Price gap to a similar ready home: <b>' + $(d0.cmp.sticker) + "</b> (" + E.pct(d0.cmp.stickerPct, 1) + "). After the costs of waiting until the promised date, you still save <b>" + $(d0.cmp.advantage) + "</b> by buying before it is built (the <b>Uncertainty Discount</b>); put the other way, buying ready costs that much more (the Certainty Tax). " +
          (R.uc.breakEven === 0 ? "Even on time, the costs of waiting are more than the price gap." : isFinite(R.uc.breakEven) ? "About <b>" + E.months(R.uc.breakEven) + "</b> of delay would use up the saving" + (m.k.maxDelay !== null ? " (the most delay you'd accept: " + m.k.maxDelay + " months)" : "") + "." : "No delay within ten years uses it up.") + "</p>";
        s += '<div class="chart-card card"><div class="chart-title">How much you still save by buying before it is built, as possession slips</div><div class="chart-wrap"><svg id="uc-chart" viewBox="0 0 720 260" role="img" aria-label="Saving left against months of delay"></svg></div></div>';
      } else s += '<p class="detail-p">Price of a similar ready home not entered, so the saving from buying before it is built can’t be measured. Delay costs are still shown.</p>';
      s += '<div class="table-scroll"><table class="grid"><thead><tr><th>Delay</th><th>Rent while you wait</th><th>Rent you don’t earn</th><th>Extra interest</th><th>Lost earnings on your money</th><th>Total delay cost</th>' + (d0.cmp ? "<th>Saving left</th>" : "") + "</tr></thead><tbody>" +
        R.uc.delays.map((d) => "<tr><td>" + (d.D ? "+" + d.D + " months" : "On time") + "</td><td>" + $(d.cost.overlap) + "</td><td>" + $(d.cost.lostRent) + "</td><td>" + $(d.cost.financing) + "</td><td>" + (d.cost.opportunity === null ? "—" : $(d.cost.opportunity)) + "</td><td><b>" + $(d.cost.total) + "</b></td>" + (d.cmp ? "<td>" + $(d.cmp.advantage) + "</td>" : "") + "</tr>").join("") +
        '</tbody></table></div><p class="chart-hint">' + (R.uc.scheduleEntered ? "" : "Payment schedule not entered: example plan of 20% at booking, the rest in equal stages until possession. ") + (R.uc.scheduleScaled ? "Your instalments didn't sum to 100% and were scaled. " : "") + "Upkeep is assumed to start at possession. Delay costs count everything paid or given up while you can't use the home. The on-time comparison assumes only interest is paid on the loan until possession, and values costs at the promised date" + (m.opp !== null ? " using your " + E.pct(m.opp, 1) + " for what money earns elsewhere" : ", without counting what your money could earn elsewhere (no rate entered)") + ".</p></details>";
    }
    return s + "</section>";
  }
  const kv = (k, v, strong) => '<tr' + (strong ? ' class="kv-strong"' : "") + "><td>" + k + "</td><td>" + v + "</td></tr>";

  function scheduleRows(m) {
    let B = m.L, out = "";
    const r = m.rate / 1200, yrs = Math.ceil(m.n / 12), show = yrs;
    for (let y = 1; y <= yrs; y++) {
      let pay = 0, int = 0, pr = 0;
      for (let k = 0; k < 12 && B > 1e-6; k++) { const i = B * r, p = Math.min(B, m.E - i); int += i; pr += p; pay += i + p; B -= p; }
      if (y <= show || y === yrs) out += "<tr" + (y === Math.ceil(m.H) ? ' class="hot-row"' : "") + "><td>" + y + "</td><td>" + E.money(pay, m.ccy) + "</td><td>" + E.money(int, m.ccy) + "</td><td>" + E.money(pr, m.ccy) + "</td><td>" + E.money(B, m.ccy) + "</td></tr>";
      else if (y === show + 1) out += '<tr><td colspan="5" class="muted">…</td></tr>';
    }
    return out;
  }

  function householdHTML(R) {
    const m = R.m, hh = R.hh, $ = (v) => E.money(v, m.ccy);
    let s = '<section class="block" id="x-household"><h3 class="block-h">' + secTitle("finances") + '</h3>';
    if (!hh.before) return s + '<p class="muted">Savings and investments not entered: add them on <a href="#/case/numbers">Your numbers</a> and under ' + refineLink("household") + ".</p></section>";
    s += '<div class="chart-card card"><div class="chart-title">Before and after purchase</div><div class="bs-legend"><span><i class="sw sw-liq"></i>Savings</span><span><i class="sw sw-fin"></i>Long-term investments</span><span><i class="sw sw-ret"></i>Retirement accounts</span><span><i class="sw sw-prop"></i>Your share of property</span></div><div id="bs-bars"></div></div>';
    s += '<div class="table-scroll"><table class="grid"><thead><tr><th></th><th>Before</th><th>After</th></tr></thead><tbody>' +
      [["Savings you can get at quickly", "liquid"], ["Long-term investments", "financial"], ["Retirement accounts (locked in)", "retirement"], ["Property (value)", "re"], ["Loans on property", "reDebt"], ["Net worth (everything you own minus what you owe)", "nw"]].map((x) => "<tr" + (x[1] === "nw" ? ' class="kv-strong"' : "") + "><td>" + x[0] + "</td><td>" + $(hh.before[x[1]]) + "</td><td>" + $(hh.after[x[1]]) + "</td></tr>").join("") +
      "<tr><td>Your share of property, as a share of net worth</td><td>" + E.pct(hh.before.equityShare || 0, 0) + "</td><td>" + E.pct(hh.after.equityShare || 0, 0) + "</td></tr>" +
      "<tr><td>Monthly debt payments, share of income</td><td>" + (m.income ? E.pct(m.existingDS / m.income, 0) : "—") + "</td><td>" + E.pct(hh.dsPct, 0) + "</td></tr>" +
      "</tbody></table></div><p class=\"chart-hint\">Net worth falls on day one by the purchase-related costs, loan fees and fit-out (" + $(m.acq + m.fees + m.work) + "). Your share of the home counts in your net worth, but you can't spend it without selling or borrowing against it.</p>";
    if (R.liqPath) s += '<div class="chart-card card"><div class="chart-title">Your savings year by year: base case' + (R.liqPath.savingsKnown ? "" : " (not counting what you save from income: living costs not entered)") + '</div><div class="chart-wrap"><svg id="liq-chart" viewBox="0 0 720 240" role="img" aria-label="Savings by year with your minimum"></svg></div><p class="chart-hint">Includes the known payments; assumes your savings earn nothing.</p></div>';
    if (R.fire.status !== "Not assessed") {
      const f = R.fire;
      s += '<details class="detail" open><summary>Wealth you could live off (financial independence)</summary><div class="table-scroll"><table class="grid"><thead><tr><th></th><th>Without this purchase</th><th>With it</th></tr></thead><tbody>' +
        "<tr><td>Wealth you could live off today</td><td>" + $(f.usable0) + "</td><td>" + $(f.usable1) + "</td></tr><tr><td>Invested each month</td><td>" + $(f.invest0) + "</td><td>" + $(f.invest1) + "</td></tr><tr><td>Target</td><td>" + $(f.target0) + "</td><td>" + $(f.target1) + "</td></tr><tr class=\"kv-strong\"><td>Years to target</td><td>" + E.years(f.y0) + "</td><td>" + E.years(f.y1) + "</td></tr></tbody></table></div><p class=\"chart-hint\">" + esc(f.reason) + "</p></details>";
    }
    return s + "</section>";
  }

  function alternativeHTML(R, c) {
    const m = R.m, $ = (v) => E.money(v, m.ccy);
    const label = (O.alt.find((x) => x[0] === m.alt) || [, "Not chosen"])[1];
    let s = '<section class="block" id="x-alt"><h3 class="block-h">' + secTitle("alternative") + ": " + esc(label.toLowerCase()) + "</h3>";
    const hh = R.hh;
    if (!m.alt) return s + '<p class="muted">No alternative chosen: the X-Ray compares against what you would actually do, so choose one under ' + refineLink("alternative") + '.</p></section>';
    if (m.alt === "rent") {
      if (R.rentVsOwn) { const b = R.rentVsOwn.base; s += '<p class="detail-p">At your base case for price growth, owning ends with <b>' + $(b.ownerWealth) + "</b>; renting a similar home ends with <b>" + $(b.renterWealth) + "</b>. Renting keeps " + $(hh.cashNeed) + " in your savings today and leaves you free to move; owning gives you control and a permanent home. Full comparison under " + secTitle("economics") + ".</p>"; }
      else s += '<p class="muted">Needs an equivalent rent and self-occupation to compare.</p>';
    } else if (m.alt === "cheaper") {
      if (!m.enoughPrice) s += '<p class="muted">Enter the price of the cheaper home to compare.</p>';
      else {
        const alt = altCase(c, (x) => { const r = m.enoughPrice / m.P; x.property.purchase_price = m.enoughPrice; ["stamp", "registration", "brokerage", "legal", "other"].forEach((k) => { if (!isBlank(x.property.acq[k])) x.property.acq[k] = x.property.acq[k] * r; }); ["maintenance", "property_tax", "insurance", "repairs"].forEach((k) => { if (!isBlank(x.property.owner[k])) x.property.owner[k] = x.property.owner[k] * r; }); if (x.financing.mode === "loan") x.financing.loan_amount = Math.max(0, m.enoughPrice - (m.P - m.L)); });
        s += compareTable(R, alt, "This home", "Cheaper home (" + $(m.enoughPrice) + ", same down payment)") + '<p class="chart-hint">Housing-Consumption Premium: <b>' + $(m.P - m.enoughPrice) + "</b> of extra capital" + (m.enoughRent && m.Req ? ", or " + $(m.Req - m.enoughRent) + "/mo in rent terms" : "") + ". It may buy location, space or permanence worth having; this shows what it is paid with.</p>";
      }
    } else if (m.alt === "larger_down") {
      if (!m.altExtraDown || !m.financed) s += '<p class="muted">Enter the extra down payment (needs a loan) to compare.</p>';
      else { const alt = altCase(c, (x) => { x.financing.loan_amount = Math.max(0, m.L - m.altExtraDown); }); s += compareTable(R, alt, "As planned", "With " + $(m.altExtraDown) + " more down"); }
    } else if (m.alt === "ready") {
      s += R.uc ? '<p class="detail-p">See <a href="#x-uc" data-scroll="x-uc">Under-construction costs</a>: the price gap to a similar ready home, how much of that saving is left after each delay, and the delay that uses it all up.</p>' : '<p class="muted">This property is already ready; choose another alternative.</p>';
    } else if (m.alt === "wait") {
      const W = m.altWait || 12, Pw = m.P * Math.pow(1 + m.base, W / 12);
      const rent = (m.curRent || m.Req || 0) * W, o = m.opp || 0, earn = m.altInvests ? hh.cashNeed * (Math.pow(1 + o, W / 12) - 1) : 0;
      s += '<div class="table-scroll"><table class="grid kv"><tbody>' + kv("Price after " + W + " months at your base case for price growth", $(Pw) + " (" + (Pw >= m.P ? "+" : "") + $(Pw - m.P) + ")") + kv("Rent paid while waiting", $(rent)) + kv("Return on " + $(hh.cashNeed) + " kept invested" + (m.opp === null ? " (no rate entered)" : ""), $(earn)) + kv("<b>Net cost of waiting</b>", "<b>" + $(Pw - m.P + (m.selfUse ? rent : 0) - earn - (m.letting && m.R ? 0 : 0)) + "</b>", true) + "</tbody></table></div><p class=\"chart-hint\">What waiting buys is not in the arithmetic: time to resolve " + (R.execution.open + R.execution.unk) + " open checks, better price evidence, and certainty about your own plans.</p>";
    } else if (m.alt === "invest") {
      const o = m.opp;
      if (o === null) s += '<p class="muted">Enter the return you would expect elsewhere (Objective step) to compare.</p>';
      else {
        const sim = R.sims.base; const mo = Math.pow(1 + o, 1 / 12) - 1; let pot = 0;
        for (let t = 0; t <= sim.months; t++) { if (t) pot *= 1 + mo; const f = sim.eq[t] - (t === sim.months ? sim.eqSale : 0); pot += -f; }
        s += '<div class="table-scroll"><table class="grid kv"><tbody>' + kv("Property: yours after selling and repaying the loan (base case)", $(sim.eqSale)) + kv("The same money invested at your " + E.pct(o, 1), $(pot)) + kv("Return on your money: property v your alternative", E.pct(R.ledger.eqIRR) + " v " + E.pct(o, 1)) + "</tbody></table></div><p class=\"chart-hint\">Every rupee you put into the property (down payment, costs, EMIs net of rent) is assumed invested instead, at your rate. A scenario, not a forecast; and only valid if you would genuinely invest it.</p>";
      }
    } else if (m.alt === "custom") {
      s += '<p class="detail-p">' + esc(c.life.alt_custom || "Described alternative not entered.") + '</p><p class="chart-hint">No calculation is run for a custom alternative; weigh it against the profile above.</p>';
    }
    return s + "</section>";
  }

  function altCase(c, mut) { const x = clone(c); mut(x); return E.run(x); }
  function compareTable(R, A, la, lb) {
    const $ = (v) => E.money(v, R.m.ccy);
    const row = (k, a, b) => "<tr><td>" + k + "</td><td>" + a + "</td><td>" + b + "</td></tr>";
    const rate = (X) => { const r = X.stress.find((x) => x.id === "rate"); return r && r.E2 ? $(r.E2) : "—"; };
    return '<div class="table-scroll"><table class="grid"><thead><tr><th></th><th>' + esc(la) + "</th><th>" + esc(lb) + "</th></tr></thead><tbody>" +
      row("Cash needed at purchase", $(R.hh.cashNeed), $(A.hh.cashNeed)) + row("Savings after buying", $(R.hh.L1), $(A.hh.L1)) +
      row("Spent on the property each month", $(R.hh.outflow), $(A.hh.outflow)) + (R.m.financed ? row("EMI after a rate rise", rate(R), rate(A)) + row("Interest over the hold", $(R.ledger.interest), $(A.ledger.interest)) : "") +
      row("Yours after selling and repaying the loan: base case", $(R.sims.base.eqSale), $(A.sims.base.eqSale)) + row("The same, if prices stay flat", $(R.sims.flat.eqSale), $(A.sims.flat.eqSale)) +
      row("Red-line breaches across stresses", R.stress.filter((x) => x.status === "breach").length, A.stress.filter((x) => x.status === "breach").length) + "</tbody></table></div>";
  }

  function marketHTML(R, c) {
    const m = R.m, cc = D.COUNTRIES[m.country];
    let s = '<section class="block" id="x-market"><h3 class="block-h">' + secTitle("market") + '</h3>';
    if (cc && cc.fingerprint) {
      const rel = D.relevantDims(c);
      s += '<p class="detail-p"><b>' + esc(cc.name) + ": " + esc(cc.fingerprint) + ".</b> " + esc(cc.meaning) + "</p>";
      s += '<p class="fp-guard">The Fingerprint describes the machine. It does not grade the machine. Farther left or right is not better: it is simply different.</p>';
      const fpBase = toolLink("fingerprint") || "../fingerprint/";
      if (toolOpen("fingerprint")) s += '<p><a class="read-article" href="' + esc(fpBase + "#/country/" + m.country) + '">See the full fingerprint for ' + esc(cc.name) + ' <span aria-hidden="true">&rarr;</span></a></p>';
      else if (opensOn("fingerprint")) s += '<p class="chart-hint opens-note">The Housing System Fingerprint opens on ' + esc(opensOn("fingerprint")) + ".</p>";
      s += '<details class="detail"><summary>The ' + rel.length + ' Fingerprint features that matter for this purchase</summary>';
      s += '<div class="fp" id="fp-list">' + D.DIMS.map((d) => fpRow(d, m.country, rel.indexOf(d.n) >= 0)).join("") + "</div>";
      s += '<button type="button" class="btn-ghost small" data-act="fp-all">Show all ' + D.DIMS.length + ' features</button></details>';
      s += '<p class="chart-hint">' + esc(D.FINGERPRINT_SOURCE.source_name) + " · " + esc(D.FINGERPRINT_SOURCE.as_of_date) + ". " + esc(D.FINGERPRINT_SOURCE.confidence_note) + " Only the features that bear on this case are shown first.</p>";
    } else s += '<p class="muted">No curated Housing System Fingerprint for this country. The Country layer is unavailable; the property and household analysis is unaffected.</p>';
    s += '<h4 class="sub-h">City</h4>';
    if (R.city.insufficient) s += '<p class="muted">Nothing entered about the city or area, so nothing is assumed. Add what you know under ' + refineLink("location") + ". A strong country does not mean every neighbourhood benefits.</p>";
    else {
      const sig = c.market.signals || {};
      s += '<div class="city-grid">' + E.CITY_SIGNALS.map((x) => { const v = (sig[x.id] || {}).status || "unknown"; return '<div class="city-sig city-' + v + '"><span>' + esc(x.label) + "</span><b>" + esc((O.signal.find((o) => o[0] === v) || [, ""])[1]) + "</b>" + ((sig[x.id] || {}).note ? "<small>" + esc(sig[x.id].note) + "</small>" : "") + "</div>"; }).join("") + "</div>";
    }
    s += '<h4 class="sub-h" id="x-price">Price evidence</h4>';
    const ev = R.evidence;
    if (!ev.comps.length) s += '<p class="muted">No recent sale prices entered, so the X-Ray says nothing about whether the price is fair. Add them under ' + refineLink("price") + ".</p>";
    else {
      s += '<p class="detail-p">' + chip(ev.label) + " " + esc(ev.reason) + (ev.indicative ? " Indicative range from " + (ev.basisIsTx ? "transactions" : "all observations") + ": <b>" + E.money(ev.indicative.lo, m.ccy) + " – " + E.money(ev.indicative.hi, m.ccy) + "</b>" + (ev.useUnit ? " (by price per area, applied to your area)" : "") + ". Not a fair value." : "") + "</p>";
      s += '<div class="table-scroll"><table class="grid"><thead><tr><th>Source type</th><th>Price</th><th>' + (ev.useUnit ? (c.property.area_unit === "sqm" ? "Per m²" : "Per sq ft") : "Area") + "</th><th>Month</th><th>Age</th><th>Similarity</th><th>Note</th></tr></thead><tbody>" +
        ev.comps.map((x) => "<tr><td>" + esc((O.compType.find((o) => o[0] === x.type) || [, x.type])[1]) + "</td><td>" + E.money(x.price, m.ccy) + "</td><td>" + (ev.useUnit ? E.money(x.unit, m.ccy, true) : esc(x.area || "—")) + "</td><td>" + esc(x.date || "—") + "</td><td>" + (x.age === null ? "—" : E.months(x.age)) + "</td><td>" + esc(x.similarity) + "</td><td>" + esc(x.note || "") + "</td></tr>").join("") +
        "<tr class=\"hot-row\"><td>This property</td><td>" + E.money(m.P, m.ccy) + "</td><td>" + (ev.useUnit ? E.money(ev.subject, m.ccy, true) : esc(m.area || "—")) + "</td><td colspan=\"4\"></td></tr></tbody></table></div><p class=\"chart-hint\">" + esc(E.EVIDENCE_RULES.note) + " Strong = ≥3 transactions within 12 months, ≥2 highly similar, spread ≤20%. Mixed = at least one transaction among two or more observations.</p>";
    }
    return s + "</section>";
  }

  function fpRow(d, country, relevant) {
    const p = d.pos[country];
    const flag = d.flag && d.flag[country];
    const note = d.note && d.note[country];
    return '<div class="fp-row' + (relevant ? "" : " fp-hidden") + '"><div class="fp-name"><span class="fp-n">' + d.n + "</span>" + esc(d.name) + '<small>' + esc(D.FAMILIES[d.fam]) + "</small></div>" +
      '<div class="fp-track-wrap"><span class="fp-end">' + esc(d.left) + '</span><div class="fp-track" role="img" aria-label="' + esc(d.name + ": " + D.BANDS[p]) + '">' + [0, 1, 2, 3, 4].map((i) => '<span class="fp-band' + (i === p ? " is-on" : "") + '"></span>').join("") + '</div><span class="fp-end fp-end-r">' + esc(d.right) + "</span></div>" +
      '<p class="fp-why">' + esc(D.BANDS[p]) + (flag ? " · confidence flag" : "") + ". " + esc(d.why) + (note ? " <b>" + esc(note) + "</b>" : "") + "</p></div>";
  }

  /* ---------- Charts (inline SVG) ---------------------------------- */

  const COL = { ink: "#eef0f4", soft: "#b7bcc8", mute: "#7f8696", line: "#2c313d", gold: "#e5b769", goldSoft: "#c9a24f", good: "#6fcf97", bad: "#e07a5f", cool: "#8fa9cc", blue: "#6aa8e8" };

  // Negative amounts and returns turn red. Bottom lines (bold rows, "Difference" columns,
  // the chart key's Your gain) turn green when positive. Ordinary amounts stay plain.
  function toneNumbers(root) {
    (root || app).querySelectorAll("table.grid:not(.wf-key)").forEach((tb) => {
      const heads = [...tb.querySelectorAll("thead th")].map((th) => th.textContent);
      tb.querySelectorAll("tbody tr").forEach((tr) => {
        const bottom = tr.classList.contains("kv-strong") || /Your gain|Asset gain/.test(tr.cells[0] ? tr.cells[0].textContent : "");
        [...tr.cells].forEach((td, i) => {
          if (i === 0 || td.querySelector("span.src, .lbl")) return;
          const t = td.textContent.trim();
          if (!/\d/.test(t)) return;
          const neg = /^[−-]/.test(t), diff = /Difference|v paid in/.test(heads[i] || "");
          if (neg) td.classList.add("num-neg");
          else if (bottom || diff) td.classList.add("num-pos");
        });
      });
    });
  }

  function afterReport(c) {
    if (!lastR || !lastR.ready) return;
    toneNumbers();
    drawDependency(lastR);
    drawWaterfall(lastR);
    drawBalance(lastR);
    drawLiquidity(lastR);
    drawUC(lastR);
  }

  function niceTicks(lo, hi, n) {
    const span = hi - lo || 1, rough = span / (n || 4), mag = Math.pow(10, Math.floor(Math.log10(rough))), f = rough / mag;
    const step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * mag;
    const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
    return out;
  }

  function lineChart(svg, cfg) {
    const W = cfg.W || 720, H = cfg.H || 300, padL = 64, padR = 18, padT = 20, padB = 40;
    const xs = cfg.xs, ys = cfg.series.flatMap((s) => s.pts.map((p) => p[1])).concat(cfg.hlines ? cfg.hlines.map((h) => h.y) : []).filter((v) => v !== null && isFinite(v));
    let yLo = Math.min.apply(null, ys), yHi = Math.max.apply(null, ys);
    if (cfg.zero) { yLo = Math.min(yLo, 0); yHi = Math.max(yHi, 0); }
    const pad = (yHi - yLo) * 0.08 || 1; yLo -= pad; yHi += pad;
    const X = (v) => padL + ((v - xs[0]) / (xs[1] - xs[0])) * (W - padL - padR);
    const Y = (v) => padT + (1 - (v - yLo) / (yHi - yLo)) * (H - padT - padB);
    let s = "";
    niceTicks(yLo, yHi, 4).forEach((t) => { s += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + Y(t) + '" y2="' + Y(t) + '" stroke="' + COL.line + '"/><text x="' + (padL - 8) + '" y="' + (Y(t) + 4) + '" fill="' + COL.mute + '" font-size="11" text-anchor="end">' + cfg.fy(t) + "</text>"; });
    niceTicks(xs[0], xs[1], 6).forEach((t) => { s += '<text x="' + X(t) + '" y="' + (H - padB + 18) + '" fill="' + COL.mute + '" font-size="11" text-anchor="middle">' + cfg.fx(t) + "</text>"; });
    if (cfg.xLabel) s += '<text x="' + (W - padR) + '" y="' + (H - 6) + '" fill="' + COL.mute + '" font-size="11" text-anchor="end">' + cfg.xLabel + "</text>";
    (cfg.hlines || []).forEach((h) => { s += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + Y(h.y) + '" y2="' + Y(h.y) + '" stroke="' + h.color + '" stroke-dasharray="5 4" stroke-width="1.5"/><text x="' + (padL + 6) + '" y="' + (Y(h.y) - 6) + '" fill="' + h.color + '" font-size="11" text-anchor="start">' + h.label + "</text>"; });
    (cfg.vlines || []).forEach((v, i) => { if (v.x < xs[0] || v.x > xs[1]) return; s += '<line x1="' + X(v.x) + '" x2="' + X(v.x) + '" y1="' + padT + '" y2="' + (H - padB) + '" stroke="' + v.color + '" stroke-width="1" opacity="0.7"' + (v.dash ? ' stroke-dasharray="3 3"' : "") + '/><text x="' + (X(v.x) + 4) + '" y="' + (H - padB - 8 - (i % 2) * 13) + '" fill="' + v.color + '" font-size="10.5">' + v.label + "</text>"; });
    cfg.series.forEach((sr) => {
      const d = sr.pts.filter((p) => p[1] !== null && isFinite(p[1])).map((p, i) => (i ? "L" : "M") + X(p[0]).toFixed(1) + " " + Y(p[1]).toFixed(1)).join(" ");
      s += '<path d="' + d + '" fill="none" stroke="' + sr.color + '" stroke-width="2.4" stroke-linejoin="round"' + (sr.step ? "" : "") + "/>";
    });
    (cfg.points || []).forEach((p) => { if (p.y === null || !isFinite(p.y)) return; s += '<circle cx="' + X(p.x) + '" cy="' + Y(p.y) + '" r="4.5" fill="' + p.color + '" stroke="#0e0f13" stroke-width="2"/>'; });
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.innerHTML = s;
  }

  function drawDependency(R) {
    const svg = document.getElementById("dep-chart"); if (!svg) return;
    const m = R.m, hint = document.getElementById("dep-hint");
    const fin = R.apprDep.financial && R.apprDep.financial.metric === "equity";
    const rvo = !fin && R.rentVsOwn;
    const lo = Math.min(-0.04, m.base - 0.04), hi = Math.max(0.12, m.upside + 0.03);
    const pts = [];
    for (let a = lo; a <= hi + 1e-9; a += (hi - lo) / 28) {
      if (fin || !rvo) { const s = E.simulate(m, { appr: a }); pts.push([a, s.eqIRR]); }
      else { const x = E.rentVsOwn(m, a); pts.push([a, x.ownerWealth - x.renterWealth]); }
    }
    const f = (a) => (fin || !rvo ? E.simulate(m, { appr: a }).eqIRR : (() => { const x = E.rentVsOwn(m, a); return x.ownerWealth - x.renterWealth; })());
    const target = fin ? R.apprDep.financial.target : 0;
    const vlines = [{ x: 0, label: "Flat", color: COL.mute }];
    if (m.infl !== null) vlines.push({ x: m.infl, label: "= inflation", color: COL.soft });
    vlines.push({ x: m.base, label: "Base", color: COL.gold }, { x: m.upside, label: "Upside", color: COL.goldSoft });
    const pointsList = [0, m.infl, m.base, m.upside].filter((x) => x !== null).map((x) => ({ x, y: f(x), color: x === m.base ? COL.gold : COL.soft }));
    const reqPt = fin ? R.apprDep.financial.required : rvo ? R.rentVsOwn.breakEven : null;
    if (reqPt && reqPt.bound === null && reqPt.value >= lo && reqPt.value <= hi) { vlines.push({ x: reqPt.value, label: "Needed ≈ " + E.pct(reqPt.value), color: COL.bad, dash: true }); pointsList.push({ x: reqPt.value, y: target, color: COL.bad }); }
    lineChart(svg, {
      xs: [lo, hi], series: [{ pts, color: COL.ink }], vlines, points: pointsList, zero: !fin,
      hlines: fin || !rvo ? [{ y: target, label: fin && R.apprDep.financial.hurdleGiven ? "Your target " + E.pct(target, 0) : "Money back", color: COL.bad }] : [{ y: 0, label: "Owning = renting", color: COL.bad }],
      fx: (v) => (v * 100).toFixed(0) + "%", fy: fin || !rvo ? (v) => (v * 100).toFixed(0) + "%" : (v) => E.money(v, m.ccy), xLabel: "price growth a year →",
    });
    const req = fin ? R.apprDep.financial.required : rvo ? R.rentVsOwn.breakEven : null;
    hint.textContent = (fin || !rvo ? "The return on your own money, after the loan, at each rate of price growth. " : "How much better off owning leaves you than renting a similar home (your stated alternative), at each rate of price growth. ") +
      (req && req.bound === null ? "The line crosses " + (fin && R.apprDep.financial.hurdleGiven ? "your target" : "the money-back line") + " at about " + E.pct(req.value) + " a year: the price growth this decision already counts on." : "");
  }

  function drawWaterfall(R) {
    const svg = document.getElementById("wf-chart"); if (!svg) return;
    const m = R.m, d = R.decomp;
    const steps = [];
    steps.push({ label: "Price change", v: d.capital, kind: d.capital >= 0 ? "in" : "neg" });
    if (m.letting) steps.push({ label: "Net rent", v: d.rentNet, kind: d.rentNet >= 0 ? "in" : "neg" });
    if (m.selfUse && d.imputed) steps.push({ label: "Housing received", v: d.imputed, kind: "imp" });
    steps.push({ label: "Upkeep", v: d.owner, kind: "neg" }, { label: "Buying and selling costs", v: d.friction, kind: "neg" });
    const assetTotal = steps.reduce((s, x) => s + x.v, 0);
    steps.push({ label: "Asset gain", v: assetTotal, kind: "total" });
    if (m.financed) { steps.push({ label: "Interest & fees", v: d.financing, kind: "neg" }); steps.push({ label: "Your gain", v: assetTotal + d.financing, kind: "total", final: true }); }
    else steps[steps.length - 1].final = true; // without a loan, the asset gain is your gain
    const W = 720, H = 300, padL = 64, padR = 12, padT = 18, padB = 46;
    let run = 0; const bars = steps.map((x) => { if (x.kind === "total") { const b = { ...x, a: 0, b: x.v }; run = x.v; return b; } const b = { ...x, a: run, b: run + x.v }; run += x.v; return b; });
    const vals = bars.flatMap((b) => [b.a, b.b]).concat([0]);
    let lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals); const p = (hi - lo) * 0.08; lo -= p; hi += p;
    const Y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
    const bw = (W - padL - padR) / bars.length;
    let s = "";
    niceTicks(lo, hi, 4).forEach((t) => { s += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + Y(t) + '" y2="' + Y(t) + '" stroke="' + COL.line + '"/><text x="' + (padL - 8) + '" y="' + (Y(t) + 4) + '" fill="' + COL.mute + '" font-size="11" text-anchor="end">' + E.money(t, m.ccy) + "</text>"; });
    s += '<defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="' + COL.cool + '" stroke-width="3"/></pattern></defs>';
    bars.forEach((b, i) => {
      const x = padL + i * bw + bw * 0.16, w = bw * 0.68, y1 = Y(Math.max(b.a, b.b)), y2 = Y(Math.min(b.a, b.b));
      const fill = b.final ? (b.v >= 0 ? COL.good : COL.bad) : b.kind === "in" ? COL.blue : b.kind === "neg" ? COL.bad : b.kind === "imp" ? "url(#hatch)" : COL.gold;
      s += '<rect x="' + x + '" y="' + y1 + '" width="' + w + '" height="' + Math.max(1.5, y2 - y1) + '" rx="3" fill="' + fill + '" opacity="' + (b.kind === "total" ? 1 : 0.85) + '"' + (b.kind === "imp" ? ' stroke="' + COL.cool + '"' : "") + "/>";
      s += '<text x="' + (x + w / 2) + '" y="' + (y1 - 6) + '" fill="' + COL.soft + '" font-size="10.5" text-anchor="middle">' + E.money(b.v, m.ccy) + "</text>";
      s += '<text x="' + (x + w / 2) + '" y="' + (H - padB + 16) + '" fill="' + COL.mute + '" font-size="10.5" text-anchor="middle">' + b.label + "</text>";
    });
    s += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + Y(0) + '" y2="' + Y(0) + '" stroke="' + COL.mute + '"/>';
    svg.innerHTML = s;
  }

  function drawBalance(R) {
    const el = document.getElementById("bs-bars"); if (!el) return;
    const hh = R.hh, m = R.m;
    const parts = (s) => [["liq", s.liquid], ["fin", s.financial], ["ret", s.retirement], ["prop", Math.max(0, s.reEq)]];
    const max = Math.max(hh.before.nw, hh.after.nw, 1);
    const bar = (lab, s) => '<div class="bs-row"><span class="bs-lab">' + lab + '<small>' + E.money(s.nw, m.ccy) + ' net worth</small></span><div class="bs-track">' + parts(s).map((p) => p[1] > 0 ? '<span class="bs-seg sw-' + p[0] + '" style="width:' + ((p[1] / max) * 100).toFixed(2) + '%" title="' + E.money(p[1], m.ccy) + '"></span>' : "").join("") + "</div></div>";
    el.innerHTML = bar("Before", hh.before) + bar("After", hh.after);
  }

  function drawLiquidity(R) {
    const svg = document.getElementById("liq-chart"); if (!svg || !R.liqPath) return;
    const m = R.m;
    const pts = R.liqPath.pts.map((p) => [p.y, p.L]);
    lineChart(svg, { W: 720, H: 240, xs: [0, Math.max(1, pts[pts.length - 1][0])], series: [{ pts, color: COL.ink }], zero: true,
      hlines: m.reserve !== null ? [{ y: m.reserve, label: "Your floor " + E.money(m.reserve, m.ccy), color: COL.bad }] : [],
      points: m.outlays.map((o) => { const p = R.liqPath.pts.find((q) => q.y === Math.round(o.year)); return p ? { x: p.y, y: p.L, color: COL.gold } : null; }).filter(Boolean),
      fx: (v) => "Y" + Math.round(v), fy: (v) => E.money(v, m.ccy), xLabel: "year →" });
  }

  function drawUC(R) {
    const svg = document.getElementById("uc-chart"); if (!svg || !R.uc) return;
    const m = R.m, maxD = Math.max(36, (isFinite(R.uc.breakEven) ? R.uc.breakEven : 0) + 12, m.k.maxDelay || 0);
    const pts = []; for (let d = 0; d <= maxD; d += Math.max(1, Math.round(maxD / 30))) pts.push([d, E.ucCompare(m, d).advantage]);
    const v = [];
    if (m.k.maxDelay !== null) v.push({ x: m.k.maxDelay, label: "Your tolerance", color: COL.gold });
    if (isFinite(R.uc.breakEven) && R.uc.breakEven > 0) v.push({ x: R.uc.breakEven, label: "Advantage gone", color: COL.bad });
    lineChart(svg, { W: 720, H: 260, xs: [0, maxD], series: [{ pts, color: COL.ink }], zero: true, hlines: [{ y: 0, label: "Ready = under construction", color: COL.mute }], vlines: v, fx: (x) => "+" + Math.round(x) + "m", fy: (y) => E.money(y, m.ccy), xLabel: "delay to possession →" });
  }

  /* ---------- How it works: one section at a time --------------------- */

  let methodSec = "questions";
  const METHOD = [
    { id: "questions", title: "The questions it asks", body: () =>
      "<p>The X-Ray reads a purchase in four layers, each answering one question:</p>" +
      '<ol class="layers"><li><b>Country</b><span>What housing system am I buying inside?</span></li><li><b>City</b><span>What local economy supports this location?</span></li><li><b>Property</b><span>What exactly is this asset, and what is today\'s price based on?</span></li><li><b>Person</b><span>What does owning it do to this household?</span></li></ol>' +
      '<h3>Seven things it keeps separate</h3><p>They are never added into one "return".</p><div class="seven">' +
      [["What the property earns", "Rent, costs and the change in price."], ["What the loan does", "To the return on your own money, and your room for error."], ["How much home you buy", "How much house you choose to live in."], ["What living there is worth to you", "Control, permanence, family, location."], ["Your savings", "How easily you can reach your money."], ["Eggs in one basket", "How much of your wealth is one building in one city."], ["Legal and project risk", "What has to go right before you own and can use it."]]
        .map((x, i) => '<div class="seven-item"><span class="seven-n">' + (i + 1) + "</span><strong>" + x[0] + "</strong><span>" + x[1] + "</span></div>").join("") + "</div>" },
    { id: "never", title: "What it never does", body: () =>
      "<ul><li>Give an overall score, rating or buy or don't-buy verdict.</li><li>Put a money value on family stability, permanence or the other benefits of living there.</li><li>Let expected price growth offset a title or project problem.</li><li>Apply a fixed limit on EMI, loan size, rent or how much of your wealth is in property. Only the red lines you set are tested.</li><li>Assume shares are your alternative. You state what your money would earn elsewhere.</li></ul>" },
    { id: "defaults", title: "Defaults", body: () =>
      "<p>The default path asks for 13 numbers. Everything else starts at a stated default, shown on Your numbers and on the answer, and editable under Refine:</p>" +
      "<ul><li>Purchase-related costs like registration and stamp duty: " + E.DEFAULT_COSTS.acqPct + "% of the price.</li><li>Upkeep (maintenance, property tax, insurance, repairs): " + E.DEFAULT_COSTS.ownerPct + "% of the price a year.</li><li>Selling costs: " + E.DEFAULT_COSTS.exitPct + "% of the sale price.</li>" +
      "<li>Scenarios: prices rising " + SCEN_DEFAULTS.base_appr + "% a year in the base case and " + SCEN_DEFAULTS.upside_appr + "% in the upside, inflation " + SCEN_DEFAULTS.inflation + "%, interest rates rising " + (SCEN_DEFAULTS.rate_rise_bps / 100) + " percentage points, " + SCEN_DEFAULTS.income_months + " months without income, a " + SCEN_DEFAULTS.price_fall_pct + "% price fall.</li>" +
      "<li>Under construction: possession in 36 months until you enter the date.</li></ul><p>A cost you enter, even zero, replaces its default. The Where each number comes from section of the full report lists which values are yours and which are defaults.</p>" },
    { id: "returns", title: "Two kinds of return", body: () =>
      "<p>The <b>return on the property itself</b> is the yearly return as if you paid cash: price, purchase costs, fit-out, upkeep, rent (after months it sits empty and the costs of renting it out) and the sale. The <b>return on your own money</b> is the yearly return on what you actually put in: down payment, costs, loan fees, every loan payment, upkeep, rent, and the sale after repaying the loan.</p>" +
      '<div class="formula">price growth a year = (sale price ÷ price)^(1/years) − 1\nafter inflation ≈ (1 + return) ÷ (1 + inflation) − 1\nEMI = L·r ÷ (1 − (1 + r)^−n)</div><p>The part of the EMI that repays the loan is your own money moving into the home. It is never counted as profit or as a cost of housing.</p>' },
    { id: "cost", title: "Cost of owning and rent v own", body: () =>
      "<p>The answer's monthly cost of owning, in the first year: loan interest + upkeep + purchase and selling costs spread over the years you hold + what your own money in the property would earn elsewhere. Loan repayment is excluded.</p>" +
      "<p>The full rent-v-own comparison follows every rupee: the owner's payments, ending with what is left after selling and repaying the loan, against a renter who invests the money the owner put in (and the monthly savings from renting, if you say you would) at your rate. The price growth at which the two end level is the growth the purchase relies on.</p>" },
    { id: "dependency", title: "Dependence on price growth", body: () =>
      "<p>For an investment, the X-Ray finds the price growth a year at which the return on your own money meets your target (or gets your money back, if you set none). <b>Low</b> = met with flat prices; <b>Moderate</b> = met within your base case; <b>High</b> = met only in your upside, or not at all.</p>" +
      "<p>For a home it uses your answer to 'would you want it if prices never rose?' and whether flat prices break your red lines. A home never has to hit an investment target.</p>" },
    { id: "stress", title: "Stress tests", body: () =>
      "<p>Each shock hits your position just after buying: savings left, what the property costs you each month, and what you have left over each month (income − living costs − other EMIs − property costs). Losing income uses up savings at your full monthly spending. A rate rise recalculates the EMI on the loan left after year one, and also shows how much longer the loan runs if the EMI stays the same. A price fall changes your share of the home, not your monthly cash; the bank is assumed not to ask for money back early.</p>" +
      "<p>Risk from the loan: <b>High</b> if the base case, a rate rise or lost income breaks a red line on savings or monthly spending; <b>Moderate</b> if only the combined stress does; <b>Low</b> otherwise.</p>" },
    { id: "construction", title: "Under construction", body: () =>
      "<p>Instalments follow your schedule: your own money first, then the loan pays the builder, and you pay only interest until possession. Delay cost = rent while waiting + rent you don't earn + extra interest + what your paid-in money would earn elsewhere, each shown.</p>" +
      "<p>The discount for buying unfinished compares the two routes to a usable home on the promised date, valued at possession. Each delay scenario reduces it by the delay cost. The report gives the delay at which the discount is gone.</p>" },
    { id: "gates", title: "Fundamental checks and the profile", body: () =>
      "<p>Some things can't be offset: excellent finishes or strong returns do not make up for a title problem, insecure access, unsafe finances or unreliable water. So there are two layers.</p>" +
      "<ul><li><b>Fundamental checks:</b> title and approvals, legal and physical access, water and basic infrastructure, financial survivability. Each reads Acceptable, Concern, Potential disqualifier or Not checked yet, on its own rule. They are never averaged.</li>" +
      "<li><b>How the home rates for you:</b> home quality, floor and view, mobility, healthcare, daily needs, social access, lifestyle, ranked by the importance you give each and never summed. The money side comes from the numbers, not a rating.</li></ul>" },
    { id: "access", title: "Access, water and getting around", body: () =>
      "<p><b>Access:</b> owning a property and being able to use it are different things. The X-Ray records legal road access, the type of road, last-mile quality, year-round use and any third parties you depend on. It records; it does not give legal advice.</p>" +
      "<p><b>Water:</b> source → reliability → quality → cost → fallback → who controls it. Tanker, treatment and pumping costs are added to upkeep. A low water bill today does not prove the supply is secure, and a deeper borewell is not proof of secure water. Groundwater is never guessed.</p>" +
      "<p><b>Travel times:</b> normal and rush-hour travel times, last mile and alternative routes to the places you choose. " + esc(E.ACCESS_RULES.note) + "</p>" +
      "<p><b>Location scenarios:</b> A uses your upside price growth; B (the area improves but new building holds prices back) and C (the growth story fails: prices fall, rents stop rising, selling costs more) use your own rates. No probabilities.</p>" },
    { id: "rules", title: "Rules of thumb it uses", body: () =>
      "<p>These are product rules, shown so you can judge them:</p><ul><li>Price evidence: Strong = 3 or more sales in 12 months, 2 or more very similar, prices within 20%. Mixed = at least one sale among two or more records. Weak = listings or estimates only, or one record.</li>" +
      "<li>Where the return comes from: price growth over 70% of the base-case gain = mostly from price growth; under 40% = mostly from rent.</li><li>Financial independence: a change of under " + E.FI_NEUTRAL_YEARS + " years to your target date is neutral.</li><li>Legal checks: all clear, partly cleared, not cleared or not checked, from your checklist. Never a risk score.</li></ul>" },
    { id: "limits", title: "What it does not model", body: () =>
      "<ul><li>Tax on rent or on the profit when you sell, unless you enter a tax on sale.</li><li>Paying the loan off early, switching loans, or a rate path beyond the tested rise.</li><li>Returns on cash you keep as savings.</li><li>Exchange rates: each case is in one currency.</li><li>Any price forecast. The scenarios are yours.</li></ul><p>Country context comes from the Housing System Fingerprint. City context is only what you enter.</p>" },
  ];

  function renderMethod() {
    const sec = METHOD.find((x) => x.id === methodSec) || METHOD[0];
    app.innerHTML = toolNav("method") + '<main class="wrap page"><div class="pg-head"><h2>How the X-Ray works</h2><p class="o-small">Every figure is plain arithmetic on your numbers and the scenarios you set.</p></div>' +
      '<div class="side-grid"><nav class="sec-nav" aria-label="How it works">' + METHOD.map((x) => '<button type="button" data-msec="' + x.id + '"' + (x === sec ? ' aria-current="page"' : "") + ">" + esc(x.title) + "</button>").join("") + "</nav>" +
      '<div class="side-main m-sec"><h2>' + esc(sec.title) + "</h2>" + sec.body() + "</div></div></main>";
  }
  app.addEventListener("click", (e) => { const b = e.target.closest("[data-msec]"); if (b) { methodSec = b.dataset.msec; renderMethod(); } });

  /* ---------- Events ----------------------------------------------- */

  function touch() { const c = cur(); if (c) { c.meta.updated = new Date().toISOString(); save(); } }
  // Redraw in place. The control that had focus gets it back, so a reader can
  // tab or type through a form while it updates around them.
  function focusKey(el) {
    if (!el || el === document.body || !app.contains(el)) return null;
    if (el.id) return "#" + CSS.escape(el.id);
    const attrs = Array.from(el.attributes).filter((a) => /^data-|^href$/.test(a.name));
    return attrs.length ? el.tagName.toLowerCase() + attrs.map((a) => "[" + a.name + "=" + JSON.stringify(a.value) + "]").join("") : null;
  }
  function rerender() {
    const y = window.scrollY, was = document.activeElement, key = focusKey(was);
    let sel = null;
    try { if (key && typeof was.selectionStart === "number") sel = [was.selectionStart, was.selectionEnd]; } catch (e) { /* not a text field */ }
    route(); window.scrollTo(0, y);
    const el = key && app.querySelector(key);
    if (!el) return;
    el.focus({ preventScroll: true });
    if (sel) { try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { /* not a text field */ } }
  }
  // Leaving a field fires "change" before focus moves and before a click lands.
  // Redrawing right then loses both, so wait until they have finished.
  let pointerDown = false, redrawDue = null;
  function redrawSoon(after) { redrawDue = after || redrawDue || (() => {}); if (!pointerDown) setTimeout(flushRedraw, 0); }
  function flushRedraw() { if (pointerDown || !redrawDue) return; const after = redrawDue; redrawDue = null; rerender(); after(); }
  document.addEventListener("pointerdown", () => { pointerDown = true; }, true);
  ["pointerup", "pointercancel"].forEach((n) => document.addEventListener(n, () => setTimeout(() => { pointerDown = false; flushRedraw(); }, 30), true));

  // Re-render the report after scenario edits without losing place.
  let liveT = null;
  function liveReport() { clearTimeout(liveT); liveT = setTimeout(redrawSoon, 120); }

  app.addEventListener("click", (e) => {
    const t = e.target.closest("button, a");
    if (!t) return;
    const c = cur();
    if (t.dataset.roTab && ro) { ro.tab = t.dataset.roTab; paintRO(); window.scrollTo(0, 0); return; }
    if (t.dataset.roSec && ro) { ro.tab = "report"; ro.section = t.dataset.roSec; paintRO(); window.scrollTo(0, 0); return; }
    if (t.dataset.act === "new") { openCase(blankCase()); location.hash = "#/case/numbers"; return; }
    if (t.dataset.act === "example") { const ex = clone(D.EXAMPLES[t.dataset.ex]); ex.meta.name = ex.meta.name + " (example)"; openCase(ex); track("example-" + t.dataset.ex.toLowerCase() + "-opened"); location.hash = "#/case/answer"; return; }
    if (t.dataset.open) { state.current = t.dataset.open; save(); return; }
    if (t.dataset.delcase) { if (confirm("Delete this case from this browser?")) { delete state.cases[t.dataset.delcase]; if (state.current === t.dataset.delcase) state.current = null; save(); renderHome(); } return; }
    if (t.dataset.act === "newhh" && c) {
      const n = blankCase();
      ["market", "property", "diligence", "scenarios"].forEach((k) => (n[k] = clone(c[k])));
      n.decision.status = c.decision.status;
      n.meta.name = (c.meta.name || "Case").replace(/ \(example\)$/, "").replace(/: .*$/, "") + ": another household";
      openCase(n); location.hash = "#/case/numbers"; return;
    }
    if (t.dataset.act === "share") { shareLink(); return; }
    if (t.dataset.act === "print") { printMemo(); return; }
    if (t.dataset.act === "fp-all") { const l = document.getElementById("fp-list"); if (l) { l.classList.toggle("show-all"); t.textContent = l.classList.contains("show-all") ? "Show only the features relevant to this case" : "Show all " + D.DIMS.length + " features"; } return; }
    if (t.dataset.scroll) { e.preventDefault(); goToAnchor(t.dataset.scroll); return; }
    if (!c) return;
    if (t.dataset.k && t.dataset.v !== undefined && t.classList.contains("choice")) {
      const k = t.dataset.k, v = t.dataset.v, f = findField(k);
      const now = f && f.get ? f.get(c) : get(c, k);
      const nv = now === v && !/purpose|status|occupancy|mode$|_use/.test(k) ? "" : v;
      if (f && f.set) f.set(c, nv); else set(c, k, nv);
      if (f && f.onChange) f.onChange(c);
      touch(); rerender(); return;
    }
    if (t.dataset.multi) {
      const k = t.dataset.multi, v = t.dataset.v; let arr = (get(c, k) || []).slice();
      arr = arr.indexOf(v) >= 0 ? arr.filter((x) => x !== v) : arr.concat(v);
      if (k === "property.return_engine" && v === "none") arr = arr.indexOf("none") >= 0 ? ["none"] : arr;
      else if (k === "property.return_engine") arr = arr.filter((x) => x !== "none");
      set(c, k, arr);
      if (k.indexOf("scenarios.") === 0) { c.scenarios._touched = c.scenarios._touched || {}; c.scenarios._touched[k.split(".")[1]] = true; }
      touch(); t.dataset.live ? liveReport() : rerender(); return;
    }
    if (t.dataset.signal) { set(c, "market.signals." + t.dataset.signal + ".status", t.dataset.v); touch(); rerender(); return; }
    if (t.dataset.addDest) { const arr = (c.property.destinations || []).slice(); arr.push({ kind: t.dataset.addDest }); c.property.destinations = arr; touch(); rerender(); return; }
    if (t.dataset.cmp) {
      c.life.compare = c.life.compare || {}; const d = (c.life.compare[t.dataset.cmp] = c.life.compare[t.dataset.cmp] || {});
      d[t.dataset.f] = d[t.dataset.f] === t.dataset.v ? "" : t.dataset.v; touch(); rerender(); return;
    }
    if (t.dataset.dil) { set(c, "diligence.items." + t.dataset.dil, t.dataset.v); touch(); rerender(); return; }
    if (t.dataset.add) { const arr = get(c, t.dataset.add) || []; arr.push(t.dataset.add === "property.comps" ? { type: "transaction", similarity: "medium" } : {}); set(c, t.dataset.add, arr); touch(); rerender(); return; }
    if (t.dataset.del) { const arr = get(c, t.dataset.del) || []; arr.splice(+t.dataset.i, 1); touch(); rerender(); return; }
  });

  function findField(k) {
    for (const f of NUM_FIELDS) if (f.k === k) return f;
    for (const s of STEPS) for (const g of s.groups || []) for (const f of g.fields.concat(g.more || [])) if (f.k === k) return f;
    return null;
  }

  app.addEventListener("input", (e) => {
    const t = e.target, c = cur();
    if (!c) return;
    if (t.dataset.slider) {
      const k = t.dataset.slider; c.scenarios[k] = +t.value; c.scenarios._touched = c.scenarios._touched || {}; c.scenarios._touched[k] = true;
      const o = document.getElementById("o-" + k); if (o) o.textContent = (t.dataset.div ? t.value / +t.dataset.div : t.value) + t.dataset.unit;
      touch(); liveReport(); return;
    }
    if (t.dataset.row) {
      const arr = get(c, t.dataset.row) || []; const row = arr[+t.dataset.i] || {};
      const f = t.dataset.f;
      row[f] = ["price", "amount"].indexOf(f) >= 0 ? (isNaN(parseMoney(t.value)) ? t.value : parseMoney(t.value)) : t.value;
      arr[+t.dataset.i] = row; set(c, t.dataset.row, arr); touch(); return;
    }
    if (t.dataset.toggle) { set(c, t.dataset.toggle, t.checked); touch(); rerender(); return; }
    if (!t.dataset.k) return;
    const k = t.dataset.k, type = t.dataset.type;
    let v = t.value;
    if (type === "money") { const p = parseMoney(v); v = isNaN(p) ? v : p; t.classList.toggle("bad-input", isNaN(p)); }
    else if (type === "num" || type === "pct") { const s = v.replace(/[%,\s]/g, ""); v = s === "" ? "" : isNaN(+s) ? v : +s; t.classList.toggle("bad-input", s !== "" && isNaN(+s)); }
    const fd = findField(k);
    if (fd && fd.set) fd.set(c, v); else set(c, k, v);
    if (k.indexOf("scenarios.") === 0) { c.scenarios._touched = c.scenarios._touched || {}; c.scenarios._touched[k.split(".")[1]] = true; }
    if (k === "meta.name") { touch(); return; }
    touch();
    // live echoes
    document.querySelectorAll("[data-echo]").forEach((el) => { const f = findField(el.dataset.echo); if (f) el.textContent = echoText(f, c); });
    if (t.dataset.sel) { const f = findField(k); if (f && f.onChange) f.onChange(c); redrawSoon(); }
  });

  app.addEventListener("change", (e) => {
    const t = e.target, c = cur();
    if (!c) return;
    if (t.dataset.row && t.tagName === "SELECT") { const arr = get(c, t.dataset.row) || []; arr[+t.dataset.i][t.dataset.f] = t.value; touch(); }
    if (t.dataset.k && t.dataset.type === "money" && !t.classList.contains("bad-input") && !isBlank(get(c, t.dataset.k))) t.value = Number(get(c, t.dataset.k)).toLocaleString((E.CCY[ccy()] || {}).locale);
    // fields that change which other fields are visible
    if (t.dataset.k && /mode|status|occupancy|purpose|_loan|_savings|_rent|purchase_price/.test(t.dataset.k)) {
      // Entering a loan reveals its rate: tabbing on from the loan goes there next.
      const hadRate = !!app.querySelector('[data-k="financing.rate"]');
      redrawSoon(t.dataset.k === "_loan" && !hadRate ? () => {
        const rate = app.querySelector('[data-k="financing.rate"]'), at = document.activeElement;
        if (rate && at && at.dataset && at.dataset.k === "household.income") rate.focus({ preventScroll: true });
      } : null);
    }
    if (t.dataset.k === "constraints.min_liquid" || t.dataset.k === "constraints.max_outflow") redrawSoon();
    // Your numbers: refresh the "still needed" and defaults lines once a field is left.
    else if (t.dataset.k && /^#\/case\/numbers/.test(location.hash)) redrawSoon();
  });

  /* ---------- Sibling tools (X-16) ---------------------------------- */

  function toolLink(tool) { const s = site(); return (s && s.links && s.links[tool]) || null; }
  // Without the site script (single-tool preview) every tool counts as open.
  function toolOpen(tool) { const s = site(); if (!s || typeof s.isOpen !== "function") return true; try { return !!s.isOpen(tool); } catch (e) { return true; } }
  function opensOn(tool) {
    const s = site();
    try { const d = s && typeof s.opensAt === "function" ? s.opensAt(tool) : null; return d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : null; } catch (e) { return null; }
  }
  /* ---------- Read-only share link (X-11) ---------------------------- */
  // The whole case is compressed into the URL fragment (#/shared/<payload>).
  // Nothing is stored on a server; the fragment is never sent to one, and
  // analytics records the route only as /x-ray/shared (DEPLOY X-12).

  const canShare = typeof CompressionStream === "function" && typeof DecompressionStream === "function";
  const SHARE_VERSION = 1;

  function b64url(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function fromB64url(str) {
    let b = String(str).replace(/-/g, "+").replace(/_/g, "/");
    while (b.length % 4) b += "=";
    const bin = atob(b), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  async function pipeBytes(bytes, stream) {
    const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
    return new Uint8Array(await res.arrayBuffer());
  }
  async function encodeCase(c) {
    const x = clone(c);
    x.meta = { name: (c.meta && c.meta.name) || "Shared X-Ray" }; // no ids or timestamps travel
    const json = JSON.stringify({ v: SHARE_VERSION, c: x });
    return b64url(await pipeBytes(new TextEncoder().encode(json), new CompressionStream("deflate-raw")));
  }
  async function decodeCase(payload) {
    const bytes = await pipeBytes(fromB64url(payload), new DecompressionStream("deflate-raw"));
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    if (!obj || obj.v !== SHARE_VERSION || !obj.c) throw new Error("Unsupported share link");
    return obj.c;
  }

  async function shareLink() {
    const c = cur();
    const box = document.getElementById("share-box");
    if (!c || !canShare || !box) return;
    let url;
    try { url = location.origin + location.pathname + "#/shared/" + (await encodeCase(c)); }
    catch (e) { box.hidden = false; box.innerHTML = "<p>This browser couldn't create a share link.</p>"; return; }
    let copied = false;
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(url); copied = true; } } catch (e) { /* show it instead */ }
    box.hidden = false;
    box.innerHTML = "<p><b>" + (copied ? "Link copied." : "Copy this link:") + "</b> Anyone who has it can see every number in this case, read-only. " +
      "The case travels inside the link itself: nothing is stored on a server, and the person opening it can't edit it or save it as their own.</p>" +
      '<input type="text" class="share-url" readonly aria-label="Share link" value="' + esc(url) + '" />';
    const inp = box.querySelector(".share-url"); if (inp && !copied) { inp.focus(); inp.select(); }
    track("share-link-created");
  }

  async function renderShared(payload) {
    app.innerHTML = '<div class="wrap workspace"><p class="muted">Opening the shared X-Ray…</p></div>';
    let c = null;
    if (canShare && payload) { try { c = normaliseCase(await decodeCase(payload)); } catch (e) { c = null; } }
    // The hash may have changed while decoding; only render if still on this link.
    if (location.hash.replace(/^#\/?/, "") !== "shared/" + payload) return;
    if (!c) {
      viewCase = null;
      app.innerHTML = '<div class="wrap workspace"><section class="card"><h3>This share link can\'t be opened</h3><p class="group-intro">' +
        (canShare ? "It may have been cut off when it was copied: ask for the full link again." : "This browser is too old to open shared X-Ray links.") +
        '</p><a class="btn" href="#/">Start your own X-Ray</a></section></div>';
      return;
    }
    ro = { c, tab: "answer", section: "summary", banner: '<span class="eyebrow-sm">Shared X-Ray · read-only</span>' +
      "<p>Someone else's case, exactly as they shared it. Nothing here is saved to your browser, and it can't be edited.</p>" +
      '<a class="btn small" href="#/">Start your own X-Ray</a>' };
    paintRO();
  }

  // Read-only view of a case that isn't the reader's own: The answer and the
  // Full report, switched in place (the URL stays the shared or explore link).
  let ro = null;
  function paintRO() {
    if (!ro) return;
    viewCase = ro.c;
    const R = E.run(ro.c);
    lastR = R;
    const tab = (id, label) => '<button type="button" data-ro-tab="' + id + '"' + (ro.tab === id ? ' aria-current="page"' : "") + ">" + label + "</button>";
    app.innerHTML = toolNav("") + '<main class="wrap page shared-view"><div class="shared-banner">' + ro.banner + "</div>" +
      '<div class="case-head"><h2 class="ro-name">' + esc(ro.c.meta.name || "Shared X-Ray") + '</h2><div class="ro-tabs">' + tab("answer", "The answer") + tab("report", "Full report") + "</div></div>" +
      (ro.tab === "answer" ? answerHTML(R, true) : reportShell(ro.c, ro.section, true)) + "</main>";
    // Links into the editing steps don't apply to a case the reader doesn't own.
    app.querySelectorAll('main a[href^="#/case"]').forEach((a) => { const sp = document.createElement("span"); sp.textContent = a.textContent; a.replaceWith(sp); });
    if (ro.tab === "report") afterReport(ro.c);
  }

  /* ---------- Article deep links (X-17) ------------------------------- */
  // #/explore/<topic> opens an illustrative example, read-only, at the report
  // section an earlier article discusses. Topic names are fixed in URL-REGISTRY.md.

  function renderExplore(topic) {
    const t = (D.EXPLORE || {})[topic];
    if (!t || !D.EXAMPLES[t.ex]) { viewCase = null; ro = null; return renderHome(); }
    const c = normaliseCase(clone(D.EXAMPLES[t.ex]));
    ro = { c, tab: "report", section: ANCHOR_SECTION[t.anchor] || "summary", banner: '<span class="eyebrow-sm">Example from Article 14 · read-only</span>' +
      "<p>An example household, opened at " + esc(t.label) + ". Open it as your own case to change it, or start from scratch.</p>" +
      '<button type="button" class="btn-ghost small" data-act="example" data-ex="' + esc(t.ex) + '">Open this example as a case</button>' +
      '<a class="btn small" href="#/">Start your own X-Ray</a>' };
    paintRO();
    // After the hashchange handler's scroll-to-top, jump to the module,
    // and again once web fonts have loaded and the layout has settled.
    const go = () => {
      if (location.hash.replace(/^#\/?/, "") !== "explore/" + topic || !ro || ro.tab !== "report") return;
      const el = document.getElementById(t.anchor);
      if (!el) return;
      if (el.tagName === "DETAILS") el.open = true;
      el.scrollIntoView({ block: "start", behavior: "instant" });
    };
    setTimeout(go, 80);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => setTimeout(go, 80));
  }

  // Print / save memo: the answer and every report section, then back.
  function printMemo() {
    const c = cur();
    if (!c || E.coreMissing(c).length) { window.print(); return; }
    track("pdf-exported");
    const restore = () => { window.removeEventListener("afterprint", restore); if (ro) paintRO(); else route(); };
    window.addEventListener("afterprint", restore);
    app.innerHTML = '<main class="wrap page">' + allSectionsHTML(c) + "</main>";
    app.querySelectorAll("details").forEach((d) => (d.open = true));
    afterReport(c);
    setTimeout(() => window.print(), 60);
  }

  app.addEventListener("toggle", (e) => { if (e.target.classList && e.target.classList.contains("tune-wrap")) tuneOpen = e.target.open; }, true);
  app.addEventListener("focusin", (e) => { if (e.target.classList && e.target.classList.contains("share-url")) e.target.select(); });

  route();
})();
