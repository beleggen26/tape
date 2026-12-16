/**
 * lib/companies.mjs
 *
 * A small, dependency-free dictionary of major US-listed public companies.
 * Used by the TAPE backend to:
 *   - detect companies/tickers inside news copy (companies feed),
 *   - resolve free-text company queries when the NASDAQ directory is unavailable,
 *   - power the /api/search fallback list and DEMO mode.
 *
 * Every entry has:
 *   ticker        US listing symbol (may contain a dot, e.g. BRK.B)
 *   name          display / legal-ish name (also used by /api/search)
 *   exchange      NASDAQ | NYSE
 *   aliases       loose names used for detection and query resolution
 *   ambiguous     optional - generic English word, so alias-only detection is unsafe.
 *                 Such companies are detected only via ticker or legal/formal name.
 *   formalAliases optional - safe extra name forms (used even when ambiguous)
 *   bareTicker    optional false - never treat a bare uppercase word as the ticker
 *                 (single letters, state abbreviations, English words, ...)
 *
 * Detection notes:
 *   - Tickers are matched case-sensitively (`$NVDA`, `(NASDAQ: NVDA)`, bare `NVDA`).
 *   - Names/aliases are matched case-insensitively on word boundaries.
 *   - All-caps aliases (IBM, UPS, AT&T, ...) are matched case-sensitively so that
 *     English words such as "ups" do not create false positives.
 */

const RAW = [
  // ---- mega caps -----------------------------------------------------------
  ['AAPL', 'Apple Inc.', 'NASDAQ', ['Apple']],
  ['MSFT', 'Microsoft Corporation', 'NASDAQ', ['Microsoft']],
  ['NVDA', 'NVIDIA Corporation', 'NASDAQ', ['NVIDIA', 'Nvidia']],
  ['GOOGL', 'Alphabet Inc.', 'NASDAQ', ['Alphabet', 'Google', 'Google Cloud']],
  ['AMZN', 'Amazon.com Inc.', 'NASDAQ', ['Amazon', 'AWS', 'Amazon Web Services']],
  ['META', 'Meta Platforms Inc.', 'NASDAQ', ['Meta', 'Facebook', 'Instagram', 'WhatsApp']],
  ['TSLA', 'Tesla Inc.', 'NASDAQ', ['Tesla']],
  ['BRK.B', 'Berkshire Hathaway Inc.', 'NYSE', ['Berkshire Hathaway', 'Berkshire']],
  ['AVGO', 'Broadcom Inc.', 'NASDAQ', ['Broadcom']],
  ['LLY', 'Eli Lilly and Company', 'NYSE', ['Eli Lilly', 'Lilly']],
  ['JPM', 'JPMorgan Chase & Co.', 'NYSE', ['JPMorgan Chase', 'JPMorgan', 'JPMorgan Chase Bank']],
  ['V', 'Visa Inc.', 'NYSE', ['Visa'], { ambiguous: true, bareTicker: false }],
  ['UNH', 'UnitedHealth Group Incorporated', 'NYSE', ['UnitedHealth Group', 'UnitedHealth', 'United Healthcare']],
  ['XOM', 'Exxon Mobil Corporation', 'NYSE', ['Exxon Mobil', 'ExxonMobil', 'Exxon']],
  ['MA', 'Mastercard Incorporated', 'NYSE', ['Mastercard'], { bareTicker: false }],
  ['COST', 'Costco Wholesale Corporation', 'NASDAQ', ['Costco']],
  ['HD', 'Home Depot Inc.', 'NYSE', ['Home Depot'], { bareTicker: false }],
  ['PG', 'Procter & Gamble Co.', 'NYSE', ['Procter & Gamble', 'Procter and Gamble', 'P&G'], { bareTicker: false }],
  ['JNJ', 'Johnson & Johnson', 'NYSE', ['J&J']],
  ['WMT', 'Walmart Inc.', 'NYSE', ['Walmart', 'Wal-Mart']],

  // ---- large caps ----------------------------------------------------------
  ['NFLX', 'Netflix Inc.', 'NASDAQ', ['Netflix']],
  ['AMD', 'Advanced Micro Devices Inc.', 'NASDAQ', ['Advanced Micro Devices']],
  ['CRM', 'Salesforce Inc.', 'NYSE', ['Salesforce']],
  ['ORCL', 'Oracle Corporation', 'NYSE', ['Oracle']],
  ['KO', 'Coca-Cola Co.', 'NYSE', ['Coca-Cola', 'Coca Cola', 'Coke']],
  ['PEP', 'PepsiCo Inc.', 'NASDAQ', ['PepsiCo', 'Pepsi']],
  ['ADBE', 'Adobe Inc.', 'NASDAQ', ['Adobe']],
  ['BAC', 'Bank of America Corp.', 'NYSE', ['Bank of America', 'BofA']],
  ['DIS', 'Walt Disney Co.', 'NYSE', ['Walt Disney', 'Disney']],
  ['CSCO', 'Cisco Systems Inc.', 'NASDAQ', ['Cisco']],
  ['MCD', "McDonald's Corporation", 'NYSE', ["McDonald's", 'McDonalds']],
  ['INTC', 'Intel Corporation', 'NASDAQ', ['Intel']],
  ['QCOM', 'Qualcomm Incorporated', 'NASDAQ', ['Qualcomm']],
  ['TMO', 'Thermo Fisher Scientific Inc.', 'NYSE', ['Thermo Fisher']],
  ['ABT', 'Abbott Laboratories', 'NYSE', ['Abbott']],
  ['TXN', 'Texas Instruments Incorporated', 'NASDAQ', ['Texas Instruments']],
  ['AMGN', 'Amgen Inc.', 'NASDAQ', ['Amgen']],
  ['PM', 'Philip Morris International Inc.', 'NYSE', ['Philip Morris'], { bareTicker: false }],
  ['NKE', 'Nike Inc.', 'NYSE', ['Nike']],
  ['CAT', 'Caterpillar Inc.', 'NYSE', ['Caterpillar']],
  ['IBM', 'International Business Machines Corporation', 'NYSE', ['IBM', 'International Business Machines']],
  ['GE', 'GE Aerospace', 'NYSE', ['GE Aerospace', 'General Electric']],
  ['BA', 'Boeing Co.', 'NYSE', ['Boeing']],
  ['GS', 'Goldman Sachs Group Inc.', 'NYSE', ['Goldman Sachs', 'Goldman']],
  ['MS', 'Morgan Stanley', 'NYSE', ['Morgan Stanley']],
  ['BLK', 'BlackRock Inc.', 'NYSE', ['BlackRock']],
  ['C', 'Citigroup Inc.', 'NYSE', ['Citigroup', 'Citi'], {
    ambiguous: true,
    bareTicker: false,
    formalAliases: ['Citigroup', 'Citi'],
  }],
  ['WFC', 'Wells Fargo & Co.', 'NYSE', ['Wells Fargo']],
  ['PFE', 'Pfizer Inc.', 'NYSE', ['Pfizer']],
  ['MRK', 'Merck & Co. Inc.', 'NYSE', ['Merck']],
  ['CVX', 'Chevron Corporation', 'NYSE', ['Chevron']],
  ['COP', 'ConocoPhillips', 'NYSE', ['ConocoPhillips']],
  ['SLB', 'SLB', 'NYSE', ['Schlumberger']],
  ['NEE', 'NextEra Energy Inc.', 'NYSE', ['NextEra Energy', 'NextEra']],
  ['DUK', 'Duke Energy Corporation', 'NYSE', ['Duke Energy']],
  ['SO', 'Southern Co.', 'NYSE', ['Southern Company'], { bareTicker: false }],
  ['LIN', 'Linde plc', 'NASDAQ', ['Linde']],
  ['UPS', 'United Parcel Service Inc.', 'NYSE', ['United Parcel Service', 'UPS']],
  ['FDX', 'FedEx Corporation', 'NYSE', ['FedEx']],
  ['T', 'AT&T Inc.', 'NYSE', ['AT&T'], { bareTicker: false }],
  ['VZ', 'Verizon Communications Inc.', 'NYSE', ['Verizon']],
  ['TMUS', 'T-Mobile US Inc.', 'NASDAQ', ['T-Mobile', 'T-Mobile US']],
  ['CMCSA', 'Comcast Corporation', 'NASDAQ', ['Comcast']],
  ['CHTR', 'Charter Communications Inc.', 'NASDAQ', ['Charter Communications', 'Spectrum']],
  ['SBUX', 'Starbucks Corporation', 'NASDAQ', ['Starbucks']],
  ['LOW', "Lowe's Companies Inc.", 'NYSE', ["Lowe's", 'Lowes'], { bareTicker: false }],
  ['TGT', 'Target Corp.', 'NYSE', ['Target'], {
    ambiguous: true,
    bareTicker: false,
    formalAliases: ['Target Corporation'],
  }],
  ['F', 'Ford Motor Co.', 'NYSE', ['Ford'], {
    ambiguous: true,
    bareTicker: false,
    formalAliases: ['Ford Motor', 'Ford Motor Company'],
  }],
  ['GM', 'General Motors Co.', 'NYSE', ['General Motors']],
  ['RIVN', 'Rivian Automotive Inc.', 'NASDAQ', ['Rivian']],
  ['COIN', 'Coinbase Global Inc.', 'NASDAQ', ['Coinbase'], { bareTicker: false }],
  ['PYPL', 'PayPal Holdings Inc.', 'NASDAQ', ['PayPal']],
  ['SQ', 'Block Inc.', 'NYSE', ['Block'], {
    ambiguous: true,
    formalAliases: ['Block Inc'],
  }],
  ['SHOP', 'Shopify Inc.', 'NYSE', ['Shopify'], { bareTicker: false }],
  ['UBER', 'Uber Technologies Inc.', 'NYSE', ['Uber']],
  ['ABNB', 'Airbnb Inc.', 'NASDAQ', ['Airbnb']],
  ['BKNG', 'Booking Holdings Inc.', 'NASDAQ', ['Booking Holdings', 'Booking.com']],
  ['MAR', 'Marriott International Inc.', 'NASDAQ', ['Marriott']],
  ['DAL', 'Delta Air Lines Inc.', 'NYSE', ['Delta Air Lines', 'Delta'], {
    ambiguous: true,
    formalAliases: ['Delta Air Lines', 'Delta Air'],
  }],
  ['UAL', 'United Airlines Holdings Inc.', 'NASDAQ', ['United Airlines']],
  ['LUV', 'Southwest Airlines Co.', 'NYSE', ['Southwest Airlines']],
  ['CCL', 'Carnival Corp.', 'NYSE', ['Carnival Cruise Line', 'Carnival Cruises', 'Carnival'], {
    ambiguous: true,
    formalAliases: ['Carnival Corporation', 'Carnival Cruise Line', 'Carnival Cruises'],
  }],
  ['RCL', 'Royal Caribbean Cruises Ltd.', 'NYSE', ['Royal Caribbean']],

  // ---- industrials, defence, health, consumer -------------------------------
  ['LMT', 'Lockheed Martin Corporation', 'NYSE', ['Lockheed Martin']],
  ['RTX', 'RTX Corporation', 'NYSE', ['Raytheon']],
  ['NOC', 'Northrop Grumman Corporation', 'NYSE', ['Northrop Grumman']],
  ['GD', 'General Dynamics Corporation', 'NYSE', ['General Dynamics']],
  ['MMM', '3M Co.', 'NYSE', ['3M']],
  ['HON', 'Honeywell International Inc.', 'NASDAQ', ['Honeywell']],
  ['DE', 'Deere & Co.', 'NYSE', ['John Deere', 'Deere'], { bareTicker: false }],
  ['EMR', 'Emerson Electric Co.', 'NYSE', ['Emerson Electric']],
  ['ETN', 'Eaton Corporation plc', 'NYSE', ['Eaton']],
  ['ACN', 'Accenture plc', 'NYSE', ['Accenture']],
  ['NOW', 'ServiceNow Inc.', 'NYSE', ['ServiceNow'], { bareTicker: false }],
  ['INTU', 'Intuit Inc.', 'NASDAQ', ['Intuit']],
  ['SNOW', 'Snowflake Inc.', 'NYSE', ['Snowflake'], { bareTicker: false }],
  ['PLTR', 'Palantir Technologies Inc.', 'NASDAQ', ['Palantir']],
  ['PANW', 'Palo Alto Networks Inc.', 'NASDAQ', ['Palo Alto Networks']],
  ['CRWD', 'CrowdStrike Holdings Inc.', 'NASDAQ', ['CrowdStrike']],
  ['MU', 'Micron Technology Inc.', 'NASDAQ', ['Micron']],
  ['AMAT', 'Applied Materials Inc.', 'NASDAQ', ['Applied Materials']],
  ['LRCX', 'Lam Research Corporation', 'NASDAQ', ['Lam Research']],
  ['KLAC', 'KLA Corporation', 'NASDAQ', ['KLA']],
  ['TSM', 'Taiwan Semiconductor Manufacturing Co.', 'NYSE', ['Taiwan Semiconductor', 'TSMC']],
  ['ASML', 'ASML Holding N.V.', 'NASDAQ', ['ASML']],
  ['BABA', 'Alibaba Group Holding Ltd.', 'NYSE', ['Alibaba']],
  ['NVO', 'Novo Nordisk A/S', 'NYSE', ['Novo Nordisk']],
  ['GILD', 'Gilead Sciences Inc.', 'NASDAQ', ['Gilead Sciences', 'Gilead']],
  ['VRTX', 'Vertex Pharmaceuticals Inc.', 'NASDAQ', ['Vertex Pharmaceuticals']],
  ['REGN', 'Regeneron Pharmaceuticals Inc.', 'NASDAQ', ['Regeneron']],
  ['MRNA', 'Moderna Inc.', 'NASDAQ', ['Moderna']],
  ['CI', 'Cigna Group', 'NYSE', ['Cigna']],
  ['CVS', 'CVS Health Corp.', 'NYSE', ['CVS Health', 'CVS']],
  ['MDT', 'Medtronic plc', 'NYSE', ['Medtronic']],
  ['SYK', 'Stryker Corporation', 'NYSE', ['Stryker']],
  ['BSX', 'Boston Scientific Corporation', 'NYSE', ['Boston Scientific']],
  ['DHR', 'Danaher Corporation', 'NYSE', ['Danaher']],
  ['BMY', 'Bristol-Myers Squibb Co.', 'NYSE', ['Bristol-Myers Squibb', 'Bristol Myers Squibb']],
  ['MO', 'Altria Group Inc.', 'NYSE', ['Altria'], { bareTicker: false }],
  ['KHC', 'Kraft Heinz Co.', 'NASDAQ', ['Kraft Heinz']],
  ['MDLZ', 'Mondelez International Inc.', 'NASDAQ', ['Mondelez']],
  ['CL', 'Colgate-Palmolive Co.', 'NYSE', ['Colgate-Palmolive', 'Colgate'], { bareTicker: false }],
  ['KMB', 'Kimberly-Clark Corporation', 'NASDAQ', ['Kimberly-Clark']],
  ['GIS', 'General Mills Inc.', 'NYSE', ['General Mills'], { bareTicker: false }],
  ['HSY', 'Hershey Co.', 'NYSE', ['Hershey']],
  ['STZ', 'Constellation Brands Inc.', 'NYSE', ['Constellation Brands']],
  ['YUM', 'Yum! Brands Inc.', 'NYSE', ['Yum Brands', 'KFC', 'Taco Bell'], { bareTicker: false }],
  ['CMG', 'Chipotle Mexican Grill Inc.', 'NYSE', ['Chipotle']],
  ['DPZ', "Domino's Pizza Inc.", 'NASDAQ', ["Domino's", 'Dominos']],
  ['SPOT', 'Spotify Technology S.A.', 'NYSE', ['Spotify'], { bareTicker: false }],
  ['PINS', 'Pinterest Inc.', 'NYSE', ['Pinterest'], { bareTicker: false }],
  ['NET', 'Cloudflare Inc.', 'NYSE', ['Cloudflare'], { bareTicker: false }],
  ['DDOG', 'Datadog Inc.', 'NASDAQ', ['Datadog']],
  ['MDB', 'MongoDB Inc.', 'NASDAQ', ['MongoDB']],
  ['TEAM', 'Atlassian Corporation', 'NASDAQ', ['Atlassian'], { bareTicker: false }],
  ['WDAY', 'Workday Inc.', 'NASDAQ', ['Workday']],
  ['ADI', 'Analog Devices Inc.', 'NASDAQ', ['Analog Devices']],
  ['MRVL', 'Marvell Technology Inc.', 'NASDAQ', ['Marvell']],
  ['ARM', 'Arm Holdings plc', 'NASDAQ', ['Arm Holdings'], { bareTicker: false }],
  ['SMCI', 'Super Micro Computer Inc.', 'NASDAQ', ['Super Micro', 'Supermicro']],
  ['DELL', 'Dell Technologies Inc.', 'NYSE', ['Dell']],
  ['HPQ', 'HP Inc.', 'NYSE', ['HP']],
  ['EBAY', 'eBay Inc.', 'NASDAQ', ['eBay']],
  ['ETSY', 'Etsy Inc.', 'NASDAQ', ['Etsy']],
];

/** @typedef {{ticker:string,name:string,exchange:string,aliases:string[],ambiguous?:boolean,formalAliases?:string[],bareTicker?:boolean}} Company */

/** @type {ReadonlyArray<Company>} */
export const COMPANIES = Object.freeze(
  RAW.map(([ticker, name, exchange, aliases = [], extra = {}]) =>
    Object.freeze({
      ticker,
      name,
      exchange,
      aliases: Object.freeze([...aliases]),
      ...extra,
    }),
  ),
);

// Ordered roughly by size; 80 names is plenty for an offline fallback directory.
/** @type {ReadonlyArray<{ticker:string,name:string,exchange:string}>} */
export const TOP_COMPANIES = Object.freeze(
  COMPANIES.slice(0, 80).map((c) => Object.freeze({ ticker: c.ticker, name: c.name, exchange: c.exchange })),
);

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

const WORD_LEFT = '(?<![A-Za-z0-9])';
const WORD_RIGHT = '(?![A-Za-z0-9])';
const EXCHANGES = 'NASDAQ|NYSE|NYSE American|AMEX|NASDAQGS|NASDAQCM';

function normalizeText(input) {
  return String(input || '')
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Turn a display name into a tolerant, word-bounded regex fragment. */
function literalPattern(text) {
  const tokens = text.split(/(\s+|[.,&'!/])/);
  let out = '';
  for (const token of tokens) {
    if (!token) continue;
    if (/^\s+$/.test(token)) out += '\\s+';
    else if (token === '.') out += '\\.?';
    else if (token === ',') out += ',?';
    else if (token === '&') out += '(?:&|and)';
    else if (token === "'") out += "['\u2019]?";
    else if (token === '!') out += '!?';
    else if (token === '/') out += '\\/';
    else out += escapeRegex(token);
  }
  return out;
}

function compileName(value) {
  return new RegExp(WORD_LEFT + literalPattern(value) + WORD_RIGHT, 'i');
}

/**
 * All-caps aliases such as UPS / IBM / AT&T are matched case-sensitively so
 * ordinary lowercase English words do not trigger them.
 */
function compileAlias(value) {
  const caseSensitive = /^[A-Z0-9&!'.\-\s]+$/.test(value);
  return new RegExp(WORD_LEFT + literalPattern(value) + WORD_RIGHT, caseSensitive ? '' : 'i');
}

const DETECT_INDEX = COMPANIES.map((company, index) => {
  const tickerCore = escapeRegex(company.ticker).replace(/\\\./g, '\\.?');
  const tickerRes = [];
  tickerRes.push(new RegExp('\\$\\s?' + tickerCore + WORD_RIGHT));
  if (company.ticker.length === 1) {
    tickerRes.push(new RegExp('\\((?:' + EXCHANGES + ')\\s*:?\\s*' + tickerCore + '\\)', 'i'));
  } else {
    tickerRes.push(new RegExp('\\((?:' + EXCHANGES + ')?\\s*:?\\s*' + tickerCore + '\\)', 'i'));
    if (company.bareTicker !== false) {
      tickerRes.push(new RegExp(WORD_LEFT + tickerCore + WORD_RIGHT));
    }
  }

  const legalNames = [company.name, ...(company.formalAliases || [])];
  const nameRes = legalNames.map(compileName);
  const aliasRes = company.ambiguous ? [] : (company.aliases || []).map(compileAlias);

  return { company, index, tickerRes, nameRes, aliasRes };
});

/**
 * Find US-listed companies mentioned in a block of text.
 *
 * @param {string} text
 * @param {{max?:number}} [options]
 * @returns {{ticker:string,name:string,score:number}[]} best matches first
 */
function firstMatchIndex(regexes, text) {
  let earliest = Number.POSITIVE_INFINITY;
  for (const re of regexes) {
    const match = re.exec(text);
    if (match && match.index < earliest) earliest = match.index;
  }
  return earliest;
}

export function detectCompanies(text, options = {}) {
  const haystack = normalizeText(text);
  if (!haystack || haystack.length < 3) return [];
  const max = Number.isInteger(options.max) && options.max > 0 ? options.max : 3;

  const matches = [];
  for (const entry of DETECT_INDEX) {
    let score = 0;
    let position = Number.POSITIVE_INFINITY;

    const tickerIndex = firstMatchIndex(entry.tickerRes, haystack);
    if (tickerIndex !== Number.POSITIVE_INFINITY) {
      score = 4;
      position = tickerIndex;
    } else {
      const nameIndex = firstMatchIndex(entry.nameRes, haystack);
      if (nameIndex !== Number.POSITIVE_INFINITY) {
        score = 3;
        position = nameIndex;
      } else {
        const aliasIndex = firstMatchIndex(entry.aliasRes, haystack);
        if (aliasIndex !== Number.POSITIVE_INFINITY) {
          score = 1;
          position = aliasIndex;
        }
      }
    }

    if (score > 0) {
      matches.push({
        ticker: entry.company.ticker,
        name: entry.company.name,
        score,
        position,
        index: entry.index,
      });
    }
  }

  // Strongest match first; among equals, whichever company is mentioned first
  // (typically the subject of the headline), then dictionary order.
  matches.sort((a, b) => b.score - a.score || a.position - b.position || a.index - b.index);
  return matches.slice(0, max).map(({ ticker, name, score }) => ({ ticker, name, score }));
}

/** Look a company up by exact ticker (case-insensitive). */
export function getCompanyByTicker(ticker) {
  if (!ticker) return null;
  const wanted = String(ticker).trim().toUpperCase();
  return COMPANIES.find((c) => c.ticker.toUpperCase() === wanted) || null;
}

function squash(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const LEGAL_SUFFIX = /\b(incorporated|inc|corp|corporation|company|co|ltd|limited|plc|holdings|holding|group|n v|s a|a s)\b\.?/gi;

/** "JPMorgan Chase & Co." -> "jpmorgan chase"; used for query + relevance matching. */
export function shortCompanyName(name) {
  return squash(String(name || '').replace(LEGAL_SUFFIX, ' '));
}

/**
 * Best-effort company lookup for a free-text query (used when the online symbol
 * directory is unavailable). Exact ticker wins, then name/alias prefix matches.
 *
 * @param {string} query
 * @returns {Company|null}
 */
export function findCompany(query) {
  const raw = String(query || '').trim();
  if (!raw) return null;

  const exactTicker = getCompanyByTicker(raw);
  if (exactTicker) return exactTicker;

  const q = squash(raw);
  if (!q) return null;

  let best = null;
  let bestScore = 0;

  for (const company of COMPANIES) {
    const forms = [company.name, ...(company.formalAliases || []), ...(company.aliases || [])];
    let score = 0;
    for (const form of forms) {
      const s = squash(form);
      if (!s) continue;
      let candidate = 0;
      if (s === q) candidate = 100;
      else if (s.startsWith(q)) candidate = 80;
      else if (q.startsWith(s) && s.length >= 4) candidate = 60;
      else if (q.length >= 3 && s.includes(q)) candidate = 40;
      if (candidate > score) score = candidate;
    }
    if (score > bestScore) {
      bestScore = score;
      best = company;
    }
  }

  return bestScore >= 40 ? best : null;
}


// Broad sector labels used by the news filters.
const SECTOR_GROUPS = Object.freeze({
  Technology: 'AAPL MSFT NVDA AVGO AMD CRM ORCL ADBE CSCO INTC QCOM TXN IBM ACN NOW INTU SNOW PLTR PANW CRWD MU AMAT LRCX KLAC ADI MRVL ARM SMCI DELL HPQ TSM ASML NET DDOG MDB TEAM WDAY',
  'Communication Services': 'GOOGL META NFLX DIS T VZ TMUS CMCSA CHTR SPOT PINS',
  'Consumer Discretionary': 'AMZN TSLA HD MCD NKE LOW TGT SBUX BKNG ABNB MAR DAL UAL LUV CCL RCL F GM RIVN EBAY ETSY YUM CMG DPZ SHOP BABA UBER',
  'Consumer Staples': 'COST PG KO PEP WMT PM MO KHC MDLZ CL KMB GIS HSY STZ',
  Financials: 'BRK.B JPM V MA BAC GS MS BLK C WFC COIN PYPL SQ',
  'Health Care': 'LLY UNH JNJ TMO ABT AMGN PFE MRK GILD VRTX REGN MRNA CI CVS MDT SYK BSX DHR BMY NVO',
  Energy: 'XOM CVX COP SLB',
  Industrials: 'GE BA CAT UPS FDX LMT RTX NOC GD HON DE EMR ETN MMM',
  Materials: 'LIN',
  Utilities: 'NEE DUK SO',
});

/** @type {Readonly<Record<string,string>>} */
export const SECTOR_BY_TICKER = Object.freeze(
  Object.fromEntries(
    Object.entries(SECTOR_GROUPS).flatMap(([sector, tickers]) =>
      tickers.split(' ').map((ticker) => [ticker, sector]),
    ),
  ),
);

export function sectorForTicker(ticker) {
  return SECTOR_BY_TICKER[String(ticker || '').toUpperCase()] || null;
}


export default COMPANIES;
