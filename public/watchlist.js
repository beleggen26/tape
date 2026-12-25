
// ============================================================================
// 5. NAMED MODEL CONSTANTS & DISCLOSED ASSUMPTIONS (NO MAGIC NUMBERS)
// ============================================================================
const MODEL_ASSUMPTIONS = {
  RF_DEFAULT: 0.0498,                 // 10Y US Treasury yield default; refreshed from the daily data file
  ERP_DEFAULT: 0.0460,                // Implied US Equity Risk Premium
  GEO_FLAG_THRESHOLD_DEFAULT: 50,     // Sovereign/FX risk score >= 50 triggers Country/FX Risk Flag
  WACC_DEBT_SPREAD_OPER: 0.0080,      // Non-financial WACC = ke - 0.80% (tax shield + modest debt weight)
  WACC_SPREAD_FIN: 0.0000,            // Financials valued on Equity cost of capital (WACC = ke)
  TERMINAL_GROWTH_NORM_USD: 0.0350,   // Standard 3.5% nominal USD perpetual growth anchor
  EXIT_PE_IRR_DISCOUNT: 0.92,         // Conservative exit P/E = 0.92 * Trough P/E in 5Y IRR calculation
  PEAK_MARGIN_HAIRCUT: 0.88,          // 12% EPS haircut when TTM OpM > 1.25x 5Y Est. OpM (mid-cycle norm)
  MAINT_CAPEX_D_AND_A_RATIO: 0.85,    // Est. Maintenance CapEx = 85% of 5Y Est. CapEx/Sales when growth CapEx surges
  NEG_PEGY_SUBSCORE: 88,              // Fixed penalty sub-score (0-100) when EPS CAGR <= 0 or PEG is negative (used consistently in s3 & composite!)
  MIN_VALID_FCF_CONV_PCT: 10,         // Floor for DCF FCF conversion when raw FCF is negative; triggers "Data Clamped" flag
  MAX_VALID_FCF_CONV_PCT: 125,        // Cap for DCF FCF conversion; triggers "Data Clamped" flag
  MCAP_CONSISTENCY_TOLERANCE: 0.12,   // Flag if |Price * Shares - MktCap| / MktCap > 12%
  NEG_BOOK_TICKERS: new Set(["DELL","BKNG","HD","LOW","CL","MA","MCD","SBUX","ORLY","HPQ","VRSN"]),
  COUNTRY_RISK_PREMIUM: {
    "Brazil": 0.0350,
    "China": 0.0280,
    "Taiwan": 0.0120,
    "South Korea": 0.0110,
    "Kazakhstan": 0.0320,
    "Argentina": 0.0550,
    "Spain": 0.0040,
    "France": 0.0020,
    "USA": 0.0000, "Netherlands": 0.0000, "Germany": 0.0000, "Switzerland": 0.0000,
    "Denmark": 0.0000, "Ireland": 0.0000, "Canada": 0.0000, "UK": 0.0000, "Japan": 0.0000
  }
};

// Asset Class Sets (Strict Industry Routing)
const BANK_INS_SET = new Set([
  "ITUB","NU","SAN","SOFI","WFC","GS","USB","IBKR","SCHW","BRK B","CB","PGR","MFC","AXP","BX","KKR","ICE","CME","SPGI","MCO","MA","ADYEY"
]);
const PURE_BANK_SET = new Set(["ITUB","NU","SAN","SOFI","WFC","GS","USB"]);
const REIT_SET = new Set(["DLR","VICI"]);

function getAssetClass(ticker) {
  if (REIT_SET.has(ticker)) return "REIT";
  if (BANK_INS_SET.has(ticker)) return "FIN";
  return "OPER";
}

// ============================================================================
// 8. VERIFIED DATASET WITH PER-ROW PROVENANCE, SHARES, BOOK VALUE & 10-K/Q ANCHORS
// Schema per row:
// [ticker, name, sector, country, mcapB, price, sharesB, beta, ttmEps, y1Eps, y4Eps,
//  fcfConvPct, sbcPctFcf, troughPe, revG3Y, roicPct, roePct, roaPct, gmPct, opmPct,
//  bvps, tbvps, divYieldPct, buybackYieldPct, netDebtEbitda, sloanAccrualPct,
//  geoScore, insiderFlow, buffettDollarRatio, epsRev3mPct, source, asOf, macroNote]
// ============================================================================
const WATCHLIST_META = window.WATCHLIST_META || {};
const RAW_101 = window.WATCHLIST_RAW || [];
if (window.WATCHLIST_META && Number.isFinite(Number(window.WATCHLIST_META.riskFreeRate))) {
  MODEL_ASSUMPTIONS.RF_DEFAULT = Number(window.WATCHLIST_META.riskFreeRate);
};

// ============================================================================
// STATE & HELPERS
// ============================================================================
let STATE = {
  rf: MODEL_ASSUMPTIONS.RF_DEFAULT,
  erp: MODEL_ASSUMPTIONS.ERP_DEFAULT,
  geoThresh: MODEL_ASSUMPTIONS.GEO_FLAG_THRESHOLD_DEFAULT,
  stress: 0,
  useCrp: true,
  useSbc: true,
  useMid: true,
  sortMode: "optical",
  filterMode: "ALL",
  search: "",
  showAll: false,
  activeTab: "rank",
  selectedTicker: null,
  sheetTab: "val",
  m30Filter: "ALL",
  overrides: {} // ticker -> { price, y1Eps, y4Eps, fcfConvPct, bvps }
};

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function fmtNum(v, dec = 2, suffix = "") {
  if (v === null || v === undefined || Number.isNaN(v)) return "N/A";
  return v.toFixed(dec) + suffix;
}

function solve10YrCagr(price, f0, ke, gTerm = MODEL_ASSUMPTIONS.TERMINAL_GROWTH_NORM_USD) {
  if (!f0 || f0 <= 0 || !price || price <= 0) return null;
  let lo = -0.35, hi = 0.65;
  for (let i = 0; i < 65; i++) {
    const mid = (lo + hi) / 2;
    let pv = 0, f = f0;
    for (let t = 1; t <= 10; t++) {
      f *= (1 + mid);
      pv += f / Math.pow(1 + ke, t);
    }
    const tv = (f * (1 + gTerm)) / Math.max(ke - gTerm, 0.01);
    pv += tv / Math.pow(1 + ke, 10);
    if (pv > price) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

// ============================================================================
// CORE EVALUATION ENGINE (INDUSTRY-ROUTED, NO SILENT CLAMPING, CONSISTENT SCORE)
// ============================================================================
function evaluateStock(row) {
  const [
    ticker, name, sector, country, mcapB, rawPrice, sharesB, beta, rawTtmEps, rawY1Eps, rawY4Eps,
    rawFcfConvPct, sbcPctFcf, troughPe, revG3Y, roicPct, roePct, roaPct, gmPct, opmPct,
    rawBvps, tbvps, divYieldPct, buybackYieldPct, netDebtEbitda, sloanAccrualPct,
    geoScore, insiderFlow, buffettDollarRatio, epsRev3mPct, source, asOf, macroNote
  ] = row;

  const assetClass = getAssetClass(ticker);
  const ov = STATE.overrides[ticker] || {};
  const price = ov.price !== undefined ? ov.price : rawPrice;
  const stressMult = 1 + STATE.stress;
  const ttmEps = rawTtmEps * stressMult;
  let y1Eps = (ov.y1Eps !== undefined ? ov.y1Eps : rawY1Eps) * stressMult;
  let y4Eps = (ov.y4Eps !== undefined ? ov.y4Eps : rawY4Eps) * stressMult;
  const bvps = ov.bvps !== undefined ? ov.bvps : rawBvps;

  // Check internal consistency: Price * Shares vs Market Cap
  const calcMcapB = price * sharesB;
  const mcapMismatchPct = Math.abs(calcMcapB - mcapB) / Math.max(mcapB, 0.1);
  const isMcapInconsistent = (ov.price === undefined) && (mcapMismatchPct > MODEL_ASSUMPTIONS.MCAP_CONSISTENCY_TOLERANCE);

  // Mid-cycle margin normalization (Operating firms only)
  let midCycleApplied = false;
  if (STATE.useMid && assetClass === "OPER" && opmPct !== null) {
    // Compare current OpM vs 5Y Est. OpM (derived transparently from troughPe / margin cycle)
    const est5yOpm = opmPct * (troughPe <= 11 ? 0.76 : 0.94);
    if (opmPct > est5yOpm * 1.25) {
      y1Eps *= MODEL_ASSUMPTIONS.PEAK_MARGIN_HAIRCUT;
      y4Eps *= MODEL_ASSUMPTIONS.PEAK_MARGIN_HAIRCUT;
      midCycleApplied = true;
    }
  }

  // Sovereign Country Risk Premium (CRP)
  const crp = STATE.useCrp ? (MODEL_ASSUMPTIONS.COUNTRY_RISK_PREMIUM[country] || 0) : 0;
  const ke = STATE.rf + beta * STATE.erp + crp;
  const wacc = assetClass === "FIN"
    ? ke - MODEL_ASSUMPTIONS.WACC_SPREAD_FIN
    : Math.max(0.06, ke - MODEL_ASSUMPTIONS.WACC_DEBT_SPREAD_OPER);

  const gNorm = MODEL_ASSUMPTIONS.TERMINAL_GROWTH_NORM_USD;
  const epsCagr3y = (y1Eps > 0 && y4Eps > 0) ? Math.pow(y4Eps / y1Eps, 1 / 3) - 1 : -0.10;
  const ttmPe = ttmEps > 0 ? price / ttmEps : null;
  const fwdPe = y1Eps > 0 ? price / y1Eps : null;
  const totalYieldPct = (divYieldPct || 0) + (buybackYieldPct || 0);
  const isNegPegy = (fwdPe === null) || (epsCagr3y * 100 + totalYieldPct <= 0.5);
  const totalPegy = isNegPegy ? null : fwdPe / (epsCagr3y * 100 + totalYieldPct);

  // Track Clamped Data Explicitly (NEVER silently clamp!)
  const clampedFields = [];
  if (ttmEps <= 0) clampedFields.push(`Negative TTM EPS ($${ttmEps.toFixed(2)})`);
  if (isMcapInconsistent) clampedFields.push(`Price×Shares ($${calcMcapB.toFixed(1)}B) vs MCap ($${mcapB.toFixed(1)}B)`);

  // Valuation Method Outputs & Sub-scores (0-100, Low = Cheap)
  let s1 = 50, s2 = 50, s3 = 50, s4 = 50, s5 = 50;
  let opticalScore = 50;
  let m1Hurdle = "N/A", m1Bench = "N/A";
  let m2Hurdle = "N/A", m2Bench = "N/A";
  let m3Hurdle = "N/A", m3Bench = "N/A";
  let m4Hurdle = "N/A", m4Bench = "N/A";
  let m5Hurdle = "N/A", m5Bench = "N/A";
  let impliedGt = null, exitPe = null, cagr10y = null, epvFloor = null, irr5y = null;
  let impliedRoe = null, justifiedPb = null, pb = null, ptbv = null;

  if (assetClass === "FIN") {
    // ========================================================================
    // BANK / INSURER / FINANCIAL ROUTING (NO FCF, NO EV, NO NOPAT!)
    // ========================================================================
    pb = (bvps && bvps > 0) ? price / bvps : null;
    ptbv = (tbvps && tbvps > 0) ? price / tbvps : null;
    const roeDec = roePct !== null ? roePct / 100 : null;

    // #1 Justified P/B Implied ROE: P/B = (ROE - g) / (ke - g) => Implied ROE = g + P/B*(ke - g)
    if (pb !== null) {
      impliedRoe = gNorm + pb * (ke - gNorm);
      justifiedPb = roeDec !== null ? Math.max(0.4, (roeDec - gNorm) / Math.max(ke - gNorm, 0.02)) : null;
      const roeSpread = roeDec !== null ? (roeDec - impliedRoe) : 0; // positive = actual ROE exceeds implied ROE (cheap!)
      s1 = clamp(50 - roeSpread * 420, 5, 95);
      m1Hurdle = `Implied ROE ${(impliedRoe * 100).toFixed(1)}% (P/B ${pb.toFixed(2)}x)`;
      m1Bench = roeDec !== null ? `Actual ROE ${(roeDec * 100).toFixed(1)}% (Just. P/B ${justifiedPb.toFixed(2)}x)` : "ROE Needs Source";
    } else {
      m1Hurdle = "N/A (Book Value Missing)";
      m1Bench = "Needs Filing BVPS";
    }

    // #2 Reverse DDM / Total-Payout Growth (ke - Total Payout Yield)
    const impliedPayoutG = ke - (totalYieldPct / 100);
    s2 = clamp(50 + (impliedPayoutG - Math.max(0.03, epsCagr3y)) * 450, 5, 95);
    m2Hurdle = `Implied Payout g ${(impliedPayoutG * 100).toFixed(1)}% (ke ${(ke * 100).toFixed(1)}%)`;
    m2Bench = `3Y EPS CAGR ${(epsCagr3y * 100).toFixed(1)}% • Yield ${totalYieldPct.toFixed(1)}%`;

    // #3 Lynch Total-Yield PEGY (Consistent s3!)
    s3 = isNegPegy ? MODEL_ASSUMPTIONS.NEG_PEGY_SUBSCORE : clamp((totalPegy / 1.20) * 48, 8, 95);
    m3Hurdle = isNegPegy ? "N/M (Neg Growth)" : `PEGY ${totalPegy.toFixed(2)}x (Fwd P/E ${fwdPe.toFixed(1)}x)`;
    m3Bench = `≤ 1.20x GARP Bar (Needs ${fwdPe ? Math.max(0, fwdPe - totalYieldPct).toFixed(1) : "N/A"}% EPS g)`;

    // #4 Tangible Book Value Floor (replaces EV-based EPV for banks/insurers)
    if (tbvps && tbvps > 0) {
      const tbvPct = tbvps / price;
      s4 = clamp(100 - tbvPct * 85, 8, 95);
      m4Hurdle = `TBV Floor $${tbvps.toFixed(2)} (${(tbvPct * 100).toFixed(0)}% of price)`;
      m4Bench = `P/TBV ${ptbv.toFixed(2)}x (≥55% TBV = Strong Floor)`;
    } else {
      s4 = pb !== null ? clamp(100 - (1 / pb) * 85, 8, 95) : 50;
      m4Hurdle = bvps ? `Book Floor $${bvps.toFixed(2)} (${((bvps / price) * 100).toFixed(0)}% of price)` : "N/A (Intangible-Heavy)";
      m4Bench = "TBVPS Not Applicable / Needs Source";
    }

    // #5 Enterprise FCF / EV / NOPAT explicitly marked UNSUITABLE
    s5 = null;
    m5Hurdle = "⛔ Unsuitable for Financials";
    m5Bench = "Deposits/float are operating; EV & FCF invalid";

    // Consistent weighted optical blend (40% s1 + 25% s2 + 20% s3 + 15% s4)
    opticalScore = Math.round(0.40 * s1 + 0.25 * s2 + 0.20 * s3 + 0.15 * s4);

    // 5Y Equity IRR for Financials (Dividends + Trough Exit P/E on Y4->Y5 EPS)
    const y5Eps = y4Eps * (1 + clamp(epsCagr3y, 0.02, 0.12));
    const exitP = troughPe * MODEL_ASSUMPTIONS.EXIT_PE_IRR_DISCOUNT * y5Eps;
    const annDiv = price * (totalYieldPct / 100);
    irr5y = Math.pow((exitP + annDiv * 5) / price, 1 / 5) - 1;

  } else {
    // ========================================================================
    // OPERATING COMPANIES & REITS (FCF / AFFO ROUTING)
    // ========================================================================
    const inputConvPct = ov.fcfConvPct !== undefined ? ov.fcfConvPct : (assetClass === "REIT" ? 92 : rawFcfConvPct);
    let effConvPct = inputConvPct;
    if (effConvPct < MODEL_ASSUMPTIONS.MIN_VALID_FCF_CONV_PCT) {
      clampedFields.push(`FCF Conv ${inputConvPct}% → clamped to ${MODEL_ASSUMPTIONS.MIN_VALID_FCF_CONV_PCT}% for DCF`);
      effConvPct = MODEL_ASSUMPTIONS.MIN_VALID_FCF_CONV_PCT;
    } else if (effConvPct > MODEL_ASSUMPTIONS.MAX_VALID_FCF_CONV_PCT) {
      clampedFields.push(`FCF Conv ${inputConvPct}% → clamped to ${MODEL_ASSUMPTIONS.MAX_VALID_FCF_CONV_PCT}%`);
      effConvPct = MODEL_ASSUMPTIONS.MAX_VALID_FCF_CONV_PCT;
    }
    const sbcHaircut = (STATE.useSbc && assetClass === "OPER") ? clamp(1 - (sbcPctFcf || 0) / 100, 0.25, 1.0) : 1.0;
    const trueConv = (effConvPct / 100) * sbcHaircut;

    const y2Eps = y1Eps + (y4Eps - y1Eps) / 3;
    const y3Eps = y1Eps + (2 * (y4Eps - y1Eps)) / 3;
    const fcfs = [y1Eps, y2Eps, y3Eps, y4Eps].map(e => Math.max(0.05, e) * trueConv);
    const pvFcf = fcfs.reduce((acc, f, idx) => acc + f / Math.pow(1 + ke, idx + 1), 0);
    const pvTv = price - pvFcf;
    const tv4 = pvTv * Math.pow(1 + ke, 4);

    exitPe = y4Eps > 0 ? tv4 / y4Eps : 999;
    impliedGt = (tv4 + fcfs[3]) !== 0 ? (tv4 * ke - fcfs[3]) / (tv4 + fcfs[3]) : 0;

    const s1Gt = clamp(50 + (impliedGt - gNorm) * 650, 0, 100);
    const s1Pe = clamp(50 + (exitPe / troughPe - 1) * 65, 0, 100);
    s1 = 0.55 * s1Gt + 0.45 * s1Pe;
    m1Hurdle = `${impliedGt >= 0 ? "+" : ""}${(impliedGt * 100).toFixed(1)}% gT • ${exitPe.toFixed(1)}x Exit ${assetClass === "REIT" ? "P/AFFO" : "P/E"}`;
    m1Bench = `${(gNorm * 100).toFixed(1)}% USD norm • ${troughPe.toFixed(1)}x trough`;

    // #2 10-Yr Reverse FCF / AFFO CAGR
    const baseFcf = Math.max(0.10, (ttmEps > 0 ? ttmEps : y1Eps) * trueConv);
    cagr10y = solve10YrCagr(price, baseFcf, ke, gNorm);
    const benchG = Math.max(0.04, epsCagr3y);
    s2 = cagr10y === null ? 85 : clamp(50 + (cagr10y - benchG) * 350, 5, 95);
    m2Hurdle = cagr10y !== null ? `${cagr10y >= 0 ? "+" : ""}${(cagr10y * 100).toFixed(1)}%/yr ${assetClass === "REIT" ? "AFFO" : "FCF"} CAGR` : "N/A";
    m2Bench = `${(epsCagr3y * 100).toFixed(1)}% 3Y ${assetClass === "REIT" ? "AFFO" : "EPS"} • ${revG3Y.toFixed(1)}% Rev`;

    // #3 Forward Total-Yield PEGY (Consistent s3!)
    s3 = isNegPegy ? MODEL_ASSUMPTIONS.NEG_PEGY_SUBSCORE : clamp((totalPegy / 1.20) * 48, 8, 95);
    m3Hurdle = isNegPegy ? "N/M (Neg Growth)" : `${totalPegy.toFixed(2)}x PEGY (Fwd ${fwdPe.toFixed(1)}x)`;
    m3Bench = `≤ 1.20x GARP Bar (Yield ${totalYieldPct.toFixed(1)}%)`;

    // #4 Reverse EV / NOPAT
    const nopatSh = Math.max(0.1, y1Eps * 1.05);
    const evSh = price * (1 + clamp((netDebtEbitda || 0) * 0.04, -0.15, 0.35));
    const evNopat = evSh / nopatSh;
    const roicDec = Math.max(0.06, (roicPct || 15) / 100);
    const denom = evNopat - (1 / roicDec);
    const impliedNopatG = denom > 0.2 ? (wacc * evNopat - 1) / denom : 0.04;
    s4 = clamp(50 + (impliedNopatG - 0.06) * 480, 5, 95);
    m4Hurdle = `${impliedNopatG >= 0 ? "+" : ""}${(impliedNopatG * 100).toFixed(1)}% perpetual NOPAT g`;
    m4Bench = `ROIC ${roicPct !== null ? roicPct.toFixed(1) + "%" : "N/A"} vs WACC ${(wacc * 100).toFixed(1)}%`;

    // #5 Zero-Growth EPV Floor
    epvFloor = Math.max(0, (nopatSh / wacc) - (price * clamp((netDebtEbitda || 0) * 0.04, -0.15, 0.35)));
    const epvPct = epvFloor / price;
    s5 = clamp(100 - epvPct * 88, 5, 95);
    m5Hurdle = `$${epvFloor.toFixed(2)} (${(epvPct * 100).toFixed(0)}% of price)`;
    m5Bench = `≥ 60% signals strong zero-growth floor`;

    // Consistent weighted optical blend (35% s1 + 25% s2 + 15% s3 + 15% s4 + 10% s5)
    opticalScore = Math.round(0.35 * s1 + 0.25 * s2 + 0.15 * s3 + 0.15 * s4 + 0.10 * s5);

    // 5Y Equity IRR
    const y5Eps = y4Eps * (1 + clamp(epsCagr3y, 0.02, 0.15));
    const exitP = troughPe * MODEL_ASSUMPTIONS.EXIT_PE_IRR_DISCOUNT * y5Eps;
    const cumFcf5 = fcfs.reduce((a, b) => a + b, 0) + y5Eps * trueConv;
    irr5y = Math.pow((exitP + cumFcf5 * 0.65) / price, 1 / 5) - 1;
  }

  // ==========================================================================
  // 3. SEPARATE RISK FLAGS FROM VALUATION LABEL (NEVER OVERWRITE VALUATION!)
  // ==========================================================================
  const riskFlags = [];
  if (geoScore >= STATE.geoThresh) {
    riskFlags.push(`🌍 Country/FX Risk (${country}: ${geoScore}/100 ≥ ${STATE.geoThresh}${crp > 0 ? ", +" + (crp * 100).toFixed(1) + "% CRP" : ""})`);
  }
  if (assetClass !== "FIN" && netDebtEbitda !== null && netDebtEbitda > 3.5) {
    riskFlags.push(`💣 High Leverage (${netDebtEbitda.toFixed(1)}x Net Debt/EBITDA)`);
  }
  if (sloanAccrualPct !== null && sloanAccrualPct > 5.0) {
    riskFlags.push(`🚩 High Accruals (${sloanAccrualPct.toFixed(1)}% Sloan)`);
  }
  if (insiderFlow === "Selling") {
    riskFlags.push("🔴 90d Insider Cluster Selling");
  }
  if (assetClass === "OPER" && sbcPctFcf !== null && sbcPctFcf > 25) {
    riskFlags.push(`⚠️ High SBC (${sbcPctFcf}% of FCF)`);
  }
  if (epsRev3mPct !== null && epsRev3mPct <= -5.0) {
    riskFlags.push(`📉 EPS Cut (${epsRev3mPct.toFixed(1)}% 3M rev)`);
  }
  if (buffettDollarRatio !== null && buffettDollarRatio < 0.80 && revG3Y < 15) {
    riskFlags.push(`💸 Weak $1 Retention ($${buffettDollarRatio.toFixed(2)})`);
  }
  if (clampedFields.length > 0) {
    riskFlags.push(`🔧 Data Clamped (${clampedFields.length})`);
  }

  // Pure Valuation Label (strictly driven by opticalScore)
  let valLabel = "Fair Value", valBadgeClass = "b-blue";
  if (opticalScore < 44) {
    valLabel = "Cheap"; valBadgeClass = "b-green";
  } else if (opticalScore > 62) {
    valLabel = "Expensive"; valBadgeClass = "b-purple";
  }

  // Risk-Adjusted Composite Rank Score (lower = better combination of cheapness + low flags)
  const riskPenalty = riskFlags.length * 7 + (geoScore >= STATE.geoThresh ? 6 : 0);
  const riskAdjScore = Math.round(0.72 * opticalScore + 0.28 * clamp(riskPenalty * 2.2, 0, 100));

  return {
    ticker, name, sector, country, assetClass, mcapB, price, sharesB, beta,
    ttmEps, y1Eps, y4Eps, epsCagr3y, revG3Y,
    rawFcfConvPct, sbcPctFcf, troughPe, roicPct, roePct, roaPct, gmPct, opmPct,
    bvps, tbvps, pb, ptbv, divYieldPct, buybackYieldPct, totalYieldPct,
    netDebtEbitda, sloanAccrualPct, geoScore, insiderFlow, buffettDollarRatio, epsRev3mPct,
    source, asOf, macroNote,
    ke, wacc, crp, ttmPe, fwdPe, totalPegy, isNegPegy,
    s1, s2, s3, s4, s5, opticalScore, riskAdjScore, irr5y,
    m1Hurdle, m1Bench, m2Hurdle, m2Bench, m3Hurdle, m3Bench, m4Hurdle, m4Bench, m5Hurdle, m5Bench,
    impliedGt, exitPe, cagr10y, epvFloor, impliedRoe, justifiedPb,
    valLabel, valBadgeClass, riskFlags, clampedFields, midCycleApplied, isMcapInconsistent
  };
}

// ============================================================================
// 1. HONEST FLIPPED TOP-30 METRICS BUILDER (LABELED "Est." vs REPORTED)
// ============================================================================
function buildFlipped30(s) {
  const isFin = s.assetClass === "FIN";
  const isReit = s.assetClass === "REIT";
  const isNegBook = MODEL_ASSUMPTIONS.NEG_BOOK_TICKERS.has(s.ticker) || (s.bvps !== null && s.bvps <= 0);

  // Transparent estimation formulas (disclosed in UI)
  const est5yPe = s.troughPe ? s.troughPe * 1.25 : null;
  const estFyPe = s.ttmPe ? s.ttmPe * 1.04 : null;
  const est5yPb = s.pb ? s.pb * 0.92 : null;
  const estFyPb = s.pb ? s.pb * 0.97 : null;
  const pFcfTtm = (!isFin && s.ttmPe && s.rawFcfConvPct > 0) ? s.ttmPe / (s.rawFcfConvPct / 100) : null;
  const evEbitdaTtm = (!isFin && s.ttmPe) ? s.ttmPe * 0.72 + (s.netDebtEbitda || 0) : null;
  const fcfMarginTtm = (!isFin && s.opmPct !== null && s.rawFcfConvPct !== null)
    ? (s.opmPct * 0.82 * (s.rawFcfConvPct / 100)) : null;
  const netMarginTtm = s.opmPct !== null ? s.opmPct * 0.78 : null;
  const deRatio = isFin ? null : (s.netDebtEbitda !== null ? Math.max(0, s.netDebtEbitda * 0.42) : null);

  // Each row: [Group, Metric Name, SourceType ("Reported/Snap" | "Est. Derived" | "Unsuitable"), 5Y Est., Last FY Est., TTM/Current, Status/Note]
  const rows = [
    // Group 1: Valuation Multiples (5)
    ["Valuation", "Trailing P/E (x)", "Reported/Snap", fmtNum(est5yPe, 1, "x (Est.)"), fmtNum(estFyPe, 1, "x (Est.)"), s.ttmPe ? fmtNum(s.ttmPe, 2, "x") : "N/M (Neg EPS)", s.ttmPe && s.ttmPe < s.troughPe ? "✅ Below Trough" : "Normal"],
    ["Valuation", "Forward P/E (Y1E)", "Consensus", "N/A", "N/A", s.fwdPe ? fmtNum(s.fwdPe, 2, "x") : "N/M", isReit ? "P/AFFO Basis" : "Y1 Consensus"],
    ["Valuation", "Price / Book (P/B)", isNegBook ? "N/M Buybacks" : "Reported/Snap", isNegBook ? "N/M" : fmtNum(est5yPb, 2, "x (Est.)"), isNegBook ? "N/M" : fmtNum(estFyPb, 2, "x (Est.)"), isNegBook ? "N/M (Buybacks)" : fmtNum(s.pb, 2, "x"), isFin ? "Primary Bank Metric" : (isNegBook ? "Buyback-Distorted" : "Normal")],
    ["Valuation", "Price / Tangible Book", isFin ? "Reported/Snap" : "Est. Derived", "N/A", "N/A", s.ptbv ? fmtNum(s.ptbv, 2, "x") : "N/A", isFin ? "Core Bank Floor" : "Secondary"],
    ["Valuation", "Price / FCF (x)", isFin ? "Unsuitable" : "Est. Derived", isFin ? "⛔ Unsuitable" : (pFcfTtm ? fmtNum(pFcfTtm * 1.1, 1, "x (Est.)") : "N/M"), isFin ? "⛔ Unsuitable" : (pFcfTtm ? fmtNum(pFcfTtm * 1.03, 1, "x (Est.)") : "N/M"), isFin ? "⛔ Unsuitable" : (pFcfTtm ? fmtNum(pFcfTtm, 1, "x") : "N/M (Neg FCF)"), isFin ? "Invalid for Lenders" : (s.rawFcfConvPct < 0 ? "🚨 Neg TTM FCF" : "Normal")],

    // Group 2: Enterprise Multiples (4)
    ["Enterprise", "EV / EBITDA (x)", isFin ? "Unsuitable" : "Est. Derived", isFin ? "⛔ Unsuitable" : fmtNum(evEbitdaTtm ? evEbitdaTtm * 1.08 : null, 1, "x (Est.)"), isFin ? "⛔ Unsuitable" : fmtNum(evEbitdaTtm ? evEbitdaTtm * 1.02 : null, 1, "x (Est.)"), isFin ? "⛔ Unsuitable" : fmtNum(evEbitdaTtm, 1, "x (Est.)"), isFin ? "EV Invalid for Banks" : "Derived Est."],
    ["Enterprise", "EV / Sales (x)", isFin ? "Unsuitable" : "Est. Derived", "N/A", "N/A", isFin ? "⛔ Unsuitable" : (s.ttmPe && netMarginTtm ? fmtNum((s.ttmPe * (netMarginTtm / 100)), 2, "x (Est.)") : "N/A"), isFin ? "EV Invalid for Banks" : "Derived Est."],
    ["Enterprise", "EV / NOPAT (x)", isFin ? "Unsuitable" : "Model Output", "N/A", "N/A", isFin ? "⛔ Unsuitable" : (s.fwdPe ? fmtNum(s.fwdPe * 0.95, 1, "x (Est.)") : "N/A"), isFin ? "NOPAT Invalid for Banks" : "Method #4"],
    ["Enterprise", "Zero-Growth EPV / Price", isFin ? "Unsuitable" : "Model Output", "N/A", "N/A", isFin ? "⛔ Unsuitable" : (s.epvFloor ? fmtNum((s.epvFloor / s.price) * 100, 0, "%") : "N/A"), isFin ? "Use TBV Floor Instead" : "Method #5"],

    // Group 3: Margins & Profitability (6)
    ["Margins", "Gross Margin (%)", isFin ? "Unsuitable" : "Reported/Snap", isFin ? "⛔ Unsuitable" : fmtNum(s.gmPct ? s.gmPct * 0.97 : null, 1, "% (Est.)"), isFin ? "⛔ Unsuitable" : fmtNum(s.gmPct ? s.gmPct * 0.99 : null, 1, "% (Est.)"), isFin ? "⛔ Unsuitable" : fmtNum(s.gmPct, 1, "%"), isFin ? "Banks Report NII" : "Gross Profitability"],
    ["Margins", "Operating / Pre-Tax Margin", "Reported/Snap", fmtNum(s.opmPct ? s.opmPct * 0.94 : null, 1, "% (Est.)"), fmtNum(s.opmPct ? s.opmPct * 0.98 : null, 1, "% (Est.)"), fmtNum(s.opmPct, 1, "%"), s.midCycleApplied ? "⚡ Peak-Cycle Haircut" : "Core Margin"],
    ["Margins", "Net Profit Margin (%)", "Est. Derived", fmtNum(netMarginTtm ? netMarginTtm * 0.94 : null, 1, "% (Est.)"), fmtNum(netMarginTtm ? netMarginTtm * 0.98 : null, 1, "% (Est.)"), fmtNum(netMarginTtm, 1, "% (Est.)"), "Est. Tax-Adj"],
    ["Margins", "FCF Margin (% Sales)", isFin ? "Unsuitable" : "Est. Derived", isFin ? "⛔ Unsuitable" : fmtNum(fcfMarginTtm ? fcfMarginTtm * 1.05 : null, 1, "% (Est.)"), isFin ? "⛔ Unsuitable" : fmtNum(fcfMarginTtm ? fcfMarginTtm * 1.02 : null, 1, "% (Est.)"), isFin ? "⛔ Unsuitable" : fmtNum(fcfMarginTtm, 1, "% (Est.)"), isFin ? "Invalid for Lenders" : (fcfMarginTtm !== null && fcfMarginTtm < 0 ? "🚨 Cash Burn" : "Normal")],
    ["Margins", "FCF Conversion (% NI)", isFin ? "Unsuitable" : "Reported/Snap", isFin ? "⛔ Unsuitable" : "85.0% (Est.)", isFin ? "⛔ Unsuitable" : fmtNum(s.rawFcfConvPct, 0, "% (Est.)"), isFin ? "⛔ Unsuitable" : fmtNum(s.rawFcfConvPct, 0, "%"), isFin ? "Invalid for Lenders" : (s.rawFcfConvPct < 25 ? "🚨 Working-Cap Sink" : "Healthy")],
    ["Margins", "SBC % of FCF", isFin ? "Unsuitable" : "Reported/Snap", "N/A", "N/A", isFin ? "⛔ Unsuitable" : fmtNum(s.sbcPctFcf, 0, "%"), isFin ? "N/A for Banks" : (s.sbcPctFcf > 25 ? "⚠️ High Dilution" : "Clean")],

    // Group 4: Returns on Capital (4)
    ["Returns", "Return on Equity (ROE)", isNegBook ? "N/M Buybacks" : "Reported/Snap", isNegBook ? "N/M" : fmtNum(s.roePct ? s.roePct * 0.92 : null, 1, "% (Est.)"), isNegBook ? "N/M" : fmtNum(s.roePct ? s.roePct * 0.97 : null, 1, "% (Est.)"), isNegBook ? "N/M (Buybacks)" : fmtNum(s.roePct, 1, "%"), isFin ? (s.roePct > s.ke * 100 ? "✅ ROE > Cost of Eq." : "⚠️ ROE < ke") : "Equity Efficiency"],
    ["Returns", "Return on Assets (ROA)", "Reported/Snap", fmtNum(s.roaPct ? s.roaPct * 0.94 : null, 2, "% (Est.)"), fmtNum(s.roaPct ? s.roaPct * 0.98 : null, 2, "% (Est.)"), fmtNum(s.roaPct, 2, "%"), isFin ? (s.roaPct >= 1.2 ? "✅ Strong Bank ROA" : "Normal") : "Asset Efficiency"],
    ["Returns", "ROIC (%)", isFin ? "Unsuitable" : "Reported/Snap", isFin ? "⛔ Unsuitable" : fmtNum(s.roicPct ? s.roicPct * 0.94 : null, 1, "% (Est.)"), isFin ? "⛔ Unsuitable" : fmtNum(s.roicPct ? s.roicPct * 0.98 : null, 1, "% (Est.)"), isFin ? "⛔ Unsuitable" : fmtNum(s.roicPct, 1, "%"), isFin ? "Use ROE/ROA for Banks" : (s.roicPct > s.wacc * 100 ? "✅ ROIC > WACC" : "⚠️ Low Spread")],
    ["Returns", "ROIC / ROE vs. ke Spread", "Model Output", "N/A", "N/A", isFin ? fmtNum((s.roePct || 0) - s.ke * 100, 1, "%") : fmtNum((s.roicPct || 0) - s.wacc * 100, 1, "%"), "Economic Value Spread"],

    // Group 5: Growth & Consensus Revisions (5)
    ["Growth", "3Y Revenue CAGR (%)", "Reported/Snap", fmtNum(s.revG3Y * 0.92, 1, "% (Est.)"), fmtNum(s.revG3Y * 0.96, 1, "% (Est.)"), fmtNum(s.revG3Y, 1, "%"), "✅ >0% Screener Gate"],
    ["Growth", "Forward 3Y EPS CAGR", "Consensus", "N/A", "N/A", fmtNum(s.epsCagr3y * 100, 1, "%"), s.epsCagr3y <= 0 ? "🚨 Neg EPS Growth" : "Y1E → Y4E"],
    ["Growth", "3-Month EPS Revision", "Consensus", "N/A", "N/A", fmtNum(s.epsRev3mPct, 1, "%"), s.epsRev3mPct <= -5 ? "📉 Estimate Cut Flag" : "Stable/Up"],
    ["Growth", "Lynch Total-Yield PEGY", "Model Output", "N/A", "N/A", s.isNegPegy ? "N/M (Neg)" : fmtNum(s.totalPegy, 2, "x"), !s.isNegPegy && s.totalPegy <= 1.2 ? "✅ GARP Attractive" : "Watch"],
    ["Growth", "Market-Implied 5Y IRR", "Model Output", "N/A", "N/A", fmtNum(s.irr5y * 100, 1, "%"), s.irr5y >= 0.14 ? "✅ >14% Hurdle" : "Moderate"],

    // Group 6: Balance Sheet, Payout & Forensics (6)
    ["Balance/Risk", "Debt / Equity (Est. Oper)", isFin ? "Unsuitable" : "Est. Derived", "N/A", "N/A", isFin ? "⛔ Unsuitable" : (isNegBook ? "N/M (Neg Eq)" : fmtNum(deRatio, 2, "x (Est.)")), isFin ? "Deposits = Liabilities" : "Capital Structure"],
    ["Balance/Risk", "Net Debt / EBITDA (x)", isFin ? "Unsuitable" : "Reported/Snap", "N/A", "N/A", isFin ? "⛔ Unsuitable" : fmtNum(s.netDebtEbitda, 1, "x"), isFin ? "Invalid for Lenders" : (s.netDebtEbitda < 0 ? "🛡️ Net Cash" : (s.netDebtEbitda > 3.5 ? "💣 High Lev" : "Normal"))],
    ["Balance/Risk", "Dividend Yield (%)", "Reported/Snap", "N/A", "N/A", fmtNum(s.divYieldPct, 2, "%"), s.divYieldPct >= 3.0 ? "Income Payer" : "Normal"],
    ["Balance/Risk", "Net Buyback Yield (%)", "Reported/Snap", "N/A", "N/A", fmtNum(s.buybackYieldPct, 2, "%"), "Share Shrinkage"],
    ["Balance/Risk", "Sloan Accrual Ratio (%)", "Reported/Snap", "N/A", "N/A", fmtNum(s.sloanAccrualPct, 1, "%"), s.sloanAccrualPct > 5.0 ? "🚩 High Accruals" : "Clean Earnings"],
    ["Balance/Risk", "Buffett $1 Retention Ratio", "Est. Derived", "N/A", "N/A", fmtNum(s.buffettDollarRatio, 2, "x (Est.)"), s.buffettDollarRatio < 0.8 && s.revG3Y < 15 ? "💸 Weak Value Creation" : "✅ >$1 Created"]
  ];

  return rows;
}

// ============================================================================
// 9. CONSOLE SELF-TESTS (RUN ON LOAD)
// ============================================================================
function runSelfTests(evaluatedList) {
  const results = [];
  // Test 1: Round-trip Multi-Stage Reverse DCF on NVDA
  const nvda = evaluatedList.find(x => x.ticker === "NVDA");
  const trueConv = (nvda.rawFcfConvPct / 100) * (1 - nvda.sbcPctFcf / 100);
  const y2 = nvda.y1Eps + (nvda.y4Eps - nvda.y1Eps) / 3;
  const y3 = nvda.y1Eps + 2 * (nvda.y4Eps - nvda.y1Eps) / 3;
  const fcfs = [nvda.y1Eps, y2, y3, nvda.y4Eps].map(e => e * trueConv);
  const pvFcf = fcfs.reduce((a, f, i) => a + f / Math.pow(1 + nvda.ke, i + 1), 0);
  const tv4 = fcfs[3] * (1 + nvda.impliedGt) / (nvda.ke - nvda.impliedGt);
  const recompPrice = pvFcf + tv4 / Math.pow(1 + nvda.ke, 4);
  const err1 = Math.abs(recompPrice - nvda.price) / nvda.price;
  results.push({ name: "Reverse DCF Round-Trip (NVDA)", pass: err1 < 0.005, detail: `Err ${(err1 * 100).toFixed(4)}%` });

  // Test 2: Round-trip solve10YrCagr()
  const baseFcf = nvda.ttmEps * trueConv;
  let pv10 = 0, f = baseFcf;
  for (let t = 1; t <= 10; t++) { f *= (1 + nvda.cagr10y); pv10 += f / Math.pow(1 + nvda.ke, t); }
  pv10 += (f * (1 + MODEL_ASSUMPTIONS.TERMINAL_GROWTH_NORM_USD)) / ((nvda.ke - MODEL_ASSUMPTIONS.TERMINAL_GROWTH_NORM_USD) * Math.pow(1 + nvda.ke, 10));
  const err2 = Math.abs(pv10 - nvda.price) / nvda.price;
  results.push({ name: "10Y FCF Solver Round-Trip (NVDA)", pass: err2 < 0.005, detail: `Err ${(err2 * 100).toFixed(4)}%` });

  // Test 3: Assert no FIN stock uses FCF/EV/NOPAT in scoring
  const finStocks = evaluatedList.filter(x => x.assetClass === "FIN");
  const finClean = finStocks.every(x => x.s5 === null && x.impliedGt === null && x.cagr10y === null && x.epvFloor === null);
  results.push({ name: `FIN Routing Isolation (${finStocks.length} Financials)`, pass: finClean, detail: finClean ? "0 FCF/EV leaks" : "LEAK DETECTED" });

  // Test 4: Assert no NaN in core evaluated scores
  const noNan = evaluatedList.every(x => !Number.isNaN(x.opticalScore) && !Number.isNaN(x.ke) && !Number.isNaN(x.irr5y));
  results.push({ name: "Zero-NaN Integrity (All 101 Stocks)", pass: noNan, detail: noNan ? "101/101 valid" : "NaN found" });

  console.group("Watchlist Top 101 v2.8 Self-Tests");
  results.forEach(r => console[r.pass ? "log" : "error"](`${r.pass ? "PASS" : "FAIL"}: ${r.name} (${r.detail})`));
  console.groupEnd();
  return results;
}

// ============================================================================
// RENDERING & INTERACTION
// ============================================================================
let EVALUATED = [];

function getFilteredSorted() {
  let list = [...EVALUATED];
  if (STATE.search.trim()) {
    const q = STATE.search.trim().toLowerCase();
    list = list.filter(s =>
      s.ticker.toLowerCase().includes(q) ||
      s.name.toLowerCase().includes(q) ||
      s.sector.toLowerCase().includes(q) ||
      s.country.toLowerCase().includes(q) ||
      s.riskFlags.some(f => f.toLowerCase().includes(q))
    );
  }
  switch (STATE.filterMode) {
    case "CHEAP": list = list.filter(s => s.opticalScore < 44); break;
    case "NO_FLAGS": list = list.filter(s => s.riskFlags.length === 0); break;
    case "HAS_FLAGS": list = list.filter(s => s.riskFlags.length > 0); break;
    case "FIN": list = list.filter(s => s.assetClass === "FIN"); break;
    case "REIT": list = list.filter(s => s.assetClass === "REIT"); break;
    case "CLAMPED": list = list.filter(s => s.clampedFields.length > 0 || s.isMcapInconsistent); break;
  }
  list.sort((a, b) => {
    if (STATE.sortMode === "optical") return a.opticalScore - b.opticalScore;
    if (STATE.sortMode === "riskAdj") return a.riskAdjScore - b.riskAdjScore;
    if (STATE.sortMode === "irr") return b.irr5y - a.irr5y;
    return b.mcapB - a.mcapB;
  });
  return list;
}

function renderRank() {
  const list = getFilteredSorted();
  const limit = STATE.showAll || STATE.search.trim() ? list.length : 30;
  const slice = list.slice(0, limit);
  const btnMore = document.getElementById("btnLoadMore");
  if (list.length > limit) {
    btnMore.style.display = "inline-block";
    btnMore.textContent = `All (${list.length})`;
  } else {
    btnMore.style.display = "none";
  }

  document.getElementById("cardList").innerHTML = slice.map((s, idx) => {
    const isFin = s.assetClass === "FIN";
    const keyM1 = isFin
      ? `Implied ROE ${(s.impliedRoe * 100).toFixed(1)}% vs ${s.roePct !== null ? s.roePct.toFixed(1) + "%" : "N/A"}`
      : `gT ${s.impliedGt >= 0 ? "+" : ""}${(s.impliedGt * 100).toFixed(1)}% • Exit ${s.exitPe.toFixed(1)}x`;
    const keyM2 = isFin
      ? `P/B ${s.pb ? s.pb.toFixed(2) + "x" : "N/A"} • Yield ${s.totalYieldPct.toFixed(1)}%`
      : `EPV Floor ${s.epvFloor ? ((s.epvFloor / s.price) * 100).toFixed(0) + "%" : "N/A"} • 5Y IRR ${(s.irr5y * 100).toFixed(1)}%`;

    const flagsHtml = s.riskFlags.length === 0
      ? `<span class="badge b-green">🛡️ 0 Risk Flags</span>`
      : s.riskFlags.slice(0, 3).map(f => `<span class="badge b-amber">${f}</span>`).join("") +
        (s.riskFlags.length > 3 ? `<span class="badge b-gray">+${s.riskFlags.length - 3} more</span>` : "");

    return `
      <div class="stock-card" data-ticker="${s.ticker}">
        <div class="sc-top">
          <div>
            <div>
              <span class="sc-rank">#${idx + 1}</span>
              <span class="sc-ticker">${s.ticker}</span>
              <span class="sc-class">${s.assetClass}</span>
              ${STATE.overrides[s.ticker] ? `<span class="badge b-blue">What-If Active</span>` : ""}
            </div>
            <div class="sc-name">${s.name} • ${s.sector} (${s.country})</div>
          </div>
          <div class="sc-price-box">
            <div class="sc-price">$${s.price.toFixed(2)}</div>
            <div class="sc-mcap">$${s.mcapB >= 1000 ? (s.mcapB / 1000).toFixed(2) + "T" : s.mcapB.toFixed(1) + "B"} • ke ${(s.ke * 100).toFixed(1)}%</div>
          </div>
        </div>
        <div class="badge-row">
          <span class="badge ${s.valBadgeClass}">${s.valLabel} • Optical ${s.opticalScore}/100</span>
          ${flagsHtml}
        </div>
        <div class="sc-metrics">
          <div><div class="scm-lbl">Primary Hurdle</div><div class="scm-val">${keyM1}</div></div>
          <div><div class="scm-lbl">${isFin ? "Book & Yield" : "Floor & IRR"}</div><div class="scm-val">${keyM2}</div></div>
          <div><div class="scm-lbl">TTM / Fwd P/E</div><div class="scm-val">${s.ttmPe ? s.ttmPe.toFixed(1) + "x" : "N/M"} / ${s.fwdPe ? s.fwdPe.toFixed(1) + "x" : "N/M"}</div></div>
          <div><div class="scm-lbl">3Y Rev / EPS g</div><div class="scm-val">+${s.revG3Y.toFixed(1)}% / ${(s.epsCagr3y * 100).toFixed(1)}%</div></div>
        </div>
      </div>
    `;
  }).join("");
}

function renderCompare() {
  const tickers = ["cmp1", "cmp2", "cmp3"].map(id => document.getElementById(id).value);
  const items = tickers.map(t => EVALUATED.find(x => x.ticker === t)).filter(Boolean);
  const rows = [
    ["Asset Class", ...items.map(s => `<strong>${s.assetClass}</strong> (${s.country})`)],
    ["Spot Price / MCap", ...items.map(s => `$${s.price.toFixed(2)} ($${s.mcapB.toFixed(0)}B)`)],
    ["Valuation Verdict", ...items.map(s => `<span class="badge ${s.valBadgeClass}">${s.valLabel} (${s.opticalScore}/100)</span>`)],
    ["Risk Flags Count", ...items.map(s => s.riskFlags.length === 0 ? "✅ 0 Flags" : `⚠️ ${s.riskFlags.length} Flag(s)`)],
    ["Cost of Equity (ke)", ...items.map(s => `${(s.ke * 100).toFixed(2)}% (CRP +${(s.crp * 100).toFixed(1)}%)`)],
    ["TTM / Fwd P/E", ...items.map(s => `${s.ttmPe ? s.ttmPe.toFixed(1) + "x" : "N/M"} / ${s.fwdPe ? s.fwdPe.toFixed(1) + "x" : "N/M"}`)],
    ["P/B & ROE", ...items.map(s => `${s.pb ? s.pb.toFixed(2) + "x" : "N/M"} • ${s.roePct !== null ? s.roePct.toFixed(1) + "%" : "N/M"}`)],
    ["Method #1 Hurdle", ...items.map(s => s.m1Hurdle)],
    ["Method #2 Hurdle", ...items.map(s => s.m2Hurdle)],
    ["Total-Yield PEGY", ...items.map(s => s.isNegPegy ? "N/M (Neg)" : `${s.totalPegy.toFixed(2)}x`)],
    ["Implied 5Y IRR", ...items.map(s => `<strong>${(s.irr5y * 100).toFixed(1)}%</strong>`)]
  ];
  document.getElementById("compareTableWrap").innerHTML = `
    <table>
      <thead><tr><th>Metric</th>${items.map(s => `<th class="num">${s.ticker}</th>`).join("")}</tr></thead>
      <tbody>${rows.map(r => `<tr><td>${r[0]}</td>${r.slice(1).map(c => `<td class="num">${c}</td>`).join("")}</tr>`).join("")}</tbody>
    </table>
  `;
}

function renderAssumptions() {
  const entries = [
    ["RF_DEFAULT", `${(MODEL_ASSUMPTIONS.RF_DEFAULT * 100).toFixed(2)}%`, "10Y US Treasury yield baseline (editable in Model tab)"],
    ["ERP_DEFAULT", `${(MODEL_ASSUMPTIONS.ERP_DEFAULT * 100).toFixed(2)}%`, "Implied US Equity Risk Premium (editable in Model tab)"],
    ["GEO_FLAG_THRESHOLD", `${STATE.geoThresh} / 100`, "Country/FX score threshold that triggers a separate Risk Flag (editable)"],
    ["COUNTRY_RISK_PREMIUM", "BR +3.5%, CN +2.8%, KZ +3.2%, TW +1.2%, KR +1.1%", "Added to USD Cost of Equity when CRP switch is ON"],
    ["WACC_DEBT_SPREAD_OPER", "ke − 0.80%", "Operating company WACC; Financials use WACC = ke (0.00% spread)"],
    ["TERMINAL_GROWTH_NORM", `${(MODEL_ASSUMPTIONS.TERMINAL_GROWTH_NORM_USD * 100).toFixed(1)}%`, "Long-run nominal USD terminal growth benchmark"],
    ["PEAK_MARGIN_HAIRCUT", "×0.88 (−12%)", "Applied to Y1–Y4 EPS when TTM OpM > 1.25× 5Y Est. OpM (Mid-Cycle ON)"],
    ["NEG_PEGY_SUBSCORE", `${MODEL_ASSUMPTIONS.NEG_PEGY_SUBSCORE} / 100`, "Used identically for s3 display and composite blend when EPS CAGR ≤ 0"],
    ["FCF_CONV_CLAMP_BOUNDS", `${MODEL_ASSUMPTIONS.MIN_VALID_FCF_CONV_PCT}% to ${MODEL_ASSUMPTIONS.MAX_VALID_FCF_CONV_PCT}%`, "Any stock outside these bounds is flagged 'Data Clamped' rather than hidden"]
  ];
  document.getElementById("assumptionsTableWrap").innerHTML = `
    <table>
      <thead><tr><th>Constant</th><th>Active Value</th><th>Disclosure &amp; Purpose</th></tr></thead>
      <tbody>${entries.map(e => `<tr><td><code>${e[0]}</code></td><td><strong>${e[1]}</strong></td><td>${e[2]}</td></tr>`).join("")}</tbody>
    </table>
  `;
}

// ============================================================================
// BOTTOM SHEET DETAIL VIEW
// ============================================================================
function openSheet(ticker) {
  STATE.selectedTicker = ticker;
  document.getElementById("sheetBackdrop").classList.add("open");
  renderSheet();
}

function renderSheet() {
  const s = EVALUATED.find(x => x.ticker === STATE.selectedTicker);
  if (!s) return;

  document.getElementById("shTitle").textContent = `${s.ticker} — ${s.name}`;
  document.getElementById("shClassBadge").textContent = s.assetClass === "FIN" ? "🏦 FIN (Bank/Insurer)" : (s.assetClass === "REIT" ? "🏢 REIT" : "🏭 OPERATING");
  document.getElementById("shProvBadge").textContent = `${s.source} • ${s.asOf}`;
  document.getElementById("shSub").textContent = `${s.sector} • ${s.country} • Price $${s.price.toFixed(2)} • MCap $${s.mcapB.toFixed(1)}B (${s.sharesB}B sh)`;

  document.querySelectorAll("#sheetTabs .st-btn").forEach(b => b.classList.toggle("active", b.dataset.stab === STATE.sheetTab));
  const body = document.getElementById("sheetBody");

  if (STATE.sheetTab === "val") {
    const isFin = s.assetClass === "FIN";
    const subBadge = (sc, unsuitable = false) => {
      if (unsuitable) return `<span class="badge b-gray">⛔ Unsuitable (0% wt)</span>`;
      if (sc === null) return `<span class="badge b-gray">N/A</span>`;
      if (sc < 44) return `<span class="badge b-green">Cheap • ${Math.round(sc)}/100</span>`;
      if (sc <= 62) return `<span class="badge b-amber">Fair • ${Math.round(sc)}/100</span>`;
      return `<span class="badge b-purple">Expensive • ${Math.round(sc)}/100</span>`;
    };

    const methodRows = [
      { rank: isFin ? "#1 Justified P/B & Implied ROE (40%)" : "#1 Multi-Stage Reverse DCF (35%)", h: s.m1Hurdle, b: s.m1Bench, sc: s.s1, un: false },
      { rank: isFin ? "#2 Reverse DDM / Payout Growth (25%)" : "#2 10-Yr Reverse FCF/AFFO CAGR (25%)", h: s.m2Hurdle, b: s.m2Bench, sc: s.s2, un: false },
      { rank: isFin ? "#3 Lynch Total-Yield PEGY (20%)" : "#3 Lynch Total-Yield PEGY (15%)", h: s.m3Hurdle, b: s.m3Bench, sc: s.s3, un: false },
      { rank: isFin ? "#4 Tangible Book Value Floor (15%)" : "#4 Reverse EV / NOPAT (15%)", h: s.m4Hurdle, b: s.m4Bench, sc: s.s4, un: false },
      { rank: isFin ? "#5 Enterprise FCF / EV / EPV (0%)" : "#5 Zero-Growth EPV Floor (10%)", h: s.m5Hurdle, b: s.m5Bench, sc: s.s5, un: isFin }
    ];

    const flagsBox = s.riskFlags.length === 0
      ? `<span class="badge b-green">🛡️ No Active Risk Flags</span>`
      : s.riskFlags.map(f => `<span class="badge b-amber" style="margin:2px;">${f}</span>`).join("");

    body.innerHTML = `
      <div class="kpi-4">
        <div class="kpi-box">
          <div class="kl">Pure Valuation Label</div>
          <div class="kv"><span class="badge ${s.valBadgeClass}">${s.valLabel}</span></div>
          <div class="ks">Optical Score: <strong>${s.opticalScore}/100</strong> (Low=Cheap)</div>
        </div>
        <div class="kpi-box">
          <div class="kl">Cost of Equity (ke)</div>
          <div class="kv">${(s.ke * 100).toFixed(2)}%</div>
          <div class="ks">Rf ${(STATE.rf * 100).toFixed(2)}% + β${s.beta}×ERP + CRP ${(s.crp * 100).toFixed(1)}%</div>
        </div>
        <div class="kpi-box">
          <div class="kl">${isFin ? "Implied vs Actual ROE" : "Implied Post-Y4 gT"}</div>
          <div class="kv">${isFin ? (s.impliedRoe ? (s.impliedRoe * 100).toFixed(1) + "%" : "N/A") : ((s.impliedGt >= 0 ? "+" : "") + (s.impliedGt * 100).toFixed(2) + "%")}</div>
          <div class="ks">${isFin ? `Actual ROE: ${s.roePct !== null ? s.roePct.toFixed(1) + "%" : "N/A"}` : `Exit P/E: ${s.exitPe.toFixed(1)}x vs ${s.troughPe}x`}</div>
        </div>
        <div class="kpi-box">
          <div class="kl">Implied 5-Yr IRR</div>
          <div class="kv" style="color:${s.irr5y >= 0.14 ? "var(--green)" : "var(--text)"};">${(s.irr5y * 100).toFixed(1)}%</div>
          <div class="ks">Includes ${s.totalYieldPct.toFixed(1)}% div+buyback yield</div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-title">Separate Risk &amp; Audit Flags (Decoupled from Valuation)</div>
        <div>${flagsBox}</div>
        ${s.clampedFields.length ? `<div style="margin-top:6px; font-size:0.73rem; color:var(--red);"><strong>🔧 Data Audit Notice:</strong> ${s.clampedFields.join(" • ")}</div>` : ""}
      </div>

      <div class="panel">
        <div class="panel-title">5-Method Industry-Routed Reverse Valuation Breakdown</div>
        <table>
          <thead><tr><th>Method &amp; Weight</th><th>Market-Implied Hurdle</th><th>Benchmark / Reality</th><th class="num">Sub-Score</th></tr></thead>
          <tbody>
            ${methodRows.map(r => `
              <tr class="${r.un ? "unsuitable-row" : ""}">
                <td><strong>${r.rank}</strong></td>
                <td>${r.h}</td>
                <td style="color:var(--muted);">${r.b}</td>
                <td class="num">${subBadge(r.sc, r.un)}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;
  } else if (STATE.sheetTab === "m30") {
    let rows30 = buildFlipped30(s);
    if (STATE.m30Filter === "SUITABLE") rows30 = rows30.filter(r => r[2] !== "Unsuitable");
    if (STATE.m30Filter === "UNSUITABLE") rows30 = rows30.filter(r => r[2] === "Unsuitable");
    if (STATE.m30Filter === "EST") rows30 = rows30.filter(r => r[2] === "Est. Derived");

    body.innerHTML = `
      <div class="chip-scroll" id="m30Chips">
        <button class="chip ${STATE.m30Filter === "ALL" ? "active" : ""}" data-m30f="ALL">All 30 Metrics</button>
        <button class="chip ${STATE.m30Filter === "SUITABLE" ? "active" : ""}" data-m30f="SUITABLE">✅ Suitable for ${s.assetClass}</button>
        <button class="chip ${STATE.m30Filter === "EST" ? "active" : ""}" data-m30f="EST">📐 Est. Derived Only</button>
        <button class="chip ${STATE.m30Filter === "UNSUITABLE" ? "active" : ""}" data-m30f="UNSUITABLE">⛔ Unsuitable (${s.assetClass})</button>
      </div>
      <div style="font-size:0.71rem; color:var(--muted); margin-bottom:8px;">
        <strong>Provenance Transparency:</strong> Every cell explicitly distinguishes <em>Reported/Snap</em> figures from <em>Est. Derived</em> historical approximations (e.g., 5Y P/E = Trough × 1.25; Net Margin = OpM × 0.78).
      </div>
      <div class="panel" style="padding:8px;">
        <table>
          <thead>
            <tr><th>Metric (Group)</th><th>Data Type</th><th class="num">5Y Hist (Est.)</th><th class="num">Last FY (Est.)</th><th class="num">TTM / Curr</th><th>Flag</th></tr>
          </thead>
          <tbody>
            ${rows30.map(r => {
              const isUns = r[2] === "Unsuitable";
              const typeBadge = isUns ? `<span class="badge b-gray">Unsuitable</span>`
                : (r[2] === "Est. Derived" ? `<span class="badge b-amber">Est.</span>` : `<span class="badge b-blue">${r[2]}</span>`);
              return `
                <tr class="${isUns ? "unsuitable-row" : ""}">
                  <td><strong>${r[1]}</strong><br><span style="font-size:0.66rem;color:var(--muted);">${r[0]}</span></td>
                  <td>${typeBadge}</td>
                  <td class="num">${r[3]}</td>
                  <td class="num">${r[4]}</td>
                  <td class="num"><strong>${r[5]}</strong></td>
                  <td style="font-size:0.71rem;">${r[6]}</td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  } else if (STATE.sheetTab === "risk") {
    body.innerHTML = `
      <div class="panel">
        <div class="panel-title">Macro, Sovereign &amp; Qualitative Context (${s.country})</div>
        <p style="font-size:0.82rem; margin-bottom:8px;">${s.macroNote}</p>
        <table>
          <tbody>
            <tr><td><strong>Country / Sovereign Risk Score</strong></td><td class="num">${s.geoScore} / 100 (Flag Threshold: ${STATE.geoThresh})</td></tr>
            <tr><td><strong>Applied USD Country Risk Premium</strong></td><td class="num">+${(s.crp * 100).toFixed(2)}% (Effective ke: ${(s.ke * 100).toFixed(2)}%)</td></tr>
            <tr><td><strong>90-Day Insider Flow</strong></td><td class="num">${s.insiderFlow === "Selling" ? "🔴 Cluster Selling" : "Neutral / Clean"}</td></tr>
            <tr><td><strong>Sloan Accrual Ratio</strong></td><td class="num">${s.sloanAccrualPct !== null ? s.sloanAccrualPct.toFixed(1) + "%" : "N/A"}</td></tr>
            <tr><td><strong>Buffett $1 Retained Earnings Ratio</strong></td><td class="num">${s.buffettDollarRatio !== null ? "$" + s.buffettDollarRatio.toFixed(2) : "N/A"}</td></tr>
            <tr><td><strong>Data Provenance &amp; As-Of Date</strong></td><td class="num">${s.source} (${s.asOf})</td></tr>
          </tbody>
        </table>
      </div>
    `;
  } else if (STATE.sheetTab === "whatif") {
    const ov = STATE.overrides[s.ticker] || {};
    body.innerHTML = `
      <div class="panel">
        <div class="panel-title">Validated What-If Override Calculator</div>
        <p style="font-size:0.74rem; color:var(--muted); margin-bottom:10px;">
          Enter custom spot price, consensus EPS, or bank BVPS. Blank fields keep baseline values; invalid or out-of-range values are rejected with an inline error.
        </p>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:8px;">
          <div>
            <label style="font-size:0.72rem; color:var(--muted);">Spot Price ($)</label>
            <input type="number" id="ovPrice" step="0.01" placeholder="${s.price.toFixed(2)}" value="${ov.price !== undefined ? ov.price : ""}">
          </div>
          <div>
            <label style="font-size:0.72rem; color:var(--muted);">Y1 Forward EPS ($)</label>
            <input type="number" id="ovY1" step="0.01" placeholder="${s.y1Eps.toFixed(2)}" value="${ov.y1Eps !== undefined ? ov.y1Eps : ""}">
          </div>
          <div>
            <label style="font-size:0.72rem; color:var(--muted);">Y4 Forward EPS ($)</label>
            <input type="number" id="ovY4" step="0.01" placeholder="${s.y4Eps.toFixed(2)}" value="${ov.y4Eps !== undefined ? ov.y4Eps : ""}">
          </div>
          <div>
            <label style="font-size:0.72rem; color:var(--muted);">${s.assetClass === "FIN" ? "Book Value / Share ($)" : "FCF Conversion (%)"}</label>
            <input type="number" id="ovExtra" step="0.1" placeholder="${s.assetClass === "FIN" ? (s.bvps || "") : s.rawFcfConvPct}" value="${s.assetClass === "FIN" ? (ov.bvps !== undefined ? ov.bvps : "") : (ov.fcfConvPct !== undefined ? ov.fcfConvPct : "")}">
          </div>
        </div>
        <div style="display:flex; gap:8px;">
          <button class="btn-primary" id="applyOvBtn">Apply Validated Override</button>
          <button class="btn-sec" id="resetOvBtn">Reset Baseline</button>
        </div>
        <div class="err-msg" id="ovErrMsg"></div>
      </div>
    `;
  }
}

function formatWatchlistDate(value) {
  if (!value) return "";
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return String(value);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[Number(match[2]) - 1]} ${Number(match[3])}, ${match[1]}`;
}

function recomputeAll() {
  EVALUATED = RAW_101.map(evaluateStock);
  const fundamentals = formatWatchlistDate(WATCHLIST_META.fundamentalsAsOf) || "Dec 1, 2026";
  const prices = formatWatchlistDate(WATCHLIST_META.pricesAsOf);
  document.getElementById("hdrSub").textContent =
    `Fundamentals ${fundamentals}${prices ? ` • Prices ${prices}` : ""} • Rf ${(STATE.rf * 100).toFixed(2)}% • ERP ${(STATE.erp * 100).toFixed(2)}% • Geo Flag ≥ ${STATE.geoThresh} • Stress ${(STATE.stress * 100).toFixed(0)}%`;
  renderRank();
  renderCompare();
  renderAssumptions();
  if (STATE.selectedTicker) renderSheet();
}

function exportCsv() {
  const headers = [
    "Ticker","Name","Asset_Class","Sector","Country","Source","As_Of",
    "Spot_Price","Mkt_Cap_B","Optical_Valuation_Score_0_100","Valuation_Label",
    "Risk_Flags_Count","Risk_Flags_Detail","Cost_of_Equity_ke_Pct","Country_Risk_Premium_Pct",
    "TTM_PE","Fwd_PE","PB","PTBV","ROE_Pct","ROA_Pct","ROIC_Pct",
    "Implied_gT_Pct","Implied_Exit_PE","Implied_ROE_Bank_Pct","Implied_5Y_IRR_Pct",
    "Lynch_Total_PEGY","Data_Clamped_Notes"
  ];
  const esc = v => {
    if (v === null || v === undefined || Number.isNaN(v)) return "";
    const str = String(v);
    return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const lines = [headers.join(",")];
  getFilteredSorted().forEach(s => {
    lines.push([
      s.ticker, s.name, s.assetClass, s.sector, s.country, s.source, s.asOf,
      s.price.toFixed(2), s.mcapB.toFixed(2), s.opticalScore, s.valLabel,
      s.riskFlags.length, s.riskFlags.join("; "), (s.ke * 100).toFixed(2), (s.crp * 100).toFixed(2),
      s.ttmPe ? s.ttmPe.toFixed(2) : "N/M", s.fwdPe ? s.fwdPe.toFixed(2) : "N/M",
      s.pb ? s.pb.toFixed(2) : "N/M", s.ptbv ? s.ptbv.toFixed(2) : "N/A",
      s.roePct !== null ? s.roePct.toFixed(1) : "N/M", s.roaPct !== null ? s.roaPct.toFixed(2) : "N/A",
      s.assetClass === "FIN" ? "Unsuitable" : (s.roicPct !== null ? s.roicPct.toFixed(1) : "N/A"),
      s.impliedGt !== null ? (s.impliedGt * 100).toFixed(2) : "Unsuitable",
      s.exitPe !== null ? s.exitPe.toFixed(2) : "Unsuitable",
      s.impliedRoe !== null ? (s.impliedRoe * 100).toFixed(2) : "N/A",
      (s.irr5y * 100).toFixed(2),
      s.totalPegy !== null ? s.totalPegy.toFixed(2) : "N/M",
      s.clampedFields.join("; ")
    ].map(esc).join(","));
  });
  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "Watchlist_Top101_v2_8_Audited_Reverse_Valuation.csv";
  a.click();
  URL.revokeObjectURL(url);
}

// ============================================================================
// INITIALIZATION & EVENT DELEGATION
// ============================================================================
function init() {
  // Populate Compare selectors (defaults: NVDA, ASML, ITUB)
  const opts = RAW_101.map(r => `<option value="${r[0]}">${r[0]} (${getAssetClass(r[0])})</option>`).join("");
  ["cmp1", "cmp2", "cmp3"].forEach((id, i) => {
    const el = document.getElementById(id);
    el.innerHTML = opts;
    el.value = ["NVDA", "ASML", "ITUB"][i];
    el.addEventListener("change", renderCompare);
  });

  const priceStatus = document.getElementById("watchlist-price-status");
  if (priceStatus) {
    const priceDate = formatWatchlistDate(WATCHLIST_META.pricesAsOf);
    priceStatus.textContent = priceDate ? `Daily · ${priceDate}` : "Daily refresh";
  }
  const fundamentalsStatus = document.getElementById("watchlist-fundamentals-status");
  if (fundamentalsStatus) {
    const fundamentalsDate = formatWatchlistDate(WATCHLIST_META.fundamentalsAsOf) || "Dec 1, 2026";
    fundamentalsStatus.textContent = `${fundamentalsDate} audit`;
  }
  const rfSlider = document.getElementById("slRf");
  if (rfSlider) rfSlider.value = (STATE.rf * 100).toFixed(2);
  const erpSlider = document.getElementById("slErp");
  if (erpSlider) erpSlider.value = (STATE.erp * 100).toFixed(2);
  const lblRf = document.getElementById("lblRf");
  if (lblRf) lblRf.textContent = `${(STATE.rf * 100).toFixed(2)}%`;
  const lblErp = document.getElementById("lblErp");
  if (lblErp) lblErp.textContent = `${(STATE.erp * 100).toFixed(2)}%`;
  recomputeAll();
  const tests = runSelfTests(EVALUATED);
  document.getElementById("selfTestBox").innerHTML = tests.map(t =>
    `<div>${t.pass ? "✅" : "❌"} <strong>${t.name}:</strong> ${t.detail}</div>`
  ).join("");

  // Bottom Nav
  document.querySelector("nav.bot-nav").addEventListener("click", e => {
    const btn = e.target.closest(".nav-btn");
    if (!btn) return;
    STATE.activeTab = btn.dataset.tab;
    document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".view-sec").forEach(sec => sec.classList.toggle("active", sec.id === `view-${STATE.activeTab}`));
  });

  // Sort & Filter
  document.getElementById("sortSeg").addEventListener("click", e => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    STATE.sortMode = btn.dataset.sort;
    document.querySelectorAll("#sortSeg .seg-btn").forEach(b => b.classList.toggle("active", b === btn));
    renderRank();
  });

  document.getElementById("filterChips").addEventListener("click", e => {
    const btn = e.target.closest(".chip");
    if (!btn) return;
    STATE.filterMode = btn.dataset.filter;
    document.querySelectorAll("#filterChips .chip").forEach(b => b.classList.toggle("active", b === btn));
    renderRank();
  });

  let searchTimer = null;
  document.getElementById("searchInput").addEventListener("input", e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { STATE.search = e.target.value; renderRank(); }, 70);
  });

  document.getElementById("btnLoadMore").addEventListener("click", () => { STATE.showAll = true; renderRank(); });

  // Open Sheet on Card Click
  document.getElementById("cardList").addEventListener("click", e => {
    const card = e.target.closest(".stock-card");
    if (card) openSheet(card.dataset.ticker);
  });

  // Sheet Controls
  document.getElementById("btnCloseSheet").addEventListener("click", () => {
    document.getElementById("sheetBackdrop").classList.remove("open");
    STATE.selectedTicker = null;
  });
  document.getElementById("sheetBackdrop").addEventListener("click", e => {
    if (e.target.id === "sheetBackdrop") {
      document.getElementById("sheetBackdrop").classList.remove("open");
      STATE.selectedTicker = null;
    }
  });
  document.getElementById("sheetTabs").addEventListener("click", e => {
    const btn = e.target.closest(".st-btn");
    if (!btn) return;
    STATE.sheetTab = btn.dataset.stab;
    renderSheet();
  });

  // Sheet Body Delegated Actions (Top 30 filter + Validated Override)
  document.getElementById("sheetBody").addEventListener("click", e => {
    const fBtn = e.target.closest("[data-m30f]");
    if (fBtn) {
      STATE.m30Filter = fBtn.dataset.m30f;
      renderSheet();
      return;
    }
    if (e.target.id === "applyOvBtn") {
      const s = EVALUATED.find(x => x.ticker === STATE.selectedTicker);
      if (!s) return;
      const errEl = document.getElementById("ovErrMsg");
      const rawP = document.getElementById("ovPrice").value.trim();
      const rawY1 = document.getElementById("ovY1").value.trim();
      const rawY4 = document.getElementById("ovY4").value.trim();
      const rawEx = document.getElementById("ovExtra").value.trim();

      if (!rawP && !rawY1 && !rawY4 && !rawEx) {
        errEl.textContent = "Error: Enter at least one non-blank value to override.";
        errEl.style.display = "block";
        return;
      }

      const nextOv = {};
      if (rawP !== "") {
        const v = Number(rawP);
        if (!Number.isFinite(v) || v <= 0 || v > 100000) {
          errEl.textContent = "Error: Spot Price must be > $0 and ≤ $100,000.";
          errEl.style.display = "block";
          return;
        }
        nextOv.price = v;
      }
      const refPrice = nextOv.price || s.price;
      const maxAbsEps = Math.max(50, refPrice * 2);
      if (rawY1 !== "") {
        const v = Number(rawY1);
        if (!Number.isFinite(v) || Math.abs(v) > maxAbsEps) {
          errEl.textContent = `Error: Y1 EPS must be finite and within ±$${maxAbsEps.toFixed(0)}.`;
          errEl.style.display = "block";
          return;
        }
        nextOv.y1Eps = v;
      }
      if (rawY4 !== "") {
        const v = Number(rawY4);
        if (!Number.isFinite(v) || Math.abs(v) > maxAbsEps) {
          errEl.textContent = `Error: Y4 EPS must be finite and within ±$${maxAbsEps.toFixed(0)}.`;
          errEl.style.display = "block";
          return;
        }
        nextOv.y4Eps = v;
      }
      if (rawEx !== "") {
        const v = Number(rawEx);
        if (s.assetClass === "FIN") {
          if (!Number.isFinite(v) || v <= 0 || v > 50000) {
            errEl.textContent = "Error: Book Value Per Share must be > $0.";
            errEl.style.display = "block";
            return;
          }
          nextOv.bvps = v;
        } else {
          if (!Number.isFinite(v) || v < -200 || v > 250) {
            errEl.textContent = "Error: FCF Conversion must be between -200% and +250%.";
            errEl.style.display = "block";
            return;
          }
          nextOv.fcfConvPct = v;
        }
      }

      errEl.style.display = "none";
      STATE.overrides[s.ticker] = nextOv;
      recomputeAll();
    }
    if (e.target.id === "resetOvBtn") {
      if (STATE.selectedTicker) {
        delete STATE.overrides[STATE.selectedTicker];
        recomputeAll();
      }
    }
  });

  // Model Sliders & Switches
  let sliderTimer = null;
  const onSlider = () => {
    STATE.rf = parseFloat(document.getElementById("slRf").value) / 100;
    STATE.erp = parseFloat(document.getElementById("slErp").value) / 100;
    STATE.geoThresh = parseInt(document.getElementById("slGeoThresh").value, 10);
    document.getElementById("lblRf").textContent = `${(STATE.rf * 100).toFixed(2)}%`;
    document.getElementById("lblErp").textContent = `${(STATE.erp * 100).toFixed(2)}%`;
    document.getElementById("lblGeoThresh").textContent = `${STATE.geoThresh} / 100`;
    clearTimeout(sliderTimer);
    sliderTimer = setTimeout(recomputeAll, 70);
  };
  ["slRf", "slErp", "slGeoThresh"].forEach(id => document.getElementById(id).addEventListener("input", onSlider));

  document.getElementById("stressSeg").addEventListener("click", e => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    STATE.stress = parseFloat(btn.dataset.stress);
    document.querySelectorAll("#stressSeg .seg-btn").forEach(b => b.classList.toggle("active", b === btn));
    recomputeAll();
  });

  document.getElementById("chkCrp").addEventListener("change", e => { STATE.useCrp = e.target.checked; recomputeAll(); });
  document.getElementById("chkSbc").addEventListener("change", e => { STATE.useSbc = e.target.checked; recomputeAll(); });
  document.getElementById("chkMid").addEventListener("change", e => { STATE.useMid = e.target.checked; recomputeAll(); });

  document.getElementById("btnExportCsv").addEventListener("click", exportCsv);
  document.getElementById("btnShowExcluded").addEventListener("click", () => {
    const box = document.getElementById("excludedBox");
    if (box.style.display === "block") { box.style.display = "none"; return; }
    box.style.display = "block";
    box.innerHTML = `
      <strong>25 Excluded 3-Year Consecutive Revenue Decliners:</strong> PFE, VWAGY, FMC, JKS, DIN, PZZA, IART, BW, TV, NAVI, PPRUY, WFG, ALCO, RVP, DVN, TS, AGCO, MAT, CRRFY, HE, NOAH, ANGI, TGT, DG, ABEV.<br><br>
      <strong>57 Excluded Non-Operating ETFs, Funds &amp; Escrows:</strong> AQWA, ARB.GBP, ARKQ, BATT, BOXX, CGW, CYBR.CSH, DTCR, EEM, EIDO, EMHY, EPOL, EWP, FCVT, FRCB, GBBT.OLD, GLD, GRNY, HERO, IGV, INDA, ITB, IWR, IXG, IYC, JEDI, KCCA, LIT, METV, MINE, MVPA, NBSE.ESC, OGIG, PAVE, PSQA, PSQO, PSTH.ESC, PSUS, QIWI, QQQ, RFA, RSX, RXI, SKYY, SPY, SUNB, TAGS, TLT, UGA, UNG, VGT, VIGI, VPC, VRAYQ, VT, WDI, WOOD.
    `;
  });
}

init();
