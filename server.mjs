#!/usr/bin/env node
/**
 * TAPE backend
 * ------------
 * Zero-dependency Node 20+ server for the TAPE financial dashboard.
 *
 *   GET /api/market   Global indexes, FX, crypto and futures via Yahoo Finance
 *   GET /api/news     server-side RSS/news scan (companies | sentiment | world)
 *   GET /api/search   US ticker / company lookup (NASDAQ Trader directory)
 *   GET /api/health   liveness probe
 *   GET /*            static files from ./public with clean page routes
 *
 * No API keys are required and no third-party packages are used.
 * Set DEMO=1 to run entirely on realistic sample data (also works offline).
 */

import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  TOP_COMPANIES,
  detectCompanies,
  findCompany,
  getCompanyByTicker,
  shortCompanyName,
  sectorForTicker,
} from './lib/companies.mjs';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number.parseInt(process.env.PORT || '3000', 10) || 3000;
const DEMO = /^(1|true|yes|on)$/i.test(String(process.env.DEMO || '').trim());

const MARKET_TTL = 45 * 1000;
const MARKET_STALE_TTL = 6 * 60 * 60 * 1000;
const NEWS_TTL = 3 * 60 * 1000;
const NEWS_STALE_TTL = 6 * 60 * 60 * 1000;
const DIRECTORY_TTL = 12 * 60 * 60 * 1000;
const DIRECTORY_RETRY = 5 * 60 * 1000;
const SOURCE_TIMEOUT = 9000;
const MARKET_TIMEOUT = 8000;
const MAX_FEED_BYTES = 2_000_000;
const DEFAULT_LIMIT = 18;
const MAX_LIMIT = 30;
const MAX_QUERY_LENGTH = 80;
const CACHE_KEY_CAP = 250;

const USER_AGENT =
  'Mozilla/5.0 (compatible; TAPE/1.0; +https://example.com/tape) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const INDEX_GROUPS = Object.freeze([
  {
    id: 'us',
    label: 'United States',
    kicker: 'US benchmarks',
    items: [
      { symbol: '^GSPC', name: 'S&P 500', code: 'SPX', region: 'United States', decimals: 2 },
      { symbol: '^IXIC', name: 'Nasdaq Composite', code: 'COMP', region: 'United States', decimals: 2 },
      { symbol: '^DJI', name: 'Dow Jones Industrial Average', code: 'DJI', region: 'United States', decimals: 2 },
      { symbol: '^RUT', name: 'Russell 2000', code: 'RUT', region: 'United States', decimals: 2 },
      { symbol: '^VIX', name: 'VIX', code: 'VIX', region: 'United States', decimals: 2, excludeFromBreadth: true },
    ],
  },
  {
    id: 'global',
    label: 'Global',
    kicker: 'MSCI benchmarks',
    items: [
      { symbol: '^990100-USD-STRD', name: 'MSCI World', code: 'MSCIW', region: 'Global', decimals: 2 },
      { symbol: '^892400-USD-STRD', name: 'MSCI ACWI', code: 'ACWI', region: 'Global', decimals: 2 },
    ],
  },
  {
    id: 'netherlands',
    label: 'Netherlands',
    kicker: 'Dutch benchmark',
    items: [
      { symbol: '^AEX', name: 'AEX', code: 'AEX', region: 'Netherlands', decimals: 2 },
    ],
  },
  {
    id: 'europe',
    label: 'Europe',
    kicker: 'European benchmarks',
    items: [
      { symbol: '^FTSE', name: 'FTSE 100', code: 'FTSE', region: 'United Kingdom', decimals: 2 },
      { symbol: '^GDAXI', name: 'DAX', code: 'DAX', region: 'Germany', decimals: 2 },
      { symbol: '^FCHI', name: 'CAC 40', code: 'CAC', region: 'France', decimals: 2 },
      { symbol: '^STOXX50E', name: 'Euro Stoxx 50', code: 'SX5E', region: 'Eurozone', decimals: 2 },
    ],
  },
  {
    id: 'asia',
    label: 'Asia-Pacific',
    kicker: 'Asia-Pacific benchmarks',
    items: [
      { symbol: '^N225', name: 'Nikkei 225', code: 'N225', region: 'Japan', decimals: 2 },
      { symbol: '^HSI', name: 'Hang Seng', code: 'HSI', region: 'Hong Kong', decimals: 2 },
      { symbol: '000001.SS', name: 'Shanghai Composite', code: 'SSE', region: 'China', decimals: 2 },
      { symbol: '^AXJO', name: 'S&P/ASX 200', code: 'ASX', region: 'Australia', decimals: 2 },
      { symbol: '^BSESN', name: 'S&P BSE Sensex', code: 'SENSEX', region: 'India', decimals: 2 },
    ],
  },
  {
    id: 'americas',
    label: 'Americas',
    kicker: 'Americas benchmarks',
    items: [
      { symbol: '^GSPTSE', name: 'S&P/TSX Composite', code: 'TSX', region: 'Canada', decimals: 2 },
      { symbol: '^BVSP', name: 'Bovespa', code: 'IBOV', region: 'Brazil', decimals: 2 },
    ],
  },
]);

const CROSS_ASSET = Object.freeze([
  {
    id: 'currencies',
    label: 'Currencies',
    kicker: 'FX',
    items: [
      { symbol: 'DX-Y.NYB', name: 'US dollar index', code: 'DXY', decimals: 2 },
      { symbol: 'EURUSD=X', name: 'Euro / US dollar', code: 'EUR/USD', decimals: 4 },
      { symbol: 'JPY=X', name: 'US dollar / Japanese yen', code: 'USD/JPY', decimals: 2 },
      { symbol: 'GBPUSD=X', name: 'British pound / US dollar', code: 'GBP/USD', decimals: 4 },
      { symbol: 'CHF=X', name: 'US dollar / Swiss franc', code: 'USD/CHF', decimals: 4 },
      { symbol: 'AUDUSD=X', name: 'Australian dollar / US dollar', code: 'AUD/USD', decimals: 4 },
      { symbol: 'CAD=X', name: 'US dollar / Canadian dollar', code: 'USD/CAD', decimals: 4 },
      { symbol: 'CNY=X', name: 'US dollar / yuan (RMB)', code: 'USD/CNY', decimals: 4 },
    ],
  },
  {
    id: 'crypto',
    label: 'Crypto',
    kicker: 'Digital assets',
    items: [
      { symbol: 'BTC-USD', name: 'Bitcoin', code: 'BTC', decimals: 2, pricePrefix: '$' },
      { symbol: 'ETH-USD', name: 'Ethereum', code: 'ETH', decimals: 2, pricePrefix: '$' },
      { symbol: 'SOL-USD', name: 'Solana', code: 'SOL', decimals: 2, pricePrefix: '$' },
      { symbol: 'XRP-USD', name: 'XRP', code: 'XRP', decimals: 4, pricePrefix: '$' },
      { symbol: 'BNB-USD', name: 'BNB', code: 'BNB', decimals: 2, pricePrefix: '$' },
      { symbol: 'DOGE-USD', name: 'Dogecoin', code: 'DOGE', decimals: 4, pricePrefix: '$' },
      { symbol: 'ADA-USD', name: 'Cardano', code: 'ADA', decimals: 4, pricePrefix: '$' },
    ],
  },
  {
    id: 'futures',
    label: 'Futures',
    kicker: 'Equity & rates',
    items: [
      { symbol: 'ES=F', name: 'S&P 500 futures', code: 'ES', decimals: 2 },
      { symbol: 'NQ=F', name: 'Nasdaq 100 futures', code: 'NQ', decimals: 2 },
      { symbol: 'YM=F', name: 'Dow futures', code: 'YM', decimals: 2 },
      { symbol: 'RTY=F', name: 'Russell 2000 futures', code: 'RTY', decimals: 2 },
      { symbol: 'ZN=F', name: '10-year T-note', code: 'ZN', decimals: 3 },
      { symbol: 'ZB=F', name: '30-year T-bond', code: 'ZB', decimals: 3 },
      { symbol: 'VX=F', name: 'VIX futures', code: 'VX', decimals: 2 },
    ],
  },
  {
    id: 'commodities',
    label: 'Commodities',
    kicker: 'Energy, metals & grains',
    items: [
      { symbol: 'CL=F', name: 'WTI crude oil', code: 'CL', decimals: 2, pricePrefix: '$' },
      { symbol: 'BZ=F', name: 'Brent crude oil', code: 'BZ', decimals: 2, pricePrefix: '$' },
      { symbol: 'NG=F', name: 'Natural gas', code: 'NG', decimals: 3, pricePrefix: '$' },
      { symbol: 'GC=F', name: 'Gold', code: 'GC', decimals: 2, pricePrefix: '$' },
      { symbol: 'SI=F', name: 'Silver', code: 'SI', decimals: 2, pricePrefix: '$' },
      { symbol: 'HG=F', name: 'Copper', code: 'HG', decimals: 3, pricePrefix: '$' },
      { symbol: 'ZC=F', name: 'Corn', code: 'ZC', decimals: 2, pricePrefix: '¢' },
      { symbol: 'TIO=F', name: 'Iron ore', code: 'TIO', decimals: 2, pricePrefix: '$' },
      { symbol: 'ZS=F', name: 'Soybeans', code: 'ZS', decimals: 2, pricePrefix: '¢' },
      { symbol: 'KC=F', name: 'Coffee', code: 'KC', decimals: 2, pricePrefix: '¢' },
    ],
  },
]);

const INDEX_ITEMS = Object.freeze(
  INDEX_GROUPS.flatMap((group) =>
    group.items.map((item) => ({ ...item, kind: 'index', group: group.id, groupLabel: group.label })),
  ),
);

const CROSS_ITEMS = Object.freeze(
  CROSS_ASSET.flatMap((group) =>
    group.items.map((item) => ({ ...item, kind: group.id, group: group.id, groupLabel: group.label })),
  ),
);

const MARKET_ITEMS = Object.freeze([...INDEX_ITEMS, ...CROSS_ITEMS]);

const RATE_DEFS = Object.freeze([
  { symbol: 'US2Y', group: 'us', name: 'US 2-year Treasury', code: '2Y', country: 'United States', fred: 'DGS2', decimals: 3 },
  { symbol: 'US10Y', group: 'us', name: 'US 10-year Treasury', code: '10Y', country: 'United States', fred: 'DGS10', decimals: 3 },
  { symbol: 'US30Y', group: 'us', name: 'US 30-year Treasury', code: '30Y', country: 'United States', fred: 'DGS30', decimals: 3 },
  { symbol: 'GB10Y', group: 'sovereign', name: 'UK 10-year gilt', code: 'UK 10Y', country: 'United Kingdom', fred: 'IRLTLT01GBM156N', decimals: 3 },
  { symbol: 'JP10Y', group: 'sovereign', name: 'Japan 10-year JGB', code: 'JP 10Y', country: 'Japan', fred: 'IRLTLT01JPM156N', decimals: 3 },
  { symbol: 'FR10Y', group: 'sovereign', name: 'France 10-year OAT', code: 'FR 10Y', country: 'France', fred: 'IRLTLT01FRM156N', decimals: 3 },
  { symbol: 'DE10Y', group: 'sovereign', name: 'Germany 10-year Bund', code: 'DE 10Y', country: 'Germany', fred: 'IRLTLT01DEM156N', decimals: 3 },
  { symbol: 'AU10Y', group: 'sovereign', name: 'Australia 10-year bond', code: 'AU 10Y', country: 'Australia', fred: 'IRLTLT01AUM156N', decimals: 3 },
]);

const CORPORATE_BOND_DEFS = Object.freeze([
  { symbol: 'VCSH', group: 'us', name: 'US corporate 1-5 yr (SEC yield)', code: 'CORP 1-5Y', country: 'United States', decimals: 2 },
  { symbol: 'VCIT', group: 'us', name: 'US corporate 5-10 yr (SEC yield)', code: 'CORP 5-10Y', country: 'United States', decimals: 2 },
  { symbol: 'VCLT', group: 'us', name: 'US corporate 10+ yr (SEC yield)', code: 'CORP 10Y+', country: 'United States', decimals: 2 },
]);

const SOFR_DEF = Object.freeze({
  symbol: 'SOFR',
  group: 'us',
  name: 'US overnight rate (SOFR)',
  code: 'SOFR',
  country: 'United States',
  fred: 'SOFR',
  decimals: 2,
});

const CATEGORIES = new Set(['companies', 'sentiment', 'world']);
const DEMO_WARNING =
  'Demo mode (DEMO=1) is enabled: every headline and price below is sample data, not live information.';

const SECURITY_HEADERS = Object.freeze({
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'SAMEORIGIN',
});

const CORS_HEADERS = Object.freeze({
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  'access-control-allow-headers': 'Content-Type',
  'access-control-max-age': '86400',
});

// ---------------------------------------------------------------------------
// Generic helpers
// ---------------------------------------------------------------------------

const now = () => Date.now();
const isoNow = () => new Date().toISOString();

function isoSeconds(seconds) {
  if (!Number.isFinite(seconds)) return null;
  const ms = seconds * 1000;
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function shortError(error) {
  if (!error) return 'unknown error';
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'timed out';
  const message = String(error.message || error).replace(/\s+/g, ' ').trim();
  return message.length > 140 ? `${message.slice(0, 137)}...` : message;
}

function sanitizeQuery(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_QUERY_LENGTH);
}

function parseLimit(value) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_LIMIT;
  return Math.min(parsed, MAX_LIMIT);
}

function itemId(url, title) {
  return createHash('sha1').update(`${url}\n${title}`).digest('hex').slice(0, 16);
}

function normalizeWords(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenize(value) {
  return normalizeWords(value)
    .split(' ')
    .filter((token) => token.length > 2);
}

class HttpError extends Error {
  constructor(status, message, detail) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    if (detail) this.detail = detail;
  }
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function sendJson(res, status, payload, head = false, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  const buffer = Buffer.from(body, 'utf8');
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'content-type': 'application/json; charset=utf-8',
    'content-length': buffer.length,
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  if (head) res.end();
  else res.end(buffer);
}

function sendHtml(res, status, html, head = false, cacheControl = 'no-cache') {
  const buffer = Buffer.from(html, 'utf8');
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'content-type': 'text/html; charset=utf-8',
    'content-length': buffer.length,
    'cache-control': cacheControl,
  });
  if (head) res.end();
  else res.end(buffer);
}

function notFoundPage() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found - TAPE</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0b0e14; color: #e7ecf3;
         font: 16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; }
  main { max-width: 34rem; padding: 2rem; }
  h1 { margin: 0 0 .5rem; font-size: 3rem; letter-spacing: -.04em; }
  p { color: #9aa7b8; }
  a { color: #7cc4ff; }
</style>
</head>
<body>
<main>
  <h1>404</h1>
  <p>We could not find that page. It may have moved, or the link may be wrong.</p>
  <p><a href="/">Back to the TAPE dashboard</a></p>
</main>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Text / feed parsing (no dependencies)
// ---------------------------------------------------------------------------

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ensp: ' ', emsp: ' ', thinsp: ' ', ndash: '\u2013', mdash: '\u2014', horbar: '\u2015',
  hellip: '\u2026', bull: '\u2022', middot: '\u00b7', copy: '\u00a9', reg: '\u00ae', trade: '\u2122',
  lsquo: '\u2018', rsquo: '\u2019', sbquo: '\u201a', ldquo: '\u201c', rdquo: '\u201d', bdquo: '\u201e',
  laquo: '\u00ab', raquo: '\u00bb', lsaquo: '\u2039', rsaquo: '\u203a',
  deg: '\u00b0', plusmn: '\u00b1', times: '\u00d7', divide: '\u00f7',
  frac12: '\u00bd', frac14: '\u00bc', frac34: '\u00be', sup2: '\u00b2', sup3: '\u00b3',
  micro: '\u00b5', para: '\u00b6', sect: '\u00a7', dagger: '\u2020', permil: '\u2030',
  euro: '\u20ac', pound: '\u00a3', yen: '\u00a5', cent: '\u00a2', curren: '\u00a4',
  larr: '\u2190', uarr: '\u2191', rarr: '\u2192', darr: '\u2193', harr: '\u2194',
  alpha: '\u03b1', beta: '\u03b2', gamma: '\u03b3', delta: '\u03b4', epsilon: '\u03b5',
  theta: '\u03b8', lambda: '\u03bb', mu: '\u03bc', pi: '\u03c0', rho: '\u03c1',
  sigma: '\u03c3', tau: '\u03c4', phi: '\u03c6', psi: '\u03c8', omega: '\u03c9',
  Omega: '\u03a9', eacute: '\u00e9', egrave: '\u00e8', aacute: '\u00e1', agrave: '\u00e0',
  ccedil: '\u00e7', uuml: '\u00fc', ouml: '\u00f6', auml: '\u00e4', iuml: '\u00ef',
  Eacute: '\u00c9', Uuml: '\u00dc', Ouml: '\u00d6', Auml: '\u00c4',
  Ntilde: '\u00d1', ntilde: '\u00f1', szlig: '\u00df', aelig: '\u00e6', oslash: '\u00f8', aring: '\u00e5',
};

function decodeEntities(input) {
  if (!input) return '';
  return String(input)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(x?)([0-9a-fA-F]+);/g, (match, hex, digits) => {
      const code = Number.parseInt(digits, hex ? 16 : 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    })
    .replace(/&([a-zA-Z][a-zA-Z0-9]{1,31});/g, (match, name) => {
      if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name)) return NAMED_ENTITIES[name];
      const lower = name.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)) return NAMED_ENTITIES[lower];
      return match;
    });
}

function stripHtml(value) {
  return String(value || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanText(value) {
  if (!value) return '';
  const decoded = decodeEntities(String(value));
  const stripped = stripHtml(decoded);
  return decodeEntities(stripped).replace(/\s+/g, ' ').trim();
}

function firstTag(block, names) {
  for (const name of names) {
    const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i');
    const match = block.match(re);
    if (match && match[1].trim()) return match[1];
  }
  return '';
}

function extractLink(block) {
  const links = [];
  const re = /<link\b([^>]*?)(?:\/>|>([\s\S]*?)<\/link>)/gi;
  let match;
  while ((match = re.exec(block)) !== null) {
    const attrs = match[1] || '';
    const text = cleanText(match[2] || '');
    const hrefMatch = attrs.match(/href\s*=\s*["']([^"']*)["']/i);
    const href = hrefMatch ? decodeEntities(hrefMatch[1]).trim() : text;
    if (!href) continue;
    const relMatch = attrs.match(/rel\s*=\s*["']([^"']*)["']/i);
    links.push({ href, rel: (relMatch ? relMatch[1] : 'alternate').toLowerCase() });
  }
  const alternate = links.find((link) => link.rel === 'alternate');
  return (alternate || links[0] || {}).href || '';
}

function parseRssItems(xml) {
  const items = [];
  if (!xml) return items;
  const re = /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match;
  while ((match = re.exec(xml)) !== null) {
    const block = match[2];
    const title = firstTag(block, ['title']);
    if (!title) continue;
    const link = extractLink(block);
    if (!link) continue;
    const description = firstTag(block, ['description', 'summary', 'content:encoded', 'content']);
    const published = firstTag(block, ['pubDate', 'published', 'updated', 'dc:date', 'date']);
    const source = firstTag(block, ['News:Source', 'source', 'dc:creator']);
    items.push({ title, link, description, published, source });
  }
  return items;
}

function parseYahooSearch(jsonText) {
  const data = JSON.parse(jsonText);
  const news = Array.isArray(data && data.news) ? data.news : [];
  return news
    .map((entry) => {
      if (!entry || !entry.title || !entry.link) return null;
      return {
        title: entry.title,
        link: entry.link,
        description: entry.summary || entry.description || '',
        published: entry.providerPublishTime ? new Date(entry.providerPublishTime * 1000).toISOString() : '',
        source: entry.publisher || '',
      };
    })
    .filter(Boolean);
}

function absolutizeUrl(value, base) {
  if (!value) return null;
  try {
    const url = new URL(decodeEntities(String(value)).trim(), base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

function toIsoDate(value) {
  if (!value) return null;
  const text = cleanText(value);
  if (!text) return null;
  const timestamp = Date.parse(text);
  if (!Number.isFinite(timestamp)) return null;
  if (timestamp > now() + 2 * 24 * 60 * 60 * 1000) return null;
  return new Date(timestamp).toISOString();
}

// ---------------------------------------------------------------------------
// Publishers & summaries
// ---------------------------------------------------------------------------

const KNOWN_PUBLISHERS = new Set(
  [
    'reuters', 'bloomberg', 'cnbc', 'marketwatch', 'the wall street journal', 'wall street journal', 'wsj',
    'financial times', 'associated press', 'ap', "barron's", 'barrons', 'forbes', 'fortune',
    'business insider', 'yahoo finance', 'investopedia', 'the motley fool', 'motley fool', 'benzinga',
    'seeking alpha', 'investor\'s business daily', 'investors business daily', 'cnn', 'bbc', 'bbc news',
    'npr', 'al jazeera', 'the guardian', 'new york times', 'the new york times', 'washington post',
    'axios', 'politico', 'the hill', 'techcrunch', 'the verge', 'engadget', 'ars technica',
    'pr newswire', 'globenewswire', 'business wire', 'dow jones', 'fox business', 'morningstar',
    'zacks', 'tipranks', 'nikkei asia', 'the economist', 'the information', 'semafor', 'quartz',
  ].map((value) => value.toLowerCase()),
);

const HOST_PUBLISHERS = {
  'finance.yahoo.com': 'Yahoo Finance',
  'cnbc.com': 'CNBC',
  'marketwatch.com': 'MarketWatch',
  'prnewswire.com': 'PR Newswire',
  'federalreserve.gov': 'Federal Reserve',
  'ecb.europa.eu': 'ECB',
  'bbc.co.uk': 'BBC News',
  'bbc.com': 'BBC News',
  'npr.org': 'NPR',
  'aljazeera.com': 'Al Jazeera',
  'reuters.com': 'Reuters',
  'bloomberg.com': 'Bloomberg',
  'wsj.com': 'The Wall Street Journal',
  'ft.com': 'Financial Times',
  'apnews.com': 'Associated Press',
  'nytimes.com': 'The New York Times',
  'cnn.com': 'CNN',
  'theguardian.com': 'The Guardian',
  'forbes.com': 'Forbes',
  'barrons.com': "Barron's",
  'investors.com': "Investor's Business Daily",
  'benzinga.com': 'Benzinga',
  'seekingalpha.com': 'Seeking Alpha',
  'businesswire.com': 'Business Wire',
  'globenewswire.com': 'GlobeNewswire',
  'techcrunch.com': 'TechCrunch',
  'theverge.com': 'The Verge',
  'axios.com': 'Axios',
  'politico.com': 'Politico',
  'thehill.com': 'The Hill',
};

function publisherFromUrl(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
    return HOST_PUBLISHERS[host] || host;
  } catch {
    return '';
  }
}

function samePublisher(a, b) {
  const normalize = (value) =>
    String(value || '')
      .toLowerCase()
      .replace(/^the\s+/, '')
      .replace(/[^a-z0-9]+/g, '')
      .trim();
  const left = normalize(a);
  const right = normalize(b);
  if (!left || !right) return false;
  return left === right || left.includes(right) || right.includes(left);
}

function processTitle(rawTitle, sourceHint) {
  let title = cleanText(rawTitle);
  let publisher = sourceHint ? cleanText(sourceHint) : '';

  const suffixMatch = title.match(/^(.*\S)\s+[-\u2013\u2014|]\s+([^-\u2013\u2014|]{2,60})$/);
  if (suffixMatch) {
    const prefix = suffixMatch[1].trim();
    const suffix = suffixMatch[2].trim();
    if (publisher && samePublisher(suffix, publisher)) {
      title = prefix;
    } else if (KNOWN_PUBLISHERS.has(suffix.toLowerCase())) {
      title = prefix;
      if (!publisher) publisher = suffix;
    }
  }

  return { title, publisher };
}

const BOILERPLATE_PATTERNS = [
  /\bread\s+(?:more|the\s+full\s+(?:story|article))\b[^.!?]*[.!?]?/gi,
  /\bcontinue\s+reading\b[^.!?]*[.!?]?/gi,
  /\b(?:click|tap)\s+here\b[^.!?]*[.!?]?/gi,
  /\bsubscribe\s+(?:now|today|to|for)\b[^.!?]*[.!?]?/gi,
  /\bsign\s+up\b[^.!?]*[.!?]?/gi,
  /\bwatch\s+(?:the\s+)?(?:video|now)\b[^.!?]*[.!?]?/gi,
  /\bfull\s+(?:story|article)\b[^.!?]*[.!?]?/gi,
  /\badvertisement\b/gi,
  /\bskip\s+to\s+(?:main\s+)?content\b/gi,
  /\ball\s+rights\s+reserved\.?/gi,
];

const SUMMARY_MAX = 240;

function splitSentences(text) {
  return String(text || '')
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function truncateSummary(text) {
  if (text.length <= SUMMARY_MAX) return text;
  const slice = text.slice(0, SUMMARY_MAX);
  const complete = slice.match(/^([\s\S]*[.!?])(?:\s|$)/);
  if (complete && complete[1].length >= 80) return complete[1].trim();
  const cut = slice.replace(/\s+\S*$/, '').trim().replace(/[,;:]+$/, '');
  return `${cut}\u2026`;
}

function limitSummary(text) {
  const sentences = splitSentences(text);
  let output = '';
  for (let i = 0; i < sentences.length && i < 2; i += 1) {
    const sentence = sentences[i];
    if (!sentence) continue;
    if (output && `${output} ${sentence}`.length > SUMMARY_MAX) break;
    output = output ? `${output} ${sentence}` : sentence;
    if (output.length >= SUMMARY_MAX) break;
  }
  return truncateSummary(output || text);
}

function summarize(description, title, source) {
  let text = cleanText(description);
  if (!text) return '';

  for (const pattern of BOILERPLATE_PATTERNS) text = text.replace(pattern, ' ');
  text = text.replace(/\s+/g, ' ').trim();

  if (source) {
    const withoutSource = new RegExp(`\\s*[-\u2013\u2014|:]\\s*${escapeRegex(source)}\\s*$`, 'i');
    text = text.replace(withoutSource, '').trim();
  }

  const titleLower = title.toLowerCase();
  if (text.toLowerCase().startsWith(titleLower)) {
    text = text.slice(title.length).replace(/^[\s:\-\u2013\u2014|]+/, '');
  }
  if (title.length >= 25) {
    const index = text.toLowerCase().indexOf(titleLower);
    if (index >= 0) {
      text = `${text.slice(0, index)} ${text.slice(index + title.length)}`.replace(/\s+/g, ' ').trim();
    }
  }

  const titleTokens = new Set(tokenize(title));
  if (titleTokens.size >= 4) {
    const kept = splitSentences(text).filter((sentence) => {
      const tokens = tokenize(sentence);
      if (!tokens.length) return false;
      const overlap = tokens.filter((token) => titleTokens.has(token)).length / tokens.length;
      return overlap < 0.75;
    });
    if (kept.length) text = kept.join(' ');
  }

  text = text.replace(/^[\s\-:\u2013\u2014|.,]+/, '').trim();
  const normalized = normalizeWords(text);
  const normalizedTitle = normalizeWords(title);
  if (!text || text.length < 25 || normalized === normalizedTitle || normalizedTitle.includes(normalized)) {
    return '';
  }

  return limitSummary(text);
}

// ---------------------------------------------------------------------------
// Topic tags
// ---------------------------------------------------------------------------

function keywordMatcher(keyword) {
  const pattern = keyword.trim().split(/\s+/).map(escapeRegex).join('\\s+');
  return new RegExp(`(?<![a-z0-9])${pattern}(?![a-z0-9])`, 'i');
}

function defs(list) {
  return list.map(([tag, keywords]) => ({
    tag,
    res: keywords.map(keywordMatcher),
  }));
}

const MACRO_TAGS = defs([
  ['Fed & rates', [
    'fed', 'federal reserve', 'fomc', 'powell', 'ecb', 'lagarde', 'bank of england', 'central bank',
    'central banks', 'interest rate', 'interest rates', 'rate cut', 'rate cuts', 'rate hike', 'rate hikes',
    'monetary policy', 'treasury', 'treasuries', 'yield', 'yields', 'bond', 'bonds', 'quantitative easing',
  ]],
  ['Banks', [
    'bank', 'banks', 'banking', 'banker', 'bankers', 'lender', 'lenders', 'lending', 'credit',
    'loan', 'loans', 'mortgage', 'mortgages', 'deposit', 'deposits', 'fdic', 'regional bank', 'regional banks',
  ]],
  ['Inflation', [
    'inflation', 'inflationary', 'cpi', 'consumer price index', 'pce', 'deflation', 'disinflation',
    'price pressures', 'cost of living', 'producer prices',
  ]],
  ['Government', [
    'government', 'governments', 'congress', 'senate', 'white house', 'fiscal', 'deficit',
    'debt ceiling', 'national debt', 'budget', 'tax', 'taxes', 'regulator', 'regulators',
    'regulation', 'regulations', 'antitrust', 'legislation', 'lawmakers', 'policymakers', 'shutdown',
  ]],
  ['Labor', [
    'jobs', 'job', 'payrolls', 'payroll', 'unemployment', 'jobless', 'labor market', 'labour market',
    'labor', 'wages', 'wage growth', 'employment', 'hiring', 'workforce',
  ]],
  ['Energy', [
    'oil', 'crude', 'opec', 'natural gas', 'gasoline', 'energy', 'pipeline', 'lng', 'electricity',
    'power grid', 'renewable', 'renewables', 'solar', 'wind power', 'uranium',
  ]],
]);

const WORLD_TAGS = defs([
  ['Geopolitics', [
    'geopolitics', 'geopolitical', 'diplomacy', 'diplomatic', 'sanctions', 'treaty', 'alliance', 'nato',
    'summit', 'united nations', 'security council', 'sovereignty', 'ambassador', 'foreign minister',
    'state visit', 'border', 'borders',
  ]],
  ['Trade', [
    'trade', 'tariff', 'tariffs', 'export', 'exports', 'import', 'imports', 'supply chain',
    'supply chains', 'wto', 'embargo', 'shipping', 'freight', 'customs', 'trade deal', 'trade war',
  ]],
  ['Energy', [
    'oil', 'crude', 'opec', 'natural gas', 'gasoline', 'energy', 'pipeline', 'lng', 'electricity',
    'power grid', 'renewable', 'renewables', 'solar', 'wind power', 'uranium',
  ]],
  ['Elections', [
    'election', 'elections', 'vote', 'votes', 'voters', 'ballot', 'ballots', 'campaign', 'poll', 'polls',
    'referendum', 'parliament', 'coalition', 'prime minister', 'president', 'chancellor', 'government',
    'minister', 'legislation', 'lawmakers',
  ]],
  ['Conflict', [
    'war', 'wars', 'conflict', 'military', 'troops', 'attack', 'attacks', 'airstrike', 'airstrikes',
    'ceasefire', 'truce', 'invasion', 'rebels', 'militants', 'hostage', 'hostages', 'casualties',
    'humanitarian', 'missile', 'missiles', 'drone', 'drones', 'nuclear', 'terror', 'terrorism',
  ]],
]);

function scoreTags(text, definitions) {
  const haystack = ` ${normalizeWords(text).replace(/-/g, ' ')} `;
  const hits = [];
  definitions.forEach((definition, index) => {
    let score = 0;
    for (const re of definition.res) if (re.test(haystack)) score += 1;
    if (score > 0) hits.push({ tag: definition.tag, score, index });
  });
  hits.sort((a, b) => b.score - a.score || a.index - b.index);
  return hits.slice(0, 3).map((hit) => hit.tag);
}

function macroTags(text, via) {
  const tags = scoreTags(text, MACRO_TAGS);
  if (!tags.length && (via === 'Federal Reserve' || via === 'ECB')) return ['Fed & rates'];
  return tags;
}

function worldTags(text) {
  return scoreTags(text, WORLD_TAGS);
}

// ---------------------------------------------------------------------------
// Companies: query resolution and relevance
// ---------------------------------------------------------------------------

const GENERIC_NAME_WORDS = new Set([
  'bank', 'general', 'united', 'american', 'international', 'company', 'group', 'holdings',
  'technology', 'technologies', 'financial', 'capital', 'global', 'first', 'national', 'energy',
  'health', 'systems', 'networks', 'industries', 'motors', 'brands', 'pharmaceuticals', 'sciences',
  'electric', 'resources', 'partners', 'trust', 'realty', 'standard', 'communications',
]);

function stripLegalSuffix(name) {
  return String(name || '')
    .replace(/\b(incorporated|inc|corp|corporation|company|co|ltd|limited|plc|holdings|holding|group|n\.v\.|s\.a\.|a\/s)\b\.?/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s,]+$/, '')
    .trim();
}

function buildTargetTerms(target) {
  const terms = new Set();
  if (target.ticker) {
    const ticker = normalizeWords(target.ticker);
    if (ticker) terms.add(ticker);
  }
  if (target.name) {
    const base = shortCompanyName(target.name);
    if (base.length >= 3) terms.add(base);
    const first = base.split(' ')[0];
    if (first && first.length >= 4 && !GENERIC_NAME_WORDS.has(first)) terms.add(first);
  }
  if (target.q) {
    const query = normalizeWords(target.q);
    if (query.length >= 3) terms.add(query);
  }
  const known =
    (target.ticker && getCompanyByTicker(target.ticker)) || (target.q ? findCompany(target.q) : null);
  if (known) {
    for (const alias of known.aliases || []) {
      const term = normalizeWords(alias);
      if (term.length >= 3) terms.add(term);
    }
  }
  return [...terms].filter(Boolean);
}

function isRelevant(text, terms) {
  const haystack = ` ${normalizeWords(text)} `;
  return terms.some((term) => haystack.includes(` ${term} `));
}


// ---------------------------------------------------------------------------
// News language, asset class and sector classification
// ---------------------------------------------------------------------------

const ENGLISH_STOPWORDS = new Set([
  'the','a','an','and','of','to','in','for','on','with','is','are','was','were','be','been','has','have','had',
  'that','this','it','its','as','at','by','from','or','but','not','will','would','could','should','after','before',
  'over','under','more','most','than','also','into','about','up','down','out','off','amid','while','when','who',
  'what','why','how','said','says','new','first','last','amid','between','through','during','since','against',
  'their','there','these','those','he','she','they','we','you','i','his','her','our','your','if','then','so','no',
]);

const NON_ENGLISH_STOPWORDS = {
  de: new Set([
    'der','die','das','und','mit','für','von','zu','ist','nicht','sich','auf','den','dem','des','ein','eine','einen',
    'einem','einer','werden','wurde','wird','sind','haben','dass','auch','oder','aber','wie','mehr','nach','bei','aus',
    'über','markt','aktie','aktien','unternehmen','gewinn','umsatz','preis','steigt','fällt','schließt','legt','höher',
    'tiefer','börse','boerse','anleger','handel','wirtschaft','zinsen','konzern','ergebnis','prognose','milliarden',
    'prozent','heute','gestern','sitzung','kurse','können','muss','soll','wäre','würde','durch','gegen','seit','zwischen',
  ]),
  fr: new Set([
    'le','la','les','des','du','et','en','est','dans','pour','sur','avec','aux','au','une','un','qui','que','par','plus',
    'son','ses','sont','été','être','entreprise','entreprises','marché','marchés','action','actions','prix','hausse',
    'baisse','résultats','résultat','bénéfice','chiffre','après','avant','entre','sous','vers','cette','ces','leur',
    'leurs','mais','donc','car','nous','vous','ils','elles','progresse','porté','séance','clôture','recule','avance',
    'gagne','perd','bourse','investisseurs','société','societe','fonds','milliards','pourcent','aujourd','hier','reste',
  ]),
  nl: new Set([
    'het','een','van','de','en','dat','die','is','op','te','met','voor','niet','zijn','aan','om','ook','maar','bij','uit',
    'naar','wordt','worden','heeft','hebben','kan','kunnen','markt','markten','aandeel','aandelen','bedrijf','bedrijven',
    'winst','omzet','prijs','prijzen','stijgt','daalt','beurs','beleggers','handel','economie','resultaten','procent',
    'miljoen','miljard','vandaag','gisteren','verder','meer','minder','nieuws','onderzoek','verwachting',
  ]),
  es: new Set([
    'el','la','los','las','del','y','en','que','por','para','con','una','un','es','son','está','están','mercado','acción',
    'acciones','precio','precios','sube','baja','empresa','empresas','resultados','millones','porcentaje','hoy','ayer',
    'también','desde','entre','sobre','según','tras','nuevo','nueva',
  ]),
  it: new Set([
    'il','lo','la','gli','le','di','del','della','delle','e','che','per','con','una','un','è','sono','mercato','azione',
    'azioni','prezzo','prezzi','sale','scende','azienda','aziende','risultati','milioni','percento','oggi','ieri','anche',
    'dopo','prima','tra','sul','sulla','nel','nella','questo','questa',
  ]),
};

function textWords(text) {
  return String(text || '').toLowerCase().match(/[\p{L}]+/gu) || [];
}

function isEnglishNews(text) {
  const words = textWords(text);
  if (!words.length) return true;
  let english = 0;
  const nonEnglish = {};
  for (const word of words) {
    if (ENGLISH_STOPWORDS.has(word)) english += 1;
    for (const [language, stopwords] of Object.entries(NON_ENGLISH_STOPWORDS)) {
      if (stopwords.has(word)) nonEnglish[language] = (nonEnglish[language] || 0) + 1;
    }
  }
  const strongest = Math.max(0, ...Object.values(nonEnglish));
  return !(strongest >= 2 && strongest > english);
}

const ASSET_PATTERNS = Object.freeze({
  crypto: [
    /\bbitcoin\b/gi, /\bbtc\b/gi, /\bethereum\b/gi, /\bether\b/gi, /\bcrypto\b/gi, /\bcryptocurrency\b/gi,
    /\bstablecoin\b/gi, /\bsolana\b/gi, /\bcoinbase\b/gi, /\bbinance\b/gi, /\bdigital asset/gi,
  ],
  commodity: [
    /\boil\b/gi, /\bcrude\b/gi, /\bbrent\b/gi, /\bwti\b/gi, /\bgold\b/gi, /\bsilver\b/gi, /\bcopper\b/gi,
    /\bnatural gas\b/gi, /\bgasoline\b/gi, /\bheating oil\b/gi, /\bwheat\b/gi, /\bcorn\b/gi, /\bsoy(?:bean)?s?\b/gi,
    /\bcoffee\b/gi, /\bcocoa\b/gi, /\bsugar\b/gi, /\biron ore\b/gi, /\blithium\b/gi, /\buranium\b/gi, /\bopec\b/gi,
    /\bcommodit(?:y|ies)\b/gi, /\bfutures\b/gi,
  ],
  fx: [
    /\bforex\b/gi, /\bforeign exchange\b/gi, /\bcurrency\b/gi, /\bcurrencies\b/gi, /\bdollar\b/gi, /\beuro\b/gi,
    /\byen\b/gi, /\bpound\b/gi, /\bsterling\b/gi, /\bfranc\b/gi, /\byuan\b/gi, /\brenminbi\b/gi, /\bpeso\b/gi,
    /\brand\b/gi, /\bexchange rate\b/gi, /\bfx\b/gi,
  ],
  rates: [
    /\btreasury\b/gi, /\btreasuries\b/gi, /\byield\b/gi, /\byields\b/gi, /\bbond\b/gi, /\bbonds\b/gi, /\bfed\b/gi,
    /\bfederal reserve\b/gi, /\bfomc\b/gi, /\binterest rate/gi, /\brate cut/gi, /\brate hike/gi, /\bcentral bank/gi,
    /\becb\b/gi, /\bboe\b/gi, /\bboj\b/gi, /\binflation\b/gi, /\bcpi\b/gi, /\bppi\b/gi,
  ],
  equity: [
    /\bstock\b/gi, /\bstocks\b/gi, /\bshares\b/gi, /\bequity\b/gi, /\bequities\b/gi, /\bearnings\b/gi, /\brevenue\b/gi,
    /\bprofit\b/gi, /\bguidance\b/gi, /\bipo\b/gi, /\bmerger\b/gi, /\bacquisition\b/gi, /\bbuyout\b/gi, /\btakeover\b/gi,
    /\bdividend\b/gi, /\bbuyback\b/gi, /\bticker\b/gi, /\bwall street\b/gi, /\bcompany\b/gi, /\bcompanies\b/gi,
    /\bcorporate\b/gi, /\bceo\b/gi, /\blayoffs?\b/gi, /\bbank\b/gi, /\bbanks\b/gi, /\bbanking\b/gi,
    /\blenders?\b/gi, /\binsurance\b/gi, /\bbroker/gi,
  ],
  macro: [
    /\bgdp\b/gi, /\bunemployment\b/gi, /\bpayrolls?/gi, /\bjobs report/gi, /\brecession\b/gi, /\btrade\b/gi,
    /\btariffs?\b/gi, /\bsanctions?\b/gi, /\belection\b/gi, /\bgovernment\b/gi, /\bfiscal\b/gi, /\bdebt\b/gi,
    /\bdeficit\b/gi, /\bhousing\b/gi, /\bconsumer confidence\b/gi, /\bgeopolitic/gi, /\bconflict\b/gi,
  ],
});

const SECTOR_PATTERNS = Object.freeze({
  Energy: [/\boil\b/gi, /\bcrude\b/gi, /\bopec\b/gi, /\bnatural gas\b/gi, /\bgasoline\b/gi, /\brefiner/gi, /\bpipeline\b/gi, /\blng\b/gi, /\benergy\b/gi],
  Materials: [/\bgold\b/gi, /\bsilver\b/gi, /\bcopper\b/gi, /\biron ore\b/gi, /\bmining\b/gi, /\bsteel\b/gi, /\bchemicals?\b/gi, /\blithium\b/gi, /\bwheat\b/gi, /\bcorn\b/gi, /\bsoy(?:bean)?s?\b/gi, /\bcoffee\b/gi, /\bcommodit(?:y|ies)\b/gi],
  Financials: [/\bbanks?\b/gi, /\bbanking\b/gi, /\blenders?\b/gi, /\binsurance\b/gi, /\bbroker/gi, /\basset manager/gi, /\bcredit\b/gi, /\btreasury\b/gi, /\btreasuries\b/gi, /\byields?\b/gi, /\bfed\b/gi, /\binterest rate/gi, /\bcentral bank/gi],
  Technology: [/\btechnology\b/gi, /\btech\b/gi, /\bsoftware\b/gi, /\bcloud\b/gi, /\bsemiconductor/gi, /\bchips?\b/gi, /\bartificial intelligence\b/gi, /\bai\b/gi, /\bcyber/gi, /\bdata center/gi, /\bsmartphone/gi],
  'Health Care': [/\bhealth\b/gi, /\bhealthcare\b/gi, /\bpharma/gi, /\bdrugs?\b/gi, /\bbiotech\b/gi, /\bvaccine/gi, /\bhospital/gi, /\bfda\b/gi, /\bmedical\b/gi],
  'Consumer Discretionary': [/\bretail\b/gi, /\bconsumer\b/gi, /\bauto\b/gi, /\bairlines?\b/gi, /\btravel\b/gi, /\brestaurant/gi, /\bhotel/gi, /\be-?commerce\b/gi, /\bluxury\b/gi],
  'Consumer Staples': [/\bfood\b/gi, /\bbeverage/gi, /\bgrocery\b/gi, /\bstaples\b/gi, /\btobacco\b/gi, /\bhousehold\b/gi],
  Industrials: [/\bindustrial/gi, /\bmanufacturing\b/gi, /\bfactory/gi, /\bdefense\b/gi, /\baerospace\b/gi, /\bshipping\b/gi, /\bfreight\b/gi, /\brail\b/gi, /\bconstruction\b/gi, /\bmachinery\b/gi],
  Utilities: [/\butilit(?:y|ies)\b/gi, /\belectricity\b/gi, /\bpower grid\b/gi, /\bwater\b/gi, /\brenewable/gi, /\bsolar\b/gi, /\bwind power\b/gi],
  'Real Estate': [/\breal estate\b/gi, /\breit\b/gi, /\bhousing\b/gi, /\bproperty\b/gi, /\bmortgage/gi],
  'Communication Services': [/\bmedia\b/gi, /\btelecom/gi, /\badvertising\b/gi, /\bstreaming\b/gi, /\bsocial media\b/gi, /\bentertainment\b/gi],
  Government: [/\bgovernment\b/gi, /\bcongress\b/gi, /\bsenate\b/gi, /\bwhite house\b/gi, /\bfiscal\b/gi, /\bdeficit\b/gi, /\bbudget\b/gi, /\btax/gi, /\bregulation\b/gi, /\btariffs?\b/gi, /\btrade\b/gi, /\bsanctions?\b/gi, /\belections?\b/gi, /\bgeopolitic/gi],
});

function countPatternMatches(text, patterns) {
  let count = 0;
  for (const pattern of patterns) {
    const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
    const matches = String(text || '').match(new RegExp(pattern.source, flags));
    if (matches) count += matches.length;
  }
  return count;
}

function assetClassForText(text) {
  let best = 'macro';
  let bestScore = 0;
  for (const [assetClass, patterns] of Object.entries(ASSET_PATTERNS)) {
    const score = countPatternMatches(text, patterns);
    if (score > bestScore) {
      best = assetClass;
      bestScore = score;
    }
  }
  return best;
}

function sectorForStory(text, assetClass, ticker) {
  if (ticker) {
    const sector = sectorForTicker(ticker);
    if (sector) return sector;
  }
  let best = null;
  let bestScore = 0;
  for (const [sector, patterns] of Object.entries(SECTOR_PATTERNS)) {
    const score = countPatternMatches(text, patterns);
    if (score > bestScore) {
      best = sector;
      bestScore = score;
    }
  }
  if (best) return best;
  if (assetClass === 'fx') return 'Currencies';
  if (assetClass === 'rates') return 'Rates';
  if (assetClass === 'crypto') return 'Crypto';
  if (assetClass === 'commodity') return 'Commodities';
  return 'Macro';
}

function categorizeItem(item, category, context) {
  const text = `${item.title} ${item.summary}`;
  if (!isEnglishNews(text)) return false;

  const matches = detectCompanies(text, { max: 2 });
  const assetClass = matches.length ? 'equity' : assetClassForText(text);
  const primaryTicker = matches.length ? matches[0].ticker : null;
  item.assetClass = assetClass;
  item.sector = sectorForStory(text, assetClass, primaryTicker);

  if (category === 'companies') {
    if (context.target) {
      if (!isRelevant(text, context.target.terms)) return false;
      item.ticker = context.target.ticker || null;
      item.company = context.target.name || context.target.ticker || null;
      item.tags = context.target.ticker ? [context.target.ticker] : [];
      item.assetClass = 'equity';
      item.sector = sectorForTicker(item.ticker);
      return true;
    }
    if (!matches.length && assetClass === 'macro') return false;
    if (matches.length) {
      item.ticker = matches[0].ticker;
      item.company = matches[0].name;
      item.tags = matches.map((match) => match.ticker);
      item.assetClass = 'equity';
      item.sector = sectorForTicker(item.ticker);
    } else {
      item.ticker = null;
      item.company = null;
      item.tags = [];
    }
    return true;
  }

  if (matches.length) {
    item.ticker = matches[0].ticker;
    item.company = matches[0].name;
  } else {
    item.ticker = null;
    item.company = null;
  }

  if (category === 'sentiment') {
    const tags = macroTags(text, item.via);
    if (context.q && !text.toLowerCase().includes(context.q.toLowerCase())) return false;
    if (!tags.length && assetClass === 'macro') return false;
    item.tags = tags;
    return true;
  }

  const tags = worldTags(text);
  if (context.q && !text.toLowerCase().includes(context.q.toLowerCase())) return false;
  item.tags = tags.length ? tags : ['World'];
  return true;
}

// ---------------------------------------------------------------------------
// US symbol directory (NASDAQ Trader -> SEC -> embedded)
// ---------------------------------------------------------------------------

const NASDAQ_LISTED_URL = 'https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt';
const OTHER_LISTED_URL = 'https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt';
const SEC_TICKERS_URL = 'https://www.sec.gov/files/company_tickers.json';

let directoryCache = { entries: null, expires: 0 };
let directoryInflight = null;

async function fetchText(url, options = {}) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(options.timeout || SOURCE_TIMEOUT),
    redirect: 'follow',
    headers: {
      'user-agent': options.userAgent || USER_AGENT,
      accept: options.accept || 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.8',
      'accept-language': 'en-US,en;q=0.9',
    },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = await response.text();
  return text.length > MAX_FEED_BYTES ? text.slice(0, MAX_FEED_BYTES) : text;
}

function cleanupSecurityName(name) {
  let cleaned = String(name || '').replace(/\s+-\s+.*$/, '').trim();
  cleaned = cleaned.replace(/\s+Class\s+[A-Z]\s+(Common Stock|Ordinary Shares)$/i, '').trim();
  cleaned = cleaned.replace(/\s+(Common Stock|Ordinary Shares|American Depositary Shares.*)$/i, '').trim();
  return cleaned;
}

function mapOtherExchange(code) {
  const map = { N: 'NYSE', A: 'NYSE American', P: 'NYSE Arca', Z: 'Cboe BZX', V: 'IEX' };
  const value = String(code || '').trim();
  return map[value] || value || 'US';
}

function parseSymbolDirectory(text, kind) {
  const out = [];
  const lines = String(text || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !line.includes('|')) continue;
    if (line.startsWith('File Creation Time')) continue;
    const parts = line.split('|');
    if (parts[0] === 'Symbol' || parts[0] === 'ACT Symbol') continue;
    const ticker = (parts[0] || '').trim();
    if (!ticker || ticker.length > 8 || /[^A-Za-z0-9.\-]/.test(ticker)) continue;
    let name = cleanupSecurityName(parts[1]);
    if (!name) continue;

    if (kind === 'nasdaq') {
      if ((parts[3] || '').trim() === 'Y') continue; // test issue
      if ((parts[6] || '').trim() === 'Y') continue; // ETF
    } else {
      if ((parts[6] || '').trim() === 'Y') continue; // test issue
      if ((parts[4] || '').trim() === 'Y') continue; // ETF
    }
    if (/warrant|\bright(s)?\b|preferred|\bunits?\b|notes due|%/i.test(name)) continue;

    const exchange = kind === 'nasdaq' ? 'NASDAQ' : mapOtherExchange(parts[2]);
    out.push({ ticker, name, exchange, nameLower: name.toLowerCase() });
  }
  return out;
}

async function fetchNasdaqDirectory() {
  const [nasdaq, other] = await Promise.allSettled([
    fetchText(NASDAQ_LISTED_URL, { timeout: 8000, accept: 'text/plain, */*' }),
    fetchText(OTHER_LISTED_URL, { timeout: 8000, accept: 'text/plain, */*' }),
  ]);

  const merged = [];
  if (nasdaq.status === 'fulfilled') merged.push(...parseSymbolDirectory(nasdaq.value, 'nasdaq'));
  if (other.status === 'fulfilled') merged.push(...parseSymbolDirectory(other.value, 'other'));

  if (merged.length < 50) {
    throw new Error('symbol directory response was empty or malformed');
  }

  const deduped = new Map();
  for (const entry of merged) {
    if (!deduped.has(entry.ticker)) deduped.set(entry.ticker, entry);
  }
  return [...deduped.values()];
}

async function fetchSecDirectory() {
  const text = await fetchText(SEC_TICKERS_URL, {
    timeout: 8000,
    userAgent: 'TAPE/1.0 (financial dashboard; contact: admin@example.com)',
    accept: 'application/json, */*',
  });
  const data = JSON.parse(text);
  const out = [];
  for (const key of Object.keys(data || {})) {
    const row = data[key];
    if (!row || !row.ticker || !row.title) continue;
    const ticker = String(row.ticker).trim().toUpperCase();
    if (!/^[A-Z0-9.\-]{1,8}$/.test(ticker)) continue;
    const name = String(row.title).replace(/\s+/g, ' ').trim();
    if (!name) continue;
    out.push({ ticker, name, exchange: 'US', nameLower: name.toLowerCase() });
  }
  if (!out.length) throw new Error('SEC ticker file was empty');
  return out;
}

/**
 * Returns the US symbol directory. Never rejects: when every network source
 * fails it falls back to the embedded TOP_COMPANIES list.
 */
async function getDirectory() {
  const time = now();
  if (directoryCache.entries && time < directoryCache.expires) return directoryCache.entries;
  if (directoryInflight) return directoryInflight;

  const promise = (async () => {
    try {
      const entries = await fetchNasdaqDirectory();
      directoryCache = { entries, expires: now() + DIRECTORY_TTL };
      return entries;
    } catch (error) {
      console.warn('[tape] NASDAQ symbol directory unavailable:', shortError(error));
    }

    try {
      const entries = await fetchSecDirectory();
      directoryCache = { entries, expires: now() + DIRECTORY_TTL };
      return entries;
    } catch (error) {
      console.warn('[tape] SEC company tickers unavailable:', shortError(error));
    }

    if (directoryCache.entries) {
      directoryCache.expires = now() + DIRECTORY_RETRY;
      return directoryCache.entries;
    }

    const entries = TOP_COMPANIES.map((entry) => ({
      ticker: entry.ticker,
      name: entry.name,
      exchange: entry.exchange,
      nameLower: entry.name.toLowerCase(),
    }));
    directoryCache = { entries, expires: now() + DIRECTORY_RETRY };
    return entries;
  })();

  directoryInflight = promise;
  try {
    return await promise;
  } finally {
    if (directoryInflight === promise) directoryInflight = null;
  }
}

function matchEntries(entries, rawQuery) {
  const q = String(rawQuery || '').trim().replace(/^\$/, '');
  if (!q) return [];
  const ql = q.toLowerCase();
  const scored = [];

  for (const entry of entries) {
    const ticker = entry.ticker.toLowerCase();
    const name = entry.nameLower || entry.name.toLowerCase();
    let score = 0;
    if (ticker === ql) score = 100;
    else if (name === ql) score = 92;
    else if (ticker.startsWith(ql)) score = 85;
    else if (name.startsWith(ql)) score = 80;
    else if (name.includes(` ${ql}`) || name.includes(`-${ql}`) || name.includes(`.${ql}`)) score = 70;
    else if (ql.length >= 3 && name.includes(ql)) score = 55;
    if (score > 0) scored.push({ score, entry });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.entry.ticker.length - b.entry.ticker.length ||
      a.entry.ticker.localeCompare(b.entry.ticker),
  );

  const seen = new Set();
  const results = [];
  for (const { entry } of scored) {
    if (seen.has(entry.ticker)) continue;
    seen.add(entry.ticker);
    results.push({ ticker: entry.ticker, name: entry.name, exchange: entry.exchange });
    if (results.length >= 8) break;
  }
  return results;
}

const TICKER_LIKE = /^[A-Za-z]{1,6}(?:[.\-][A-Za-z]{1,2})?$/;

function resolveQueryEmbedded(query) {
  const company = findCompany(query);
  if (company) return { q: query, ticker: company.ticker, name: company.name };
  if (TICKER_LIKE.test(query)) return { q: query, ticker: query.toUpperCase(), name: null };
  return { q: query, ticker: null, name: null };
}

async function resolveCompanyQuery(query) {
  const upper = query.toUpperCase();
  const directory = await getDirectory();

  const exact = directory.find((entry) => entry.ticker === upper);
  if (exact) return { q: query, ticker: exact.ticker, name: exact.name };

  if (directory !== null) {
    const ql = query.toLowerCase();
    let best = null;
    let bestScore = 0;
    for (const entry of directory) {
      const name = entry.nameLower || entry.name.toLowerCase();
      let score = 0;
      if (name === ql) score = 100;
      else if (name.startsWith(ql)) score = 85;
      else if (name.includes(` ${ql}`) || name.includes(`-${ql}`)) score = 70;
      else if (ql.length >= 3 && name.includes(ql)) score = 55;
      if (score > bestScore) {
        bestScore = score;
        best = entry;
      }
    }
    if (best && bestScore >= 70) return { q: query, ticker: best.ticker, name: best.name };
  }

  const embedded = findCompany(query);
  if (embedded) return { q: query, ticker: embedded.ticker, name: embedded.name };

  if (TICKER_LIKE.test(query)) return { q: query, ticker: upper, name: null };
  return { q: query, ticker: null, name: null };
}

let directoryPrefetchStarted = false;

function scheduleDirectoryPrefetch() {
  if (DEMO || directoryPrefetchStarted) return;
  directoryPrefetchStarted = true;
  const timer = setTimeout(() => {
    getDirectory().catch((error) => console.warn('[tape] directory prefetch failed:', shortError(error)));
  }, 200);
  if (typeof timer.unref === 'function') timer.unref();
}

// ---------------------------------------------------------------------------
// Market data
// ---------------------------------------------------------------------------

let marketCache = null; // { payload, expires }
let marketLastGood = null; // { payload, storedAt }
let marketInflight = null;

function roundTo(value, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function parseChart(result, decimals = 2) {
  const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
  const closes =
    (result.indicators &&
      result.indicators.quote &&
      result.indicators.quote[0] &&
      result.indicators.quote[0].close) ||
    [];
  const points = [];

  for (let i = 0; i < closes.length; i += 1) {
    const close = closes[i];
    if (Number.isFinite(close)) points.push({ t: timestamps[i], c: close });
  }

  if (!points.length && result.meta && Number.isFinite(result.meta.regularMarketPrice)) {
    points.push({ t: result.meta.regularMarketTime, c: result.meta.regularMarketPrice });
  }
  if (points.length < 2) throw new Error('not enough price history');

  const last = points[points.length - 1];
  const previous = points[points.length - 2];
  const price = roundTo(last.c, decimals);
  const previousClose = roundTo(previous.c, decimals);
  const rawChange = last.c - previous.c;
  const change = roundTo(rawChange, decimals);
  const changePercent = previous.c ? round2((rawChange / previous.c) * 100) : 0;
  const spark = points.slice(-24).map((point) => roundTo(point.c, decimals));
  const asOf = isoSeconds(last.t) || isoSeconds(result.meta && result.meta.regularMarketTime);

  return { price, previousClose, change, changePercent, spark, asOf, points };
}

async function fetchChart(symbol, decimals = 2, options = {}) {
  const range = options.range || '1mo';
  const interval = options.interval || '1d';
  const errors = [];
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
  for (const host of hosts) {
    const url = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`;
    try {
      const text = await fetchText(url, { timeout: MARKET_TIMEOUT, accept: 'application/json, */*' });
      const data = JSON.parse(text);
      const result = data && data.chart && data.chart.result && data.chart.result[0];
      if (!result) throw new Error('empty chart payload');
      return parseChart(result, decimals);
    } catch (error) {
      errors.push(`${host}: ${shortError(error)}`);
    }
  }
  throw new Error(errors.join('; '));
}

async function fetchSparkBatch(definitions, options = {}) {
  const range = options.range || '1mo';
  const interval = options.interval || '1d';
  const quotes = new Map();
  const chunks = [];
  for (let index = 0; index < definitions.length; index += 12) {
    chunks.push(definitions.slice(index, index + 12));
  }

  const requests = chunks.map(async (chunk) => {
    const symbols = chunk.map((item) => encodeURIComponent(item.symbol)).join(',');
    const url = `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${symbols}&range=${range}&interval=${interval}&includeTimestamps=true&indicators=close`;
    const text = await fetchText(url, { timeout: MARKET_TIMEOUT, accept: 'application/json, */*' });
    const data = JSON.parse(text);
    const results = data && data.spark && data.spark.result;
    if (!Array.isArray(results)) throw new Error('empty spark payload');

    const found = new Map();
    for (const entry of results) {
      if (!entry || !entry.symbol) continue;
      const definition = chunk.find((item) => item.symbol === entry.symbol);
      if (!definition) continue;
      const response = Array.isArray(entry.response) ? entry.response[0] : entry.response;
      if (!response) continue;
      try {
        found.set(definition.symbol, parseChart(response, definition.decimals));
      } catch {
        // The per-symbol fallback below will retry this one.
      }
    }
    return found;
  });

  const settled = await Promise.allSettled(requests);
  for (const result of settled) {
    if (result.status !== 'fulfilled') continue;
    for (const [symbol, quote] of result.value) quotes.set(symbol, quote);
  }
  return quotes;
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function runner() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, runner);
  await Promise.all(runners);
  return results;
}

async function fetchQuotes(definitions) {
  const quotes = new Map();

  try {
    const batch = await fetchSparkBatch(definitions);
    for (const [symbol, quote] of batch) {
      const definition = definitions.find((item) => item.symbol === symbol);
      if (definition) quotes.set(symbol, quoteEntry(definition, quote));
    }
  } catch {
    // Fall back to individual chart requests below.
  }

  const missing = definitions.filter((definition) => !quotes.has(definition.symbol));
  const failures = [];

  await mapLimit(missing, 6, async (definition) => {
    try {
      const quote = await fetchChart(definition.symbol, definition.decimals);
      quotes.set(definition.symbol, quoteEntry(definition, quote));
    } catch (error) {
      failures.push({ definition, error });
    }
  });

  return { quotes, failures };
}

const HISTORY_TTL = 6 * 60 * 60 * 1000;
const HISTORY_RETRY = 10 * 60 * 1000;
const INDICATOR_TTL = 6 * 60 * 60 * 1000;
const INDICATOR_RETRY = 10 * 60 * 1000;
const PERIOD_SPECS = Object.freeze([
  ['1M', 1 / 12],
  ['6M', 0.5],
  ['1Y', 1],
  ['5Y', 5],
  ['10Y', 10],
]);

let historyCache = null;
let historyExpires = 0;
let historyInflight = null;
let indicatorCache = null;
let indicatorExpires = 0;
let indicatorInflight = null;

async function fetchHistories(definitions) {
  const histories = new Map();

  try {
    const batch = await fetchSparkBatch(definitions, { range: '11y', interval: '1mo' });
    for (const [symbol, quote] of batch) {
      if (Array.isArray(quote.points) && quote.points.length >= 2) {
        histories.set(symbol, quote.points);
      }
    }
  } catch {
    // Fall back to individual history requests below.
  }

  const missing = definitions.filter((definition) => !histories.has(definition.symbol));
  await mapLimit(missing, 6, async (definition) => {
    try {
      const quote = await fetchChart(definition.symbol, definition.decimals, {
        range: '11y',
        interval: '1mo',
      });
      if (Array.isArray(quote.points) && quote.points.length >= 2) {
        histories.set(definition.symbol, quote.points);
      }
    } catch {
      // The period options for this instrument stay unavailable.
    }
  });

  return histories;
}

async function getHistories() {
  if (historyCache && now() < historyExpires) return historyCache;
  if (historyInflight) return historyInflight;

  const promise = (async () => {
    const histories = await fetchHistories(MARKET_ITEMS);
    historyCache = histories;
    historyExpires = now() + (histories.size ? HISTORY_TTL : HISTORY_RETRY);
    return histories;
  })();

  historyInflight = promise;
  try {
    return await promise;
  } finally {
    if (historyInflight === promise) historyInflight = null;
  }
}

async function fetchIndicatorHistories() {
  const histories = new Map();
  try {
    const batch = await fetchSparkBatch(INDEX_ITEMS, { range: '2y', interval: '1d' });
    for (const [symbol, quote] of batch) {
      if (Array.isArray(quote.points) && quote.points.length >= 200) {
        histories.set(symbol, quote.points);
      }
    }
  } catch {
    // Fall back to individual requests below.
  }

  const missing = INDEX_ITEMS.filter((definition) => !histories.has(definition.symbol));
  await mapLimit(missing, 6, async (definition) => {
    try {
      const quote = await fetchChart(definition.symbol, definition.decimals, {
        range: '2y',
        interval: '1d',
      });
      if (Array.isArray(quote.points) && quote.points.length >= 200) {
        histories.set(definition.symbol, quote.points);
      }
    } catch {
      // The indicator block stays empty for this index.
    }
  });
  return histories;
}

function rsiValue(avgGain, avgLoss) {
  if (!avgGain && !avgLoss) return 50;
  if (!avgLoss) return 100;
  const relative = avgGain / avgLoss;
  return 100 - 100 / (1 + relative);
}

function calculateRsiSeries(closes, period = 14) {
  if (!Array.isArray(closes) || closes.length <= period) return [];
  let avgGain = 0;
  let avgLoss = 0;
  for (let index = 1; index <= period; index += 1) {
    const change = closes[index] - closes[index - 1];
    avgGain += Math.max(change, 0);
    avgLoss += Math.max(-change, 0);
  }
  avgGain /= period;
  avgLoss /= period;
  const values = [rsiValue(avgGain, avgLoss)];
  for (let index = period + 1; index < closes.length; index += 1) {
    const change = closes[index] - closes[index - 1];
    avgGain = (avgGain * (period - 1) + Math.max(change, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
    values.push(rsiValue(avgGain, avgLoss));
  }
  return values;
}

function computeIndexIndicators(points) {
  const source = Array.isArray(points)
    ? points
        .filter((point) => Number.isFinite(point.t) && Number.isFinite(point.c))
        .sort((a, b) => a.t - b.t)
    : [];
  if (source.length < 200) return null;
  const closes = source.map((point) => point.c);
  const sma200 = closes.slice(-200).reduce((sum, value) => sum + value, 0) / 200;
  const rsi = calculateRsiSeries(closes, 14);
  if (!rsi.length) return null;
  const recent = rsi.slice(-252);
  return {
    sma200: roundTo(sma200, 2),
    rsi14: roundTo(rsi[rsi.length - 1], 1),
    rsi52High: roundTo(Math.max(...recent), 1),
    rsi52Low: roundTo(Math.min(...recent), 1),
    observations: closes.length,
    asOf: isoSeconds(source[source.length - 1].t),
  };
}

async function getIndexIndicators() {
  if (indicatorCache && now() < indicatorExpires) return indicatorCache;
  if (indicatorInflight) return indicatorInflight;

  const promise = (async () => {
    const histories = await fetchIndicatorHistories();
    const indicators = new Map();
    for (const definition of INDEX_ITEMS) {
      const value = computeIndexIndicators(histories.get(definition.symbol));
      if (value) indicators.set(definition.symbol, value);
    }
    indicatorCache = indicators;
    indicatorExpires = now() + (indicators.size ? INDICATOR_TTL : INDICATOR_RETRY);
    return indicators;
  })();

  indicatorInflight = promise;
  try {
    return await promise;
  } finally {
    if (indicatorInflight === promise) indicatorInflight = null;
  }
}

function attachIndicators(quote, indicators) {
  if (!quote || !indicators || !Number.isFinite(indicators.sma200) || !indicators.sma200) return;
  quote.indicators = {
    ...indicators,
    sma200DiffPercent: round2(((quote.price - indicators.sma200) / indicators.sma200) * 100),
  };
}

function attachPeriods(quote, points) {
  const source = Array.isArray(points)
    ? points
        .filter((point) => Number.isFinite(point.t) && Number.isFinite(point.c))
        .sort((a, b) => a.t - b.t)
    : [];
  const periods = {
    '1D': {
      change: quote.change,
      changePercent: quote.changePercent,
    },
  };

  for (const [label, years] of PERIOD_SPECS) {
    if (source.length < 2) {
      periods[label] = null;
      continue;
    }
    const cutoff = now() - years * 365.25 * 24 * 60 * 60 * 1000;
    let base = null;
    for (const point of source) {
      if (point.t * 1000 <= cutoff) base = point.c;
      else break;
    }
    if (!Number.isFinite(base) || !base) {
      periods[label] = null;
      continue;
    }
    const change = quote.price - base;
    periods[label] = {
      change: roundTo(change, quote.decimals || 2),
      changePercent: round2((change / base) * 100),
    };
  }

  quote.periods = periods;
  if (source.length) {
    quote.history = {
      t: source.map((point) => point.t),
      c: source.map((point) => point.c),
    };
  }
  return quote;
}

function rateEntry(definition, value, previous, change, asOf, source) {
  const decimals = Number.isInteger(definition.decimals) ? definition.decimals : 3;
  const changeValue = Number.isFinite(change)
    ? change
    : Number.isFinite(previous)
    ? value - previous
    : null;
  return {
    ...definition,
    kind: 'yield',
    yield: roundTo(value, decimals),
    previous: Number.isFinite(previous) ? roundTo(previous, decimals) : null,
    change: changeValue === null ? null : roundTo(changeValue, 4),
    changeBp: changeValue === null ? null : roundTo(changeValue * 100, 1),
    asOf: asOf || isoNow(),
    source: source || 'CNBC / Tradeweb',
  };
}

function composeRatesGroups(rateMap, sofr, corporate = []) {
  const groups = [
    {
      id: 'us',
      label: 'US Treasury & overnight',
      kicker: 'Curve',
      items: RATE_DEFS.filter((definition) => definition.group === 'us')
        .map((definition) => rateMap.get(definition.symbol))
        .filter(Boolean)
        .concat(sofr ? [sofr] : [], corporate),
    },
    {
      id: 'sovereign',
      label: 'Global 10-year',
      kicker: 'Sovereign benchmarks',
      items: RATE_DEFS.filter((definition) => definition.group === 'sovereign')
        .map((definition) => rateMap.get(definition.symbol))
        .filter(Boolean),
    },
  ];
  return groups;
}

const RATE_HISTORY_TTL = 6 * 60 * 60 * 1000;
let rateHistoryCache = null;
let rateHistoryExpires = 0;
let rateHistoryInflight = null;

function parseFredCsv(text) {
  const lines = String(text || '').trim().split(/\r?\n/);
  const points = [];
  for (const line of lines.slice(1)) {
    const [date, raw] = line.split(',');
    if (!date || raw === undefined) continue;
    const value = Number(raw);
    const timestamp = Date.parse(date);
    if (!Number.isFinite(value) || !Number.isFinite(timestamp)) continue;
    points.push({ t: Math.round(timestamp / 1000), c: value });
  }
  return points.sort((a, b) => a.t - b.t);
}

async function fetchRateHistories() {
  const definitions = [...RATE_DEFS, SOFR_DEF];
  const histories = new Map();
  await mapLimit(definitions, 6, async (definition) => {
    if (!definition.fred) return;
    try {
      const text = await fetchText(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${definition.fred}`, {
        timeout: 9000,
        accept: 'text/csv, */*',
      });
      const points = parseFredCsv(text);
      if (points.length >= 2) histories.set(definition.symbol, points);
    } catch {
      // The rate card falls back to the daily change only.
    }
  });
  return histories;
}

async function getRateHistories() {
  if (rateHistoryCache && now() < rateHistoryExpires) return rateHistoryCache;
  if (rateHistoryInflight) return rateHistoryInflight;
  const promise = (async () => {
    const histories = await fetchRateHistories();
    rateHistoryCache = histories;
    rateHistoryExpires = now() + (histories.size ? RATE_HISTORY_TTL : HISTORY_RETRY);
    return histories;
  })();
  rateHistoryInflight = promise;
  try {
    return await promise;
  } finally {
    if (rateHistoryInflight === promise) rateHistoryInflight = null;
  }
}

function attachRatePeriods(rate, points) {
  const source = Array.isArray(points) ? points : [];
  const periods = {
    '1D': {
      changeBp: rate.changeBp,
    },
  };
  for (const [label, years] of PERIOD_SPECS) {
    if (source.length < 2) {
      periods[label] = null;
      continue;
    }
    const cutoff = now() - years * 365.25 * 24 * 60 * 60 * 1000;
    let base = null;
    for (const point of source) {
      if (point.t * 1000 <= cutoff) base = point.c;
      else break;
    }
    if (!Number.isFinite(base)) {
      periods[label] = null;
      continue;
    }
    periods[label] = {
      changeBp: roundTo((rate.yield - base) * 100, 1),
      fromYield: base,
    };
  }
  rate.periods = periods;
  return rate;
}

function parseCnbcRateQuote(quote) {
  const definition = RATE_DEFS.find((item) => item.symbol === quote.symbol);
  if (!definition) return null;
  const value = Number(String(quote.last || '').replace('%', '').replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  const previous = Number(String(quote.previous_day_closing || '').replace('%', '').replace(/,/g, ''));
  const rawChange = Number(quote.change);
  const parsedTime = Date.parse(quote.last_time || '');
  const asOf = Number.isFinite(parsedTime) ? new Date(parsedTime).toISOString() : null;
  return rateEntry(
    definition,
    value,
    Number.isFinite(previous) ? previous : null,
    Number.isFinite(rawChange) ? rawChange : null,
    asOf,
    'CNBC / Tradeweb',
  );
}

const CORPORATE_YIELD_TTL = 6 * 60 * 60 * 1000;
let corporateYieldCache = null;
let corporateYieldExpires = 0;
let corporateYieldInflight = null;

function parseVanguardSecYield(html, definition) {
  const match = String(html).match(/secYield(?:&#34;|"):(?:&#34;|")([0-9.]+)%/i);
  if (!match) return null;
  const dateMatch = String(html).match(/secYieldAsOfDate(?:&#34;|"):(?:&#34;|")([^&"<]+)/i);
  const rawDate = dateMatch ? dateMatch[1].trim() : "";
  const parsedDate = rawDate ? new Date(`${rawDate} 12:00:00 UTC`) : null;
  const asOf = parsedDate && Number.isFinite(parsedDate.getTime()) ? parsedDate.toISOString() : isoNow();
  return rateEntry(definition, Number(match[1]), null, null, asOf, 'Vanguard / SEC yield');
}

async function fetchCorporateYields() {
  const slugs = {
    VCSH: 'https://investor.vanguard.com/investment-products/etfs/profile/vcsh',
    VCIT: 'https://investor.vanguard.com/investment-products/etfs/profile/vcit',
    VCLT: 'https://investor.vanguard.com/investment-products/etfs/profile/vclt',
  };
  const results = await Promise.all(
    CORPORATE_BOND_DEFS.map(async (definition) => {
      try {
        const html = await fetchText(slugs[definition.symbol], {
          timeout: 12000,
          accept: 'text/html, */*',
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        });
        return parseVanguardSecYield(html, definition);
      } catch {
        return null;
      }
    }),
  );
  return results.filter(Boolean);
}

async function getCorporateYields() {
  if (corporateYieldCache && now() < corporateYieldExpires) return corporateYieldCache;
  if (corporateYieldInflight) return corporateYieldInflight;
  const promise = (async () => {
    const values = await fetchCorporateYields();
    corporateYieldCache = values;
    corporateYieldExpires = now() + (values.length ? CORPORATE_YIELD_TTL : HISTORY_RETRY);
    return values;
  })();
  corporateYieldInflight = promise;
  try {
    return await promise;
  } finally {
    if (corporateYieldInflight === promise) corporateYieldInflight = null;
  }
}

async function fetchRates() {
  const rateMap = new Map();
  const warnings = [];

  try {
    const symbols = RATE_DEFS.map((definition) => definition.symbol).join('|');
    const url =
      'https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol' +
      `?symbols=${encodeURIComponent(symbols)}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1`;
    const text = await fetchText(url, { timeout: 8000, accept: 'application/json, */*' });
    const data = JSON.parse(text);
    const container = data && data.FormattedQuoteResult && data.FormattedQuoteResult.FormattedQuote;
    const quotes = Array.isArray(container) ? container : container ? [container] : [];
    for (const quote of quotes) {
      const entry = parseCnbcRateQuote(quote);
      if (entry) rateMap.set(entry.symbol, entry);
    }
    if (!rateMap.size) warnings.push('Bond yields are unavailable right now');
    else if (rateMap.size < RATE_DEFS.length) warnings.push('Some bond yields are unavailable right now');
  } catch {
    warnings.push('Bond yields are unavailable right now');
  }

  let sofr = null;
  try {
    const text = await fetchText(
      'https://markets.newyorkfed.org/api/rates/secured/sofr/last/2.json',
      { timeout: 8000, accept: 'application/json, */*' },
    );
    const data = JSON.parse(text);
    const rates = (Array.isArray(data && data.refRates) ? data.refRates : [])
      .filter((item) => Number.isFinite(Number(item.percentRate)))
      .sort((a, b) => String(b.effectiveDate).localeCompare(String(a.effectiveDate)));
    if (rates.length) {
      const latest = rates[0];
      const previous = rates[1];
      const value = Number(latest.percentRate);
      sofr = rateEntry(
        SOFR_DEF,
        value,
        previous ? Number(previous.percentRate) : null,
        previous ? value - Number(previous.percentRate) : null,
        `${latest.effectiveDate}T00:00:00.000Z`,
        'Federal Reserve Bank of New York',
      );
    } else {
      warnings.push('SOFR overnight rate is unavailable');
    }
  } catch {
    warnings.push('SOFR overnight rate is unavailable');
  }

  const rateHistories = await getRateHistories().catch(() => new Map());
  for (const [symbol, rate] of rateMap) {
    attachRatePeriods(rate, rateHistories.get(symbol));
  }
  if (sofr) attachRatePeriods(sofr, rateHistories.get(SOFR_DEF.symbol));
  const corporate = await getCorporateYields().catch(() => []);
  if (!corporate.length) warnings.push('Corporate bond SEC yields are unavailable');

  return { groups: composeRatesGroups(rateMap, sofr, corporate), warnings };
}

const DEMO_RATES = Object.freeze({
  US2Y: { value: 4.725, previous: 4.736 },
  US10Y: { value: 4.869, previous: 4.859 },
  US30Y: { value: 5.258, previous: 5.242 },
  GB10Y: { value: 4.9921, previous: 4.9898 },
  JP10Y: { value: 2.562, previous: 2.573 },
  FR10Y: { value: 4.4013, previous: 4.4093 },
  DE10Y: { value: 3.1102, previous: 3.1027 },
  AU10Y: { value: 4.666, previous: 4.665 },
});

function demoRateHistory(definition, value) {
  const months = 132;
  const nowSeconds = Math.floor(now() / 1000);
  const points = [];
  let hash = 0;
  for (let index = 0; index < definition.symbol.length; index += 1) {
    hash = (hash * 33 + definition.symbol.charCodeAt(index)) % 1000;
  }
  for (let index = 0; index < months; index += 1) {
    const t = nowSeconds - (months - 1 - index) * 30.44 * 86400;
    const drift = (index / months - 0.5) * 1.4;
    const wave = Math.sin((index + hash) * 0.19) * 0.35;
    points.push({ t: Math.round(t), c: roundTo(value + drift + wave, 3) });
  }
  points[points.length - 1].c = value;
  return points;
}

function demoRates() {
  const rateMap = new Map();
  for (const definition of RATE_DEFS) {
    const sample = DEMO_RATES[definition.symbol] || { value: 4, previous: 4 };
    const entry = rateEntry(
      definition,
      sample.value,
      sample.previous,
      sample.value - sample.previous,
      isoNow(),
      'Demo data',
    );
    rateMap.set(definition.symbol, attachRatePeriods(entry, demoRateHistory(definition, sample.value)));
  }
  const sofr = attachRatePeriods(
    rateEntry(SOFR_DEF, 4.13, 4.15, -0.02, isoNow(), 'Demo data'),
    demoRateHistory(SOFR_DEF, 4.13),
  );
  const corporate = [
    rateEntry(CORPORATE_BOND_DEFS[0], 5.42, null, null, isoNow(), 'Demo data'),
    rateEntry(CORPORATE_BOND_DEFS[1], 5.76, null, null, isoNow(), 'Demo data'),
    rateEntry(CORPORATE_BOND_DEFS[2], 6.21, null, null, isoNow(), 'Demo data'),
  ];
  return composeRatesGroups(rateMap, sofr, corporate);
}

function demoSpark(previousClose, price, seed, decimals = 2, volatility = 0.006) {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const spark = [];
  let value = previousClose * (1 - volatility);
  for (let i = 0; i < 24; i += 1) {
    value *= 1 + (random() - 0.5) * volatility * 2;
    spark.push(roundTo(value, decimals));
  }
  const drift = (price - spark[spark.length - 1]) / 24;
  for (let i = 0; i < spark.length; i += 1) {
    spark[i] = roundTo(spark[i] + drift * (i + 1), decimals);
  }
  spark[spark.length - 1] = price;
  return spark;
}

const DEMO_MARKET = Object.freeze({
  '^GSPC': { price: 6128.42, changePercent: 0.62, seed: 11, volatility: 0.006 },
  '^IXIC': { price: 20041.77, changePercent: 0.94, seed: 23, volatility: 0.009 },
  '^DJI': { price: 44271.15, changePercent: 0.28, seed: 37, volatility: 0.005 },
  '^RUT': { price: 2381.64, changePercent: -0.35, seed: 53, volatility: 0.008 },
  '^VIX': { price: 17.86, changePercent: 3.21, seed: 59, volatility: 0.02 },
  '^990100-USD-STRD': { price: 4753.52, changePercent: 0.42, seed: 61, volatility: 0.006 },
  '^892400-USD-STRD': { price: 1085.26, changePercent: 0.37, seed: 62, volatility: 0.006 },
  '^AEX': { price: 915.42, changePercent: 0.71, seed: 67, volatility: 0.006 },
  '^FTSE': { price: 8471.2, changePercent: 0.22, seed: 71, volatility: 0.005 },
  '^GDAXI': { price: 24102.5, changePercent: -0.18, seed: 79, volatility: 0.007 },
  '^FCHI': { price: 8124.7, changePercent: 0.35, seed: 83, volatility: 0.006 },
  '^STOXX50E': { price: 5732.4, changePercent: 0.41, seed: 89, volatility: 0.006 },
  '^N225': { price: 40211.3, changePercent: -0.62, seed: 97, volatility: 0.008 },
  '^HSI': { price: 19874.2, changePercent: -1.12, seed: 101, volatility: 0.011 },
  '000001.SS': { price: 3320.8, changePercent: 0.48, seed: 103, volatility: 0.007 },
  '^AXJO': { price: 8621.4, changePercent: 0.16, seed: 107, volatility: 0.005 },
  '^BSESN': { price: 81245.6, changePercent: -0.24, seed: 109, volatility: 0.007 },
  '^GSPTSE': { price: 25874.3, changePercent: 0.19, seed: 113, volatility: 0.005 },
  '^BVSP': { price: 137842.0, changePercent: 0.86, seed: 127, volatility: 0.009 },
  'DX-Y.NYB': { price: 99.42, changePercent: 0.18, seed: 131, volatility: 0.002 },
  'EURUSD=X': { price: 1.1642, changePercent: 0.21, seed: 137, volatility: 0.002 },
  'JPY=X': { price: 155.62, changePercent: -0.13, seed: 139, volatility: 0.002 },
  'GBPUSD=X': { price: 1.3321, changePercent: 0.09, seed: 149, volatility: 0.002 },
  'CHF=X': { price: 0.8045, changePercent: -0.07, seed: 151, volatility: 0.002 },
  'AUDUSD=X': { price: 0.6612, changePercent: 0.25, seed: 157, volatility: 0.002 },
  'CAD=X': { price: 1.3782, changePercent: 0.11, seed: 159, volatility: 0.002 },
  'CNY=X': { price: 7.0842, changePercent: 0.08, seed: 161, volatility: 0.002 },
  'BTC-USD': { price: 92341.5, changePercent: 2.14, seed: 163, volatility: 0.014 },
  'ETH-USD': { price: 3128.4, changePercent: 1.08, seed: 167, volatility: 0.018 },
  'SOL-USD': { price: 188.62, changePercent: -0.74, seed: 173, volatility: 0.022 },
  'XRP-USD': { price: 2.3124, changePercent: 0.92, seed: 179, volatility: 0.02 },
  'BNB-USD': { price: 642.18, changePercent: 0.41, seed: 181, volatility: 0.016 },
  'DOGE-USD': { price: 0.1642, changePercent: -1.24, seed: 183, volatility: 0.024 },
  'ADA-USD': { price: 0.5481, changePercent: 0.63, seed: 187, volatility: 0.022 },
  'ES=F': { price: 6184.25, changePercent: 0.34, seed: 191, volatility: 0.005 },
  'NQ=F': { price: 21980.5, changePercent: 0.52, seed: 193, volatility: 0.007 },
  'YM=F': { price: 44510.0, changePercent: 0.18, seed: 197, volatility: 0.005 },
  'RTY=F': { price: 2395.4, changePercent: -0.12, seed: 199, volatility: 0.007 },
  'CL=F': { price: 68.42, changePercent: -0.64, seed: 211, volatility: 0.012 },
  'GC=F': { price: 4218.7, changePercent: 0.83, seed: 223, volatility: 0.006 },
  'ZN=F': { price: 112.34, changePercent: 0.11, seed: 227, volatility: 0.003 },
  'ZB=F': { price: 118.52, changePercent: 0.08, seed: 229, volatility: 0.003 },
  'VX=F': { price: 18.42, changePercent: -2.31, seed: 233, volatility: 0.018 },
  'BZ=F': { price: 72.18, changePercent: -0.58, seed: 239, volatility: 0.012 },
  'NG=F': { price: 3.842, changePercent: 1.24, seed: 241, volatility: 0.02 },
  'SI=F': { price: 53.24, changePercent: 1.46, seed: 251, volatility: 0.012 },
  'HG=F': { price: 5.184, changePercent: -0.32, seed: 257, volatility: 0.009 },
  'ZC=F': { price: 442.25, changePercent: 0.47, seed: 263, volatility: 0.008 },
  'TIO=F': { price: 103.45, changePercent: 0.82, seed: 269, volatility: 0.01 },
  'ZS=F': { price: 1312.5, changePercent: -0.68, seed: 271, volatility: 0.008 },
  'KC=F': { price: 385.4, changePercent: 1.15, seed: 277, volatility: 0.012 },
});

function demoQuote(definition) {
  const base = DEMO_MARKET[definition.symbol] || {
    price: 100,
    changePercent: 0,
    seed: 1,
    volatility: 0.006,
  };
  const decimals = definition.decimals || 2;
  const price = roundTo(base.price, decimals);
  const previousClose = roundTo(price / (1 + base.changePercent / 100), decimals);
  const change = roundTo(price - previousClose, decimals);
  return {
    price,
    previousClose,
    change,
    changePercent: round2(base.changePercent),
    spark: demoSpark(previousClose, price, base.seed, decimals, base.volatility || 0.006),
    asOf: isoNow(),
  };
}

function quoteEntry(definition, quote) {
  return {
    ...definition,
    price: quote.price,
    previousClose: quote.previousClose,
    change: quote.change,
    changePercent: quote.changePercent,
    spark: quote.spark,
    asOf: quote.asOf,
  };
}

function composeMarketPayload({ quotes, warnings, asOf, rates = [] }) {
  const groups = INDEX_GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    kicker: group.kicker,
    items: group.items
      .map((definition) => quotes.get(definition.symbol))
      .filter(Boolean),
  }));
  const crossAsset = CROSS_ASSET.map((group) => ({
    id: group.id,
    label: group.label,
    kicker: group.kicker,
    items: group.items
      .map((definition) => quotes.get(definition.symbol))
      .filter(Boolean),
  }));
  const indices = groups.flatMap((group) => group.items);

  return {
    generatedAt: isoNow(),
    asOf,
    indices,
    groups,
    crossAsset,
    rates,
    warnings,
    stale: false,
    demo: false,
  };
}

function demoHistory(definition, price) {
  let hash = 0;
  for (let index = 0; index < definition.symbol.length; index += 1) {
    hash = (hash * 31 + definition.symbol.charCodeAt(index)) % 100000;
  }
  const annual = 0.025 + (hash % 9) / 100;
  const months = 132;
  const nowSeconds = Math.floor(now() / 1000);
  const start = price / (1 + annual) ** 10;
  const points = [];
  for (let index = 0; index < months; index += 1) {
    const t = nowSeconds - (months - 1 - index) * 30.44 * 86400;
    const trend = start * (1 + annual) ** (index / 12);
    const wave = 1 + Math.sin((index + hash) * 0.37) * 0.025;
    points.push({ t: Math.round(t), c: roundTo(trend * wave, definition.decimals || 2) });
  }
  points[points.length - 1].c = price;
  return points;
}

function demoIndicators(definition, price) {
  let hash = 0;
  for (let index = 0; index < definition.symbol.length; index += 1) {
    hash = (hash * 37 + definition.symbol.charCodeAt(index)) % 100000;
  }
  const sma200 = price * (0.94 + (hash % 13) / 100);
  const rsi14 = 40 + (hash % 32);
  const rsi52Low = Math.max(20, rsi14 - 18 - (hash % 7));
  const rsi52High = Math.min(85, rsi14 + 22 + (hash % 9));
  return {
    sma200: roundTo(sma200, definition.decimals || 2),
    sma200DiffPercent: round2(((price - sma200) / sma200) * 100),
    rsi14: roundTo(rsi14, 1),
    rsi52High: roundTo(rsi52High, 1),
    rsi52Low: roundTo(rsi52Low, 1),
  };
}

function demoMarket() {
  const quotes = new Map();
  for (const definition of MARKET_ITEMS) {
    const quote = quoteEntry(definition, demoQuote(definition));
    if (INDEX_ITEMS.some((item) => item.symbol === definition.symbol)) {
      quote.indicators = demoIndicators(definition, quote.price);
    }
    quotes.set(definition.symbol, attachPeriods(quote, demoHistory(definition, quote.price)));
  }
  const payload = composeMarketPayload({
    quotes,
    warnings: [DEMO_WARNING],
    asOf: isoNow(),
    rates: demoRates(),
  });
  payload.demo = true;
  return payload;
}

async function buildMarket() {
  const [quoteResult, rateResult, histories, indicators] = await Promise.all([
    fetchQuotes(MARKET_ITEMS),
    fetchRates(),
    getHistories().catch(() => new Map()),
    getIndexIndicators().catch(() => new Map()),
  ]);
  const { quotes, failures } = quoteResult;
  for (const [symbol, quote] of quotes) {
    attachPeriods(quote, histories.get(symbol));
    attachIndicators(quote, indicators.get(symbol));
  }
  const warnings = [
    ...failures.map(
      ({ definition }) => `${definition.name || definition.symbol} is unavailable right now`,
    ),
    ...rateResult.warnings,
  ];
  let latestAsOf = null;

  for (const quote of quotes.values()) {
    if (quote.asOf && (!latestAsOf || quote.asOf > latestAsOf)) latestAsOf = quote.asOf;
  }

  const payload = composeMarketPayload({
    quotes,
    warnings,
    asOf: latestAsOf,
    rates: rateResult.groups,
  });
  payload.detail = warnings.join('; ');
  return payload;
}

async function getMarket(options = {}) {
  const time = now();
  if (!options.fresh && marketCache && time < marketCache.expires) return marketCache.payload;
  if (marketInflight) return marketInflight;

  const promise = (async () => {
    try {
      const result = await buildMarket();
      if (!result.indices.length) {
        const error = new Error('Market data is temporarily unavailable');
        error.status = 502;
        error.detail = result.detail || 'All index quotes failed to load.';
        throw error;
      }

      const payload = {
        generatedAt: isoNow(),
        asOf: result.asOf,
        indices: result.indices,
        groups: result.groups,
        crossAsset: result.crossAsset,
        rates: result.rates,
        warnings: result.warnings,
        stale: false,
        demo: false,
      };
      marketCache = { payload, expires: now() + MARKET_TTL };
      marketLastGood = { payload, storedAt: now() };
      return payload;
    } catch (error) {
      if (marketLastGood && now() - marketLastGood.storedAt < MARKET_STALE_TTL) {
        const ageMinutes = Math.max(1, Math.round((now() - marketLastGood.storedAt) / 60000));
        const payload = {
          ...marketLastGood.payload,
          generatedAt: isoNow(),
          stale: true,
          warnings: [
            ...marketLastGood.payload.warnings,
            `Live quotes are unavailable. Showing the last known values (${ageMinutes} minute${ageMinutes === 1 ? '' : 's'} old).`,
          ],
        };
        marketCache = { payload, expires: now() + 15000 };
        return payload;
      }
      const wrapped = new Error('Market data is temporarily unavailable');
      wrapped.status = 502;
      wrapped.detail = error.detail || shortError(error);
      throw wrapped;
    }
  })();

  marketInflight = promise;
  try {
    return await promise;
  } finally {
    if (marketInflight === promise) marketInflight = null;
  }
}

// ---------------------------------------------------------------------------
// News sources
// ---------------------------------------------------------------------------

function rssSource(via, url, options = {}) {
  return {
    kind: 'rss',
    via,
    url,
    publisher: options.publisher || '',
    fallbackUrls: options.fallbackUrls || [],
    timeout: options.timeout || SOURCE_TIMEOUT,
  };
}

function bingSource(query) {
  return rssSource(
    'Bing News',
    `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=RSS&setmkt=en-US&setlang=en-US&cc=US`,
  );
}

function googleSource(query) {
  return rssSource(
    'Google News',
    `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`,
  );
}

function yahooSearchSource(query) {
  const encoded = encodeURIComponent(query);
  return {
    kind: 'json',
    via: 'Yahoo Finance',
    url: `https://query1.finance.yahoo.com/v1/finance/search?q=${encoded}&newsCount=8&quotesCount=0`,
    fallbackUrls: [`https://query2.finance.yahoo.com/v1/finance/search?q=${encoded}&newsCount=8&quotesCount=0`],
    publisher: 'Yahoo Finance',
    timeout: SOURCE_TIMEOUT,
  };
}

const YAHOO_TOP = rssSource('Yahoo Finance', 'https://finance.yahoo.com/news/rssindex', {
  publisher: 'Yahoo Finance',
});
const CNBC_TOP = rssSource('CNBC', 'https://www.cnbc.com/id/100003114/device/rss/rss.html', {
  publisher: 'CNBC',
});
const CNBC_FINANCE = rssSource('CNBC', 'https://www.cnbc.com/id/10000664/device/rss/rss.html', {
  publisher: 'CNBC',
});
const MARKETWATCH_TOP = rssSource('MarketWatch', 'https://feeds.content.dowjones.io/public/rss/mw_topstories', {
  publisher: 'MarketWatch',
  fallbackUrls: ['https://feeds.marketwatch.com/marketwatch/topstories/'],
});
const PR_NEWSWIRE = rssSource('PR Newswire', 'https://www.prnewswire.com/rss/news-releases-list.rss', {
  publisher: 'PR Newswire',
});
const FED_PRESS = rssSource('Federal Reserve', 'https://www.federalreserve.gov/feeds/press_all.xml', {
  publisher: 'Federal Reserve',
});
const ECB_PRESS = rssSource('ECB', 'https://www.ecb.europa.eu/rss/press.html', {
  publisher: 'ECB',
});
const BBC_WORLD = rssSource('BBC World', 'https://feeds.bbci.co.uk/news/world/rss.xml', {
  publisher: 'BBC News',
});
const NPR_WORLD = rssSource('NPR', 'https://feeds.npr.org/1004/rss.xml', {
  publisher: 'NPR',
});
const AL_JAZEERA = rssSource('Al Jazeera', 'https://www.aljazeera.com/xml/rss/all.xml', {
  publisher: 'Al Jazeera',
});

const COMPANIES_DEFAULT_QUERY =
  '(Apple OR Microsoft OR Nvidia OR Amazon OR Alphabet OR Meta OR Tesla OR JPMorgan OR Exxon OR Walmart) (earnings OR stock OR shares)';
const SENTIMENT_BASE_QUERY =
  '(Federal Reserve OR inflation OR interest rates OR Treasury yields OR banks OR government) (economy OR markets)';
const WORLD_BASE_QUERY =
  '(geopolitics OR trade OR energy OR elections OR conflict) (world OR global)';
const FX_QUERY =
  '("foreign exchange" OR forex OR currencies OR dollar OR euro OR yen OR pound) (markets OR trading OR prices)';
const COMMODITIES_QUERY =
  '(oil OR crude OR gold OR copper OR "natural gas" OR wheat OR coffee OR commodities) (prices OR markets OR futures)';

function buildSources(category, target, query) {
  const sources = [];

  if (category === 'companies') {
    if (target) {
      const ticker = target.ticker || '';
      const name = target.name ? stripLegalSuffix(target.name) : '';
      const label = name ? `"${name}"` : ticker || query || '';
      const search = [ticker, label, 'stock earnings'].filter(Boolean).join(' ').trim();
      sources.push(bingSource(search));
      sources.push(
        googleSource(
          ticker && label ? `(${label} OR ${ticker}) stock when:30d` : `${label || ticker} stock when:30d`,
        ),
      );
      sources.push(yahooSearchSource(ticker || name || query));
      return sources;
    }

    sources.push(bingSource(COMPANIES_DEFAULT_QUERY));
    sources.push(googleSource(`${COMPANIES_DEFAULT_QUERY} when:2d`));
    sources.push(YAHOO_TOP, CNBC_TOP, MARKETWATCH_TOP, PR_NEWSWIRE);
    sources.push(googleSource(`${FX_QUERY} when:2d`));
    sources.push(googleSource(`${COMMODITIES_QUERY} when:2d`));
    return sources;
  }

  if (category === 'sentiment') {
    const combined = query ? `${SENTIMENT_BASE_QUERY} ${query}` : SENTIMENT_BASE_QUERY;
    sources.push(bingSource(combined));
    sources.push(googleSource(`${combined} when:2d`));
    sources.push(FED_PRESS, ECB_PRESS, CNBC_FINANCE, MARKETWATCH_TOP);
    if (!query) {
      sources.push(YAHOO_TOP);
      sources.push(googleSource(`${FX_QUERY} when:2d`));
      sources.push(googleSource(`${COMMODITIES_QUERY} when:2d`));
    }
    return sources;
  }

  const combined = query ? `${WORLD_BASE_QUERY} ${query}` : WORLD_BASE_QUERY;
  sources.push(bingSource(combined));
  sources.push(googleSource(`${combined} when:2d`));
  sources.push(BBC_WORLD, NPR_WORLD, AL_JAZEERA);
  if (!query) {
    sources.push(YAHOO_TOP);
    sources.push(googleSource(`${FX_QUERY} when:2d`));
    sources.push(googleSource(`${COMMODITIES_QUERY} when:2d`));
  }
  return sources;
}

async function runSource(source) {
  const urls = [source.url, ...(source.fallbackUrls || [])];
  let lastError = null;

  for (const url of urls) {
    try {
      const text = await fetchText(url, {
        timeout: source.timeout,
        accept:
          source.kind === 'json'
            ? 'application/json, */*'
            : 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.8',
      });
      const raw = source.kind === 'json' ? parseYahooSearch(text) : parseRssItems(text);
      return { source, raw };
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error('feed request failed');
}

function normalizeItem(raw, source) {
  const link = absolutizeUrl(raw.link, source.url);
  if (!link) return null;

  const { title, publisher } = processTitle(raw.title, raw.source);
  if (!title || title.length < 8) return null;

  const byline = (publisher || source.publisher || publisherFromUrl(link) || source.via).trim();
  const summary = summarize(raw.description, title, byline);
  if (!isEnglishNews(`${title} ${summary}`)) return null;
  const publishedAt = toIsoDate(raw.published);

  return {
    id: itemId(link, title),
    title: title.slice(0, 300),
    summary,
    source: byline.slice(0, 90),
    via: source.via,
    url: link,
    publishedAt,
    ticker: null,
    company: null,
    assetClass: 'macro',
    sector: null,
    tags: [],
  };
}

function normalizeUrlForDedupe(value) {
  try {
    const url = new URL(value);
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$|source$|cmpid$)/i.test(key)) url.searchParams.delete(key);
    }
    return url.toString().replace(/\/$/, '').toLowerCase();
  } catch {
    return String(value || '').toLowerCase();
  }
}

function dedupeItems(items) {
  const seenTitles = new Set();
  const seenUrls = new Set();
  const output = [];
  for (const item of items) {
    const titleKey = normalizeWords(item.title);
    const urlKey = normalizeUrlForDedupe(item.url);
    if (!titleKey || seenTitles.has(titleKey) || seenUrls.has(urlKey)) continue;
    seenTitles.add(titleKey);
    seenUrls.add(urlKey);
    output.push(item);
  }
  return output;
}

function byNewest(a, b) {
  const left = a.publishedAt ? Date.parse(a.publishedAt) : Number.NEGATIVE_INFINITY;
  const right = b.publishedAt ? Date.parse(b.publishedAt) : Number.NEGATIVE_INFINITY;
  return right - left;
}

async function buildNews(category, query) {
  const warnings = [];
  let topicQuery = null;
  let target = null;

  if (query) {
    if (category === 'companies') {
      const resolved = await resolveCompanyQuery(query);
      target = { ...resolved, terms: buildTargetTerms(resolved) };
      topicQuery = { q: resolved.q, ticker: resolved.ticker || null, name: resolved.name || null };
    } else {
      topicQuery = { q: query, ticker: null, name: null };
    }
  }

  const sources = buildSources(category, target, query);
  const settled = await Promise.allSettled(sources.map(runSource));

  const rawItems = [];
  let usableSources = 0;

  settled.forEach((result, index) => {
    const source = sources[index];
    if (result.status === 'rejected') {
      warnings.push(`${source.via} could not be reached`);
      return;
    }
    const raw = result.value.raw;
    if (!raw.length) {
      warnings.push(`${source.via} returned no stories`);
      return;
    }
    usableSources += 1;
    for (const entry of raw) {
      const item = normalizeItem(entry, source);
      if (item) rawItems.push(item);
    }
  });

  if (usableSources === 0) {
    const error = new Error('All news sources failed');
    error.newsUnavailable = true;
    error.detail = [...new Set(warnings)].join('; ').slice(0, 320) || 'No news source responded.';
    throw error;
  }

  const context = { target, q: query };
  const kept = [];
  for (const item of rawItems) {
    if (categorizeItem(item, category, context)) kept.push(item);
  }

  const items = dedupeItems(kept).sort(byNewest).slice(0, MAX_LIMIT);
  if (!items.length) warnings.push('No matching stories were found in the current feeds');

  return {
    generatedAt: isoNow(),
    category,
    query: topicQuery,
    items,
    warnings: [...new Set(warnings)],
    stale: false,
    demo: false,
  };
}

const newsCache = new Map(); // key -> { payload, expires }
const newsLastGood = new Map(); // key -> { payload, storedAt }
const newsInflight = new Map();

function pruneMap(map, max) {
  while (map.size > max) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

async function getNews(category, query, options = {}) {
  const key = `${category}|${(query || '').toLowerCase()}`;
  const time = now();

  if (!options.fresh) {
    const cached = newsCache.get(key);
    if (cached && time < cached.expires) return cached.payload;
    const inflight = newsInflight.get(key);
    if (inflight) return inflight;
  }

  const promise = (async () => {
    try {
      const payload = await buildNews(category, query);
      newsCache.set(key, { payload, expires: now() + NEWS_TTL });
      newsLastGood.set(key, { payload, storedAt: now() });
      pruneMap(newsCache, CACHE_KEY_CAP);
      pruneMap(newsLastGood, CACHE_KEY_CAP);
      return payload;
    } catch (error) {
      if (!error.newsUnavailable) throw error;

      const stale = newsLastGood.get(key);
      if (stale && now() - stale.storedAt < NEWS_STALE_TTL) {
        const minutes = Math.max(1, Math.round((now() - stale.storedAt) / 60000));
        const payload = {
          ...stale.payload,
          generatedAt: isoNow(),
          stale: true,
          warnings: [
            ...stale.payload.warnings,
            `Live feeds are unavailable. Showing cached headlines from ${minutes} minute${minutes === 1 ? '' : 's'} ago.`,
          ],
        };
        newsCache.set(key, { payload, expires: now() + 30000 });
        return payload;
      }

      const wrapped = new Error('News is temporarily unavailable');
      wrapped.status = 502;
      wrapped.detail = error.detail || 'All configured news sources failed.';
      throw wrapped;
    } finally {
      if (newsInflight.get(key) === promise) newsInflight.delete(key);
    }
  })();

  if (!options.fresh) newsInflight.set(key, promise);
  return promise;
}

// ---------------------------------------------------------------------------
// DEMO data
// ---------------------------------------------------------------------------

function demoItem(base, category, index, ticker = null, company = null) {
  const symbol = ticker ?? base.ticker ?? null;
  const text = `${base.title} ${base.summary}`;
  const assetClass = symbol ? 'equity' : assetClassForText(text);
  return {
    id: `demo-${category}-${index + 1}`,
    title: base.title,
    summary: base.summary,
    source: 'Demo Wire',
    via: base.via || 'Google News',
    url: `https://example.com/tape-demo/${category}/${index + 1}`,
    publishedAt: new Date(now() - (base.minutesAgo || (index + 1) * 41) * 60000).toISOString(),
    ticker: symbol,
    company: company ?? base.company ?? null,
    assetClass,
    sector: symbol ? sectorForTicker(symbol) : sectorForStory(text, assetClass, null),
    tags: base.tags ? [...base.tags] : symbol ? [symbol] : [],
  };
}

const DEMO_COMPANIES = [
  { title: 'Nvidia shares rise as data-center demand tops forecasts', summary: 'The chipmaker reported quarterly revenue ahead of Wall Street estimates and said demand for its AI accelerators remains supply constrained. Analysts said the results reinforce its position in the build-out of AI computing capacity.', ticker: 'NVDA', company: 'NVIDIA Corporation', via: 'Google News', tags: ['NVDA'], minutesAgo: 22 },
  { title: "Apple edges higher after services revenue sets a record", summary: "Services growth offset softer hardware sales in the quarter, according to the sample report. Executives pointed to the installed base and subscription momentum as the main drivers.", ticker: 'AAPL', company: 'Apple Inc.', via: 'Bing News', tags: ['AAPL'], minutesAgo: 58 },
  { title: 'Microsoft outlines new AI features for its cloud customers', summary: 'The company said the tools will be available to enterprise customers in stages, with pricing announced later. Partners said adoption will depend on how quickly customers move workloads to the cloud.', ticker: 'MSFT', company: 'Microsoft Corporation', via: 'Yahoo Finance', tags: ['MSFT'], minutesAgo: 96 },
  { title: 'Tesla cuts prices on two models in the U.S. to defend market share', summary: 'The move follows a quarter of intensifying competition in electric vehicles. Dealers said the discounts could pressure margins even as they support delivery volumes.', ticker: 'TSLA', company: 'Tesla Inc.', via: 'Google News', tags: ['TSLA'], minutesAgo: 140 },
  { title: 'JPMorgan posts stronger-than-expected trading revenue', summary: 'Trading and investment banking revenue beat expectations, while net interest income came in close to guidance. Management said credit quality remains broadly stable.', ticker: 'JPM', company: 'JPMorgan Chase & Co.', via: 'Bing News', tags: ['JPM'], minutesAgo: 185 },
  { title: 'Exxon Mobil lifts capital spending plan for next year', summary: 'The oil major raised its investment budget while keeping production guidance unchanged. Analysts said the plan balances shareholder returns with long-cycle projects.', ticker: 'XOM', company: 'Exxon Mobil Corporation', via: 'Google News', tags: ['XOM'], minutesAgo: 240 },
  { title: 'Amazon expands same-day delivery to more U.S. cities', summary: 'The retailer said the expansion covers a mix of metro areas and relies on a reorganized regional fulfillment network. The company has been consolidating warehouses to speed up delivery.', ticker: 'AMZN', company: 'Amazon.com Inc.', via: 'Bing News', tags: ['AMZN'], minutesAgo: 300 },
  { title: 'Meta faces fresh questions from advertisers over measurement', summary: 'Ad buyers said they want more consistent reporting across the company’s apps. The company said it is testing updated measurement tools with a group of partners.', ticker: 'META', company: 'Meta Platforms Inc.', via: 'Yahoo Finance', tags: ['META'], minutesAgo: 360 },
  { title: "Alphabet's cloud unit signs a multiyear AI computing deal", summary: 'The agreement covers computing capacity for training and running large models, according to the sample report. Terms of the deal were not disclosed.', ticker: 'GOOGL', company: 'Alphabet Inc.', via: 'Google News', tags: ['GOOGL'], minutesAgo: 420 },
  { title: 'Eli Lilly says obesity drug supply is improving', summary: 'The drugmaker said additional manufacturing capacity is coming online and that it expects supply to better match demand. It reiterated its full-year revenue outlook.', ticker: 'LLY', company: 'Eli Lilly and Company', via: 'Bing News', tags: ['LLY'], minutesAgo: 480 },
  { title: 'Broadcom wins new custom chip order, analysts say', summary: 'Analysts pointed to growing demand for custom accelerators at large cloud customers. The company has not confirmed the specific order.', ticker: 'AVGO', company: 'Broadcom Inc.', via: 'Google News', tags: ['AVGO'], minutesAgo: 540 },
  { title: 'Walmart raises its full-year outlook on steady grocery demand', summary: 'The retailer said grocery sales remained resilient and that it gained share among higher-income shoppers. It also raised its dividend.', ticker: 'WMT', company: 'Walmart Inc.', via: 'Yahoo Finance', tags: ['WMT'], minutesAgo: 600 },
];

const DEMO_SENTIMENT = [
  { title: 'Fed officials signal patience on rate cuts as inflation cools slowly', summary: 'Several policymakers said they want more evidence that price pressures are easing before lowering borrowing costs. Markets trimmed expectations for an early move.', tags: ['Fed & rates', 'Inflation'], via: 'Bing News', minutesAgo: 18 },
  { title: 'Treasury yields slip after a soft manufacturing survey', summary: 'Yields fell as investors moved into government debt following weaker factory activity data. The move was most pronounced at the short end of the curve.', tags: ['Fed & rates'], via: 'Google News', minutesAgo: 54 },
  { title: 'Regional banks brace for tighter commercial real estate lending', summary: 'Lenders said they are reviewing exposure to office loans and tightening underwriting standards. Regulators have been pressing banks to recognize losses sooner.', tags: ['Banks'], via: 'MarketWatch', minutesAgo: 90 },
  { title: 'Congress nears a spending deal to avoid a government shutdown', summary: 'Negotiators are working toward a short-term funding measure that would keep agencies open. A vote could come later this week, according to the sample report.', tags: ['Government'], via: 'Google News', minutesAgo: 128 },
  { title: 'Job growth cools as hiring broadens beyond tech', summary: 'Payroll gains were concentrated in health care and government, while manufacturing shed a small number of jobs. Wage growth continued to moderate.', tags: ['Labor'], via: 'Bing News', minutesAgo: 170 },
  { title: 'Oil prices steady as OPEC+ keeps production targets unchanged', summary: 'The group said it would monitor demand before making changes to supply. Crude benchmarks traded in a narrow range after the decision.', tags: ['Energy'], via: 'Google News', minutesAgo: 215 },
  { title: 'ECB holds rates steady and warns on sticky services inflation', summary: 'The central bank said services prices remain the main obstacle to its inflation target. It repeated that future decisions will depend on incoming data.', tags: ['Fed & rates', 'Inflation'], via: 'Bing News', minutesAgo: 260 },
  { title: 'Mortgage rates fall for a third straight week', summary: 'The average rate on a 30-year fixed mortgage declined as Treasury yields eased. Applications for refinancing rose for the second week in a row.', tags: ['Banks', 'Fed & rates'], via: 'MarketWatch', minutesAgo: 310 },
  { title: 'Regulators propose new disclosure rules for private funds', summary: 'The draft rules would require more frequent reporting on fees and leverage. Industry groups said they will seek changes during the comment period.', tags: ['Government'], via: 'Google News', minutesAgo: 355 },
  { title: 'Dollar firms as investors reassess the path for policy rates', summary: 'The currency gained against the euro and the yen as traders priced a slower pace of easing. Commodity currencies were mixed.', tags: ['Fed & rates'], via: 'Bing News', minutesAgo: 405 },
  { title: 'Consumer prices rise in line with forecasts', summary: 'The report showed shelter costs continuing to ease while food prices were little changed. Core inflation held close to its recent range.', tags: ['Inflation'], via: 'Google News', minutesAgo: 450 },
  { title: 'Bank earnings season opens with mixed results on net interest income', summary: 'Some lenders reported pressure on margins as deposit costs rose, while others benefited from stronger trading revenue. Credit loss provisions were broadly stable.', tags: ['Banks'], via: 'MarketWatch', minutesAgo: 500 },
];

const DEMO_WORLD = [
  { title: 'Leaders meet in Geneva as trade talks enter a second week', summary: 'Negotiators are working through agriculture and industrial tariffs, with both sides describing the discussions as constructive. A framework agreement could be announced later this month.', tags: ['Trade', 'Geopolitics'], via: 'Google News', minutesAgo: 25 },
  { title: 'Ceasefire talks resume amid reports of fresh border clashes', summary: 'Mediators said the latest round would focus on monitoring arrangements and humanitarian access. Both delegations arrived in the host city on Monday.', tags: ['Conflict', 'Geopolitics'], via: 'Bing News', minutesAgo: 70 },
  { title: 'Election results put coalition talks in focus in Europe', summary: 'No single party won a clear majority, leaving negotiations over the next government. Party leaders are expected to begin formal talks this week.', tags: ['Elections'], via: 'BBC World', minutesAgo: 115 },
  { title: 'Oil shipping rates jump after attacks near a key strait', summary: 'Several carriers said they would reroute vessels while insurers reassessed risk. Energy markets were monitoring the impact on crude flows.', tags: ['Energy', 'Conflict'], via: 'Google News', minutesAgo: 160 },
  { title: 'Pacific nations sign a new maritime security pact', summary: 'The agreement covers joint patrols and information sharing, according to the sample report. It still requires ratification by several parliaments.', tags: ['Geopolitics'], via: 'Al Jazeera', minutesAgo: 205 },
  { title: 'Global summit pledges new climate finance for developing economies', summary: 'Donors announced a mix of grants and guarantees aimed at adaptation projects. Aid groups said the amounts fall short of estimated needs.', tags: ['Geopolitics'], via: 'NPR', minutesAgo: 250 },
  { title: 'Parliament approves a revised budget after weeks of debate', summary: 'Lawmakers backed the spending plan with a narrow majority. Opposition parties criticized cuts to local services.', tags: ['Elections'], via: 'BBC World', minutesAgo: 295 },
  { title: 'Aid agencies warn of a widening humanitarian crisis', summary: 'Agencies said access constraints are slowing the delivery of food and medical supplies. They called for safe corridors to reach affected communities.', tags: ['Conflict'], via: 'Al Jazeera', minutesAgo: 340 },
  { title: 'Chip export rules tighten as governments weigh security risks', summary: 'The new measures would require licenses for additional equipment categories. Industry groups warned of supply chain disruption.', tags: ['Trade', 'Geopolitics'], via: 'Google News', minutesAgo: 390 },
  { title: 'Asian central banks hold rates steady as growth slows', summary: 'Policymakers pointed to soft exports and cautious consumers. Most signaled they are in no hurry to ease policy.', tags: ['Geopolitics'], via: 'Bing News', minutesAgo: 440 },
  { title: 'Border talks resume after months of stalled negotiations', summary: 'The two sides agreed to a timetable for further meetings, according to officials. Disagreements over patrol rights remain unresolved.', tags: ['Geopolitics', 'Conflict'], via: 'NPR', minutesAgo: 490 },
  { title: 'Trade ministers agree to extend a tariff truce for 90 days', summary: 'The extension gives negotiators more time to reach a permanent agreement. Businesses had warned that new tariffs would raise costs.', tags: ['Trade'], via: 'BBC World', minutesAgo: 545 },
];

const DEMO_NEWS = {
  companies: DEMO_COMPANIES,
  sentiment: DEMO_SENTIMENT,
  world: DEMO_WORLD,
};

function demoQueryItems(category, target, limit) {
  const label = target.name || target.ticker || target.q;
  const ticker = target.ticker;
  const subject = label;
  const templates = {
    companies: [
      { title: `${subject} shares move as investors weigh the latest guidance`, summary: 'The stock traded in a wide range after management discussed demand trends and margins. Analysts said the update left their estimates broadly unchanged.' },
      { title: `${subject} in focus after analysts update their price targets`, summary: 'Several brokerages revised their views following the latest quarterly update. Most kept a constructive stance on the shares.' },
      { title: `What to watch when ${subject} reports next`, summary: 'Investors are focused on revenue growth, margin pressure and the outlook for the coming quarter. The company has not yet set a date for the release.' },
      { title: ticker ? `${ticker} options activity picks up ahead of earnings` : `${subject} options activity picks up ahead of earnings`, summary: 'Trading in short-dated contracts increased, according to market data cited in the sample report. Implied volatility rose modestly.' },
      { title: `${subject} expands its buyback plan, according to a sample filing`, summary: 'The authorization gives the company more flexibility to return capital. Executives said they would continue to prioritize investment in the business.' },
      { title: `Three things to know about ${subject} this week`, summary: 'The sample roundup covers product news, management commentary and the stock’s recent performance. None of the items changes the broader investment case, analysts said.' },
      { title: `${subject} faces a new competitive threat, demo analysts say`, summary: 'Rivals are moving into adjacent markets, according to the sample analysis. Pricing and distribution are likely to determine how much share shifts.' },
      { title: `${subject} dividend question: what a demo model suggests`, summary: 'The sample model weighs free cash flow against planned investment. It concludes that the current payout looks sustainable over the next two years.' },
    ],
    sentiment: [
      { title: `How ${subject} fits into the Fed's next move`, summary: 'Policymakers are watching the data closely as they weigh the timing of any rate change. Economists surveyed for this sample report were split on the outlook.' },
      { title: `${subject} is reshaping the inflation debate`, summary: 'The sample analysis looks at how the latest figures change the picture for prices and wages. It finds little evidence of a broad reacceleration.' },
      { title: `Banks watch ${subject} as lending conditions tighten`, summary: 'Lenders are reviewing credit exposure and tightening standards for some borrowers. Deposits have been broadly stable, according to the sample report.' },
      { title: `Treasury yields react to ${subject}`, summary: 'Government bond yields moved as traders adjusted their expectations for policy. The curve steepened slightly during the session.' },
      { title: `What ${subject} means for rate-cut odds`, summary: 'Market-implied probabilities shifted after the release, according to the sample report. Traders now see a slower path for easing.' },
      { title: `${subject} and the government's fiscal math`, summary: 'The sample analysis examines how spending and revenue trends affect the deficit. It warns that borrowing costs are becoming a larger share of the budget.' },
      { title: `Labor market data adds nuance to ${subject}`, summary: 'Hiring and wage figures pointed to a gradually cooling labor market. Economists said the details matter more than the headline number.' },
      { title: `Energy markets and ${subject}: what to watch`, summary: 'Oil and gas prices remain sensitive to supply decisions and demand signals. The sample report outlines the key dates on the calendar.' },
    ],
    world: [
      { title: `${subject} tops the agenda as leaders meet`, summary: 'Officials are seeking common ground on trade and security issues, according to the sample report. A joint statement is expected at the end of the summit.' },
      { title: `Trade negotiators focus on ${subject}`, summary: 'The talks cover tariffs, market access and rules of origin. Both sides described the discussions as constructive.' },
      { title: `Election campaigns put ${subject} in the spotlight`, summary: 'Candidates are competing over how to respond to the issue. Polls suggest the race remains close.' },
      { title: `Energy markets weigh ${subject}`, summary: 'Traders are watching supply routes and inventories for signs of disruption. Prices have been volatile this month.' },
      { title: `Diplomats seek common ground on ${subject}`, summary: 'The latest round of talks ended without a breakthrough but with an agreement to keep meeting. Mediators said progress was incremental.' },
      { title: `What ${subject} means for the global economy`, summary: 'The sample analysis looks at trade flows, investment and confidence. It finds the effect is likely to be uneven across regions.' },
      { title: `Border talks resume with ${subject} unresolved`, summary: 'Negotiators returned to the table after a pause. Officials cautioned that a final agreement is still some way off.' },
      { title: `Security council to discuss ${subject}`, summary: 'Members are expected to debate a draft resolution this week. Several delegations have signaled reservations.' },
    ],
  };

  const items = (templates[category] || templates.companies).slice(0, limit).map((template, index) =>
    demoItem(
      { ...template, minutesAgo: (index + 1) * 47 },
      category,
      index,
      category === 'companies' ? ticker || null : null,
      category === 'companies' ? target.name || ticker || null : null,
    ),
  );
  return items;
}

function demoNewsResponse(category, query, limit) {
  let topicQuery = null;
  let items = [];

  if (query) {
    let target;
    if (category === 'companies') target = resolveQueryEmbedded(query);
    else target = { q: query, ticker: null, name: null };

    topicQuery = {
      q: query,
      ticker: target.ticker || null,
      name: target.name || null,
    };
    items = demoQueryItems(category, target, limit);
  } else {
    const bases = DEMO_NEWS[category] || DEMO_COMPANIES;
    items = bases
      .slice(0, limit)
      .map((base, index) => demoItem(base, category, index, null, null));
  }

  return {
    generatedAt: isoNow(),
    category,
    query: topicQuery,
    items,
    warnings: [DEMO_WARNING],
    stale: false,
    demo: true,
  };
}

// ---------------------------------------------------------------------------
// API handlers
// ---------------------------------------------------------------------------

function apiHandler(req, res, url) {
  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  switch (pathname) {
    case '/api/health':
      return sendJson(res, 200, { ok: true, demo: DEMO }, req.method === 'HEAD', CORS_HEADERS);

    case '/api/market': {
      if (DEMO) return sendJson(res, 200, demoMarket(), req.method === 'HEAD', CORS_HEADERS);
      return getMarket({ fresh: url.searchParams.get('fresh') === '1' }).then((payload) =>
        sendJson(res, 200, payload, req.method === 'HEAD', CORS_HEADERS),
      );
    }

    case '/api/news': {
      const rawCategory = url.searchParams.get('category');
      const category = rawCategory ? rawCategory.trim().toLowerCase() : 'companies';
      if (!CATEGORIES.has(category)) {
        throw new HttpError(
          400,
          'Invalid category',
          'category must be one of: companies, sentiment, world',
        );
      }
      const query = sanitizeQuery(url.searchParams.get('q') || '');
      const limit = parseLimit(url.searchParams.get('limit'));
      const fresh = url.searchParams.get('fresh') === '1';

      if (category === 'companies' && !query) scheduleDirectoryPrefetch();

      if (DEMO) {
        return sendJson(res, 200, demoNewsResponse(category, query, limit), req.method === 'HEAD', CORS_HEADERS);
      }

      return getNews(category, query || null, { fresh }).then(
        (payload) => {
          const response = { ...payload, items: payload.items.slice(0, limit) };
          sendJson(res, 200, response, req.method === 'HEAD', CORS_HEADERS);
        },
        (error) => {
          throw error;
        },
      );
    }

    case '/api/search': {
      const query = sanitizeQuery(url.searchParams.get('q') || '');
      if (!query) {
        throw new HttpError(400, 'Missing query parameter q', 'Provide ?q= to search companies and tickers.');
      }

      const search = async () => {
        const entries = DEMO ? TOP_COMPANIES : await getDirectory();
        let results = matchEntries(entries, query).map((entry) => ({
          ticker: entry.ticker,
          name: entry.name,
          exchange: entry.exchange,
        }));

        const normalized = query.replace(/^\$/, '').trim();
        if (TICKER_LIKE.test(normalized) && results.length === 0) {
          results.push({
            ticker: normalized.toUpperCase(),
            name: `${normalized.toUpperCase()} (unresolved ticker)`,
            exchange: 'US Listed',
          });
        }

        results = results.slice(0, 8);
        return sendJson(res, 200, { query, results, demo: DEMO }, req.method === 'HEAD', CORS_HEADERS);
      };

      return search();
    }

    default:
      return sendJson(
        res,
        404,
        { error: 'Not found', detail: 'Unknown API endpoint', demo: DEMO },
        req.method === 'HEAD',
        CORS_HEADERS,
      );
  }
}

// ---------------------------------------------------------------------------
// Static files
// ---------------------------------------------------------------------------

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
};

const CLEAN_ROUTES = {
  '/': 'index.html',
  '/companies': 'companies.html',
  '/sentiment': 'sentiment.html',
  '/world': 'world.html',
  '/options': 'options.html',
  '/valuation': 'watchlist.html',
  '/watchlist': 'watchlist.html',
  '/preview-all': 'preview-all.html',
  '/preview-valuation': 'preview-valuation.html',
};

function cacheForFile(extension) {
  // HTML and app assets must revalidate so a new deploy is picked up on a
  // normal reload. Images/fonts can stay cached for an hour.
  if (['.html', '.htm', '.js', '.css', '.json'].includes(extension)) return 'no-cache';
  return 'public, max-age=3600';
}

async function handleStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, {
      ...SECURITY_HEADERS,
      allow: 'GET, HEAD',
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-cache',
    });
    res.end('Method Not Allowed');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    sendHtml(res, 400, notFoundPage(), req.method === 'HEAD');
    return;
  }

  if (pathname.includes('\u0000')) {
    sendHtml(res, 400, notFoundPage(), req.method === 'HEAD');
    return;
  }

  const cleanRoute = CLEAN_ROUTES[pathname.replace(/\/+$/, '') || '/'];
  let relative = cleanRoute || pathname.replace(/^\/+/, '');
  if (!relative) relative = 'index.html';

  if (relative.split('/').some((segment) => segment.startsWith('.'))) {
    sendHtml(res, 404, notFoundPage(), req.method === 'HEAD');
    return;
  }

  const target = path.resolve(PUBLIC_DIR, relative);
  if (target !== PUBLIC_DIR && !target.startsWith(PUBLIC_DIR + path.sep)) {
    sendHtml(res, 403, notFoundPage(), req.method === 'HEAD');
    return;
  }

  let info;
  try {
    info = await lstat(target);
  } catch {
    sendHtml(res, 404, notFoundPage(), req.method === 'HEAD');
    return;
  }

  if (info.isSymbolicLink() || !info.isFile()) {
    sendHtml(res, 404, notFoundPage(), req.method === 'HEAD');
    return;
  }

  const extension = path.extname(target).toLowerCase();
  const contentType = MIME_TYPES[extension] || 'application/octet-stream';
  const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
  const lastModified = new Date(info.mtimeMs).toUTCString();
  const headers = {
    ...SECURITY_HEADERS,
    'content-type': contentType,
    'content-length': info.size,
    'cache-control': cacheForFile(extension),
    'accept-ranges': 'none',
    etag,
    'last-modified': lastModified,
  };

  const ifNoneMatch = req.headers['if-none-match'];
  const ifModifiedSince = req.headers['if-modified-since'];
  const notModified =
    (ifNoneMatch && ifNoneMatch === etag) ||
    (!ifNoneMatch &&
      ifModifiedSince &&
      Date.parse(ifModifiedSince) >= Math.floor(info.mtimeMs / 1000) * 1000);
  if (notModified) {
    res.writeHead(304, {
      ...SECURITY_HEADERS,
      'cache-control': headers['cache-control'],
      etag,
      'last-modified': lastModified,
    });
    res.end();
    return;
  }

  if (req.method === 'HEAD') {
    res.writeHead(200, headers);
    res.end();
    return;
  }

  const stream = createReadStream(target);
  stream.on('error', () => {
    if (!res.headersSent) sendHtml(res, 500, notFoundPage(), false);
    else res.destroy();
  });
  res.writeHead(200, headers);
  stream.pipe(res);
}

// ---------------------------------------------------------------------------
// Request router
// ---------------------------------------------------------------------------

async function handleRequest(req, res) {
  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    sendHtml(res, 400, notFoundPage(), req.method === 'HEAD');
    return;
  }

  const isApi = url.pathname === '/api' || url.pathname.startsWith('/api/');

  if (!isApi) {
    await handleStatic(req, res, url);
    return;
  }

  for (const [key, value] of Object.entries(CORS_HEADERS)) res.setHeader(key, value);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, { ...SECURITY_HEADERS, ...CORS_HEADERS });
    res.end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(
      res,
      405,
      { error: 'Method not allowed', detail: 'Only GET, HEAD and OPTIONS are supported.', demo: DEMO },
      false,
      { ...CORS_HEADERS, allow: 'GET, HEAD, OPTIONS' },
    );
    return;
  }

  try {
    await apiHandler(req, res, url);
  } catch (error) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status >= 500) console.error('[tape] API error:', error.message, error.detail ? `- ${error.detail}` : '');
    const payload = {
      error: status >= 500 ? 'Internal server error' : error.message || 'Request failed',
      demo: DEMO,
    };
    if (status === 502) payload.error = error.message;
    if (error.detail) payload.detail = error.detail;
    sendJson(res, status, payload, req.method === 'HEAD', CORS_HEADERS);
  }
}

const server = createServer(handleRequest);

server.on('clientError', (error, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});

server.on('error', (error) => {
  if (error && error.code === 'EADDRINUSE') {
    console.error(`[tape] port ${PORT} is already in use. Set PORT to a free port.`);
  } else {
    console.error('[tape] server error:', error && error.message ? error.message : error);
  }
  process.exit(1);
});

server.listen(PORT, () => {
  console.log(
    `[tape] backend listening on http://localhost:${PORT}${DEMO ? ' (DEMO mode: sample data)' : ''}`,
  );
});

function shutdown(signal) {
  console.log(`[tape] received ${signal}, shutting down`);
  server.close(() => process.exit(0));
  if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
  const timer = setTimeout(() => {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    process.exit(0);
  }, 3000);
  if (typeof timer.unref === 'function') timer.unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

export { server, PUBLIC_DIR };
