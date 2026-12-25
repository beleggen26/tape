#!/usr/bin/env node
/**
 * Rebuild public/options-data.json.
 *
 * Universe: the 1,000 largest companies worldwide by market cap from
 * CompaniesMarketCap, limited to names whose calls/puts are covered by
 * OptionCharts. If fewer than 1,000 qualify, fill from the largest US-listed
 * optionable companies.
 *
 * Metrics per name:
 *   - 52-week IV rank (OptionCharts, 30-day IV vs its one-year range)
 *   - current 30-day implied volatility (%)
 *   - 52-week IV percentile (OptionCharts)
 *   - P/E (TTM, OptionCharts "Price-Earnings Ratio")
 *   - market cap and country (CompaniesMarketCap)
 *
 * No API key and no AI. Public HTML endpoints are throttled by this script.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const outArg = process.argv.find((arg) => arg.startsWith('--out='));
const OUT = outArg
  ? path.resolve(outArg.split('=').slice(1).join('='))
  : path.resolve('public/options-data.json');
const LIMIT = Number(process.argv.find((arg) => arg.startsWith('--limit='))?.split('=')[1] || 1000);
const HAS_LIMIT = process.argv.some((arg) => arg.startsWith('--limit='));
const UPDATE_EXISTING = process.argv.includes('--update');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseCsv(input) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field.replace(/\r$/, ''));
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field || row.length) {
    row.push(field.replace(/\r$/, ''));
    if (row.some((value) => value !== '')) rows.push(row);
  }
  if (!rows.length) return [];
  const headers = rows.shift();
  return rows.map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ''])));
}

async function fetchText(url, attempts = 3) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          'user-agent': UA,
          accept: 'text/html, text/csv, */*',
          'accept-language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(30000),
      });
      if (response.status === 429) {
        await sleep(30000);
        throw new Error('HTTP 429');
      }
      if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1) await sleep(800 * (attempt + 1));
    }
  }
  throw lastError;
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function runner() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      try {
        results[index] = await worker(items[index], index);
      } catch {
        results[index] = null;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
  return results;
}

function optionChartsSymbol(symbol) {
  return String(symbol || '').trim().replace(/-/g, '.');
}

function numberFrom(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/[%,$\s]/g, '').replace(/,/g, '');
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

function stat(html, label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = html.match(new RegExp(`${escaped}[\\s\\S]{0,5000}?tw-font-semibold[^>]*>\\s*([0-9.]+)%`, 'i'));
  return match ? numberFrom(match[1]) : null;
}

function peFromInfo(html) {
  const match = html.match(/Price-Earnings Ratio[\s\S]{0,800}?tw-font-bold tw-text-base">\s*([^<]+)/i);
  if (!match) return null;
  const value = match[1].trim();
  if (!value || /^n\/a$/i.test(value) || value === '—') return null;
  return numberFrom(value);
}

async function fetchCompanyList(url, limit) {
  const text = await fetchText(url);
  return parseCsv(text)
    .filter((row) => row.Symbol && row.marketcap)
    .slice(0, limit)
    .map((row, index) => ({
      symbol: row.Symbol.trim(),
      name: row.Name.trim(),
      marketCap: numberFrom(row.marketcap),
      country: row.country.trim(),
      marketCapRank: index + 1,
    }))
    .filter((row) => row.marketCap !== null);
}

function ratioStat(html, label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = html.match(new RegExp(`${escaped}[\\s\\S]{0,5000}?tw-font-semibold[^>]*>\\s*([0-9.]+)`, 'i'));
  return match ? numberFrom(match[1]) : null;
}

async function fetchOverview(row) {
  const symbols = [optionChartsSymbol(row.symbol), row.symbol];
  for (const symbol of [...new Set(symbols)]) {
    try {
      const html = await fetchText(
        `https://optioncharts.io/async/options_ticker_overview_live?ticker=${encodeURIComponent(symbol)}`,
        3
      );
      const ivRank = stat(html, 'IV Rank');
      const ivPercentile = stat(html, 'IV Percentile');
      const iv = stat(html, 'Implied Volatility (30d)');
      // The first "Put-Call Ratio" block on the overview is the open-interest ratio.
      const putCall = ratioStat(html, 'Put-Call Ratio');
      if (ivRank === null || ivPercentile === null || iv === null) continue;
      return { ...row, fetchSymbol: symbol, iv, ivRank, ivPercentile, putCall };
    } catch {
      // Try the next spelling (e.g. BRK-B vs BRK.B).
    }
  }
  return null;
}

async function fetchPe(row, attempts = 4) {
  try {
    const html = await fetchText(
      `https://optioncharts.io/async/options_ticker_info?ticker=${encodeURIComponent(row.fetchSymbol || optionChartsSymbol(row.symbol))}`,
      attempts
    );
    return peFromInfo(html);
  } catch {
    return null;
  }
}

async function fillMissingPe(rows, currentValues) {
  const missing = [];
  for (let index = 0; index < rows.length; index += 1) {
    if (currentValues[index] === null) missing.push(index);
  }
  if (!missing.length) return;
  console.log(`[options] retrying P/E for ${missing.length} names`);
  await mapLimit(missing, 2, async (index) => {
    await sleep(350);
    currentValues[index] = await fetchPe(rows[index], 4);
  });
}

async function updateExisting() {
  const source = JSON.parse(await readFile(OUT, 'utf8'));
  const existing = Array.isArray(source.items) ? source.items : [];
  if (!existing.length) throw new Error('No existing options rows to update');
  const rows = existing.slice(0, HAS_LIMIT ? LIMIT : existing.length);
  console.log(`[options] update mode: ${rows.length} existing rows`);

  let overviewOk = 0;
  const refreshed = await mapLimit(rows, 2, async (row) => {
    await sleep(250);
    const next = await fetchOverview(row);
    if (!next) return { ...row };
    overviewOk += 1;
    if (overviewOk % 100 === 0) console.log(`[options] update: ${overviewOk}/${rows.length} refreshed`);
    return {
      ...row,
      fetchSymbol: next.fetchSymbol,
      ivRank: next.ivRank,
      ivPercentile: next.ivPercentile,
      iv: next.iv,
      putCall: next.putCall ?? row.putCall ?? null,
    };
  });
  if (overviewOk < Math.ceil(rows.length * 0.8)) {
    throw new Error(`Only ${overviewOk}/${rows.length} existing rows refreshed; source unavailable or rate-limited`);
  }

  console.log(`[options] updating P/E for ${refreshed.length} names`);
  const peValues = await mapLimit(refreshed, 2, async (row) => {
    await sleep(250);
    return fetchPe(row, 3);
  });

  const items = refreshed.map((row, index) => ({
    ...row,
    peTtm: peValues[index] ?? row.peTtm ?? null,
  }));
  items.sort((a, b) => b.ivPercentile - a.ivPercentile || b.ivRank - a.ivRank || b.marketCap - a.marketCap);
  items.forEach((item, index) => {
    item.rank = index + 1;
  });

  source.items = items;
  source.generatedAt = new Date().toISOString();
  source.universe = source.universe || {};
  source.universe.ranking = '52-week IV percentile, descending';
  source.universe.metrics = {
    ...(source.universe.metrics || {}),
    ivRank: 'OptionCharts 1-year IV rank (30-day IV vs 1-year range)',
    iv: 'OptionCharts 30-day implied volatility (%)',
    ivPercentile: 'OptionCharts 52-week IV percentile',
    putCall: 'OptionCharts Put/Call open interest ratio',
    peTtm: 'OptionCharts Price-Earnings Ratio (TTM)',
  };
  await writeFile(OUT, `${JSON.stringify(source, null, 2)}\n`);
  console.log(`[options] wrote ${items.length} rows to ${OUT}; overview refreshed ${overviewOk}/${rows.length}`);
}

async function main() {
  if (UPDATE_EXISTING) {
    await updateExisting();
    return;
  }
  console.log('[options] loading market-cap universe');
  const [globalRows, usRows] = await Promise.all([
    fetchCompanyList('https://companiesmarketcap.com/?download=csv', 1000),
    fetchCompanyList('https://companiesmarketcap.com/usa/largest-companies-in-the-usa-by-market-cap/?download=csv', 3000),
  ]);

  const seen = new Set();
  const globalCandidates = globalRows.filter((row) => {
    const key = row.symbol.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const usCandidates = usRows.filter((row) => {
    const key = row.symbol.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  console.log(`[options] global=${globalCandidates.length} us-fallback=${usCandidates.length}`);

  const selected = [];

  const collect = async (candidates, label) => {
    let cursor = 0;
    while (cursor < candidates.length && selected.length < (HAS_LIMIT ? LIMIT : 1000)) {
      const batch = candidates.slice(cursor, cursor + 24);
      cursor += batch.length;
      const results = await mapLimit(batch, 4, fetchOverview);
      for (const row of results) {
        if (row) {
          selected.push(row);
          if (selected.length >= (HAS_LIMIT ? LIMIT : 1000)) break;
        }
      }
      console.log(`[options] ${label}: ${selected.length} optionable`);
      await sleep(250);
    }
  };

  await collect(globalCandidates, 'global');
  if (selected.length < (HAS_LIMIT ? LIMIT : 1000)) await collect(usCandidates, 'us-fill');

  if (selected.length < (HAS_LIMIT ? LIMIT : 1000)) {
    throw new Error(`Only ${selected.length} optionable companies found; expected ${LIMIT}`);
  }

  const target = HAS_LIMIT ? LIMIT : 1000;
  const finalRows = selected.slice(0, target);
  console.log(`[options] fetching P/E for ${finalRows.length} names`);
  const peValues = await mapLimit(finalRows, 3, (row) => fetchPe(row, 3));
  await fillMissingPe(finalRows, peValues);

  const items = finalRows.map((row, index) => ({
    rank: 0,
    symbol: row.symbol,
    name: row.name,
    country: row.country,
    marketCap: row.marketCap,
    marketCapRank: row.marketCapRank,
    ivRank: row.ivRank,
    ivPercentile: row.ivPercentile,
    iv: row.iv,
    putCall: row.putCall ?? null,
    peTtm: peValues[index],
  }));

  // Default order: 52-week IV percentile descending, then IV rank and size.
  items.sort((a, b) => b.ivPercentile - a.ivPercentile || b.ivRank - a.ivRank || b.marketCap - a.marketCap);
  items.forEach((item, index) => {
    item.rank = index + 1;
  });

  const payload = {
    generatedAt: new Date().toISOString(),
    universe: {
      requested: 1000,
      actual: items.length,
      source: 'CompaniesMarketCap market caps; largest global names first, then largest US optionable names',
      optionsCoverage: 'US-listed options via OptionCharts',
      ranking: '52-week IV percentile, descending',
      metrics: {
        ivRank: 'OptionCharts 1-year IV rank (30-day IV vs 1-year range)',
        iv: 'OptionCharts 30-day implied volatility (%)',
        ivPercentile: 'OptionCharts 52-week IV percentile',
        putCall: 'OptionCharts Put/Call open interest ratio',
        peTtm: 'OptionCharts Price-Earnings Ratio (TTM)',
      },
    },
    items,
  };

  await writeFile(OUT, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`[options] wrote ${items.length} rows to ${OUT}`);
}

main().catch((error) => {
  console.error('[options] refresh failed:', error.message);
  process.exit(1);
});
