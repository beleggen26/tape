import fs from "node:fs/promises";
import path from "node:path";

const OUT = path.resolve("public/watchlist-data.js");
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const CNBC = "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol";
const ALIASES = { "BRK B": "BRK.B" };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const numeric = (value) => Number(String(value ?? "").replace(/[,%$]/g, ""));

function sharesInBillions(value) {
  const text = String(value || "").replace(/,/g, "");
  const number = parseFloat(text);
  if (!Number.isFinite(number)) return null;
  if (text.endsWith("B")) return number;
  if (text.endsWith("M")) return number / 1000;
  if (text.endsWith("K")) return number / 1_000_000;
  return number / 1_000_000_000;
}

function readDataFile(text) {
  const rawMarker = "window.WATCHLIST_RAW = ";
  const metaMarker = "window.WATCHLIST_META = ";
  const rawStart = text.indexOf(rawMarker);
  const rawEnd = text.indexOf(";\n", rawStart);
  if (rawStart < 0 || rawEnd < 0) throw new Error("watchlist data markers missing");
  const rows = JSON.parse(text.slice(rawStart + rawMarker.length, rawEnd));
  const metaStart = text.indexOf(metaMarker);
  const metaEnd = text.indexOf(";\n", metaStart);
  if (metaStart < 0 || metaEnd < 0) throw new Error("watchlist meta markers missing");
  const meta = JSON.parse(text.slice(metaStart + metaMarker.length, metaEnd));
  return { rows, meta };
}

async function fetchQuotes(symbols) {
  const url =
    `${CNBC}?symbols=${encodeURIComponent(symbols.join("|"))}` +
    "&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1";
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { "user-agent": UA, accept: "application/json, */*" },
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const container = data?.FormattedQuoteResult?.FormattedQuote;
      return (Array.isArray(container) ? container : container ? [container] : []);
    } catch (error) {
      lastError = error;
      if (attempt < 2) await sleep(1500 * (attempt + 1));
    }
  }
  throw lastError;
}

const text = await fs.readFile(OUT, "utf8");
const { rows, meta } = readDataFile(text);
const symbols = [...new Set([...rows.map((row) => ALIASES[row[0]] || row[0]), "US10Y"])];
const quotes = await fetchQuotes(symbols);
const bySymbol = new Map(quotes.map((quote) => [String(quote.symbol || "").toUpperCase(), quote]));
let updated = 0;
let latestDate = null;
const skipped = [];
const splitAdjusted = [];

for (const row of rows) {
  const key = String(ALIASES[row[0]] || row[0]).toUpperCase();
  const quote = bySymbol.get(key);
  const price = numeric(quote?.last);
  if (!Number.isFinite(price) || price <= 0) {
    skipped.push(row[0]);
    continue;
  }
  const shares = Number(row[6]);
  const currentShares = sharesInBillions(quote?.sharesout);
  row[5] = Number(price.toFixed(4));
  if (Number.isFinite(shares) && shares > 0 && Number.isFinite(currentShares) && currentShares > 0) {
    const ratio = currentShares / shares;
    if (ratio > 1.2) {
      for (const index of [8, 9, 10, 20, 21]) {
        if (Number.isFinite(Number(row[index]))) row[index] = Number((Number(row[index]) / ratio).toFixed(4));
      }
      splitAdjusted.push(row[0]);
    }
    row[6] = Number(currentShares.toFixed(4));
    row[4] = Number((row[5] * row[6]).toFixed(2));
  } else if (Number.isFinite(shares) && shares > 0) {
    row[4] = Number((row[5] * shares).toFixed(2));
  }
  if (quote.last_time && (!latestDate || String(quote.last_time) > latestDate)) latestDate = String(quote.last_time);
  updated += 1;
}

if (updated < Math.ceil(rows.length * 0.8)) {
  console.error(`[watchlist] only ${updated}/${rows.length} quotes; keeping previous data`);
  process.exit(1);
}

const tenYear = bySymbol.get("US10Y");
const tenYearPrice = numeric(tenYear?.last);
if (Number.isFinite(tenYearPrice) && tenYearPrice > 0) meta.riskFreeRate = Number((tenYearPrice / 100).toFixed(4));

meta.pricesAsOf = latestDate || new Date().toISOString().slice(0, 10);
meta.generatedAt = new Date().toISOString();
meta.priceSource = "CNBC / Tradeweb (prices and 10Y risk-free rate)";
meta.priceCoverage = `${updated}/${rows.length}`;
meta.splitAdjusted = [...new Set(splitAdjusted)];
meta.source = "Audited watchlist snapshot (Dec 1, 2026) with daily price, share-count and split refresh";

const output =
  "window.WATCHLIST_META = " + JSON.stringify(meta, null, 2) + ";\n" +
  "window.WATCHLIST_RAW = " + JSON.stringify(rows) + ";\n";
await fs.writeFile(OUT, output);
console.log(`[watchlist] refreshed ${updated}/${rows.length} prices; prices as of ${meta.pricesAsOf}; Rf ${(meta.riskFreeRate * 100).toFixed(2)}%`);
if (skipped.length) console.log(`[watchlist] skipped: ${skipped.join(", ")}`);
if (splitAdjusted.length) console.log(`[watchlist] share-count/split adjusted: ${splitAdjusted.join(", ")}`);
