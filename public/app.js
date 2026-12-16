(() => {
  "use strict";

  /* ---------------------------------------------------------
     Constants & state
     --------------------------------------------------------- */

  const PAGE = document.body.dataset.page || "markets";
  const IS_NEWS_PAGE = ["companies", "sentiment", "world"].includes(PAGE);

  const API_BASE =
    (typeof window.__TAPE_API_BASE__ === "string"
      ? window.__TAPE_API_BASE__.replace(/\/+$/, "")
      : "") + "/api";

  const NEWS_REFRESH_MS = 5 * 60 * 1000;
  const MARKET_REFRESH_MS = 60 * 1000;

  const PAGE_META = {
    companies: {
      category: "companies",
      feedLabel: "US company wire",
      empty: "Try another ticker, a company name, or refresh in a moment.",
    },
    sentiment: {
      category: "sentiment",
      feedLabel: "Macro & policy wire",
      empty: "Try another theme, or refresh in a moment.",
    },
    world: {
      category: "world",
      feedLabel: "Global briefing",
      empty: "Refresh in a moment to scan the global wires again.",
    },
  };

  const priceFormatter = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const signedFormatter = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    signDisplay: "always",
  });

  const shortDateFormatter = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  });

  const absoluteTimeFormatter = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  const weekdayFormatter = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
  });

  const nyClockFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  const MARKET_SESSIONS = Object.freeze([
    { id: "us", label: "New York", timeZone: "America/New_York", open: 570, close: 960, breaks: [] },
    { id: "europe", label: "Europe", timeZone: "Europe/Amsterdam", open: 540, close: 1050, breaks: [] },
    {
      id: "asia",
      label: "Asia-Pacific",
      timeZone: "Asia/Tokyo",
      open: 540,
      close: 900,
      breaks: [[690, 750]],
    },
  ]);

  const marketClockFormatters = new Map();
  function marketClockFormatter(timeZone) {
    if (!marketClockFormatters.has(timeZone)) {
      marketClockFormatters.set(
        timeZone,
        new Intl.DateTimeFormat("en-US", {
          timeZone,
          weekday: "short",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        })
      );
    }
    return marketClockFormatters.get(timeZone);
  }

  const FILTER_TERMS = {
    "fed & rates": ["fed", "rate", "fomc", "central bank", "monetary"],
    banks: ["bank", "lender", "credit"],
    inflation: ["inflation", "cpi", "pce", "prices"],
    government: [
      "government",
      "fiscal",
      "congress",
      "senate",
      "white house",
      "treasury",
      "policy",
      "regulation",
      "deficit",
    ],
  };

  const MARKET_PERIODS = ["1D", "1Y", "5Y", "10Y"];
  const PERIOD_YEARS = { "1Y": 1, "5Y": 5, "10Y": 10 };

  const INDEX_CODES = {
    "^GSPC": "SPX",
    "^IXIC": "COMP",
    "^DJI": "DJI",
    "^RUT": "RUT",
  };

  const ARROW_SVG =
    '<svg viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M3.4 8.6 8.6 3.4M4.6 3.4h4v4" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  let headerResizeObserver = null;

  const state = {
    market: {
      data: null,
      loading: false,
      controller: null,
      lastLoad: 0,
      retryPending: false,
      periods: new Map(),
      ratePeriod: "1D",
    },
    news: {
      data: null,
      loading: false,
      controller: null,
      lastLoad: 0,
      queryValue: null,
      filter: "all",
      filters: {
        source: "all",
        date: "all",
        sector: "all",
        watchlist: false,
      },
      retryPending: false,
    },
    search: {
      results: [],
      active: -1,
      controller: null,
      timer: null,
      requestId: 0,
    },
    watchlist: {},
  };

  const WATCHLIST_KEY = "tape.watchlist.v1";

  function loadWatchlist() {
    try {
      const raw = window.localStorage.getItem(WATCHLIST_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveWatchlist() {
    try {
      window.localStorage.setItem(WATCHLIST_KEY, JSON.stringify(state.watchlist));
    } catch {
      // Private mode or blocked storage: the watchlist still works for this page.
    }
  }

  function isWatched(symbol) {
    return Boolean(symbol && state.watchlist[String(symbol)]);
  }

  function watchButtonMarkup(symbol, name, kind) {
    if (!symbol) return "";
    const watched = isWatched(symbol);
    const label = watched ? `Remove ${name || symbol} from watchlist` : `Add ${name || symbol} to watchlist`;
    return `<button class="watch-toggle${watched ? " is-active" : ""}" type="button" data-watch-toggle data-watch-symbol="${escapeHTML(
      symbol
    )}" data-watch-name="${escapeHTML(name || symbol)}" data-watch-kind="${escapeHTML(
      kind || "asset"
    )}" aria-pressed="${watched}" aria-label="${escapeHTML(label)}" title="${escapeHTML(label)}">${
      watched ? "★" : "☆"
    }</button>`;
  }

  function refreshWatchlistButtons() {
    $$("[data-watch-toggle]").forEach((button) => {
      const watched = isWatched(button.dataset.watchSymbol);
      button.classList.toggle("is-active", watched);
      button.setAttribute("aria-pressed", String(watched));
      button.textContent = watched ? "★" : "☆";
      const name = button.dataset.watchName || button.dataset.watchSymbol;
      const label = watched ? `Remove ${name} from watchlist` : `Add ${name} to watchlist`;
      button.setAttribute("aria-label", label);
      button.title = label;
    });
    $$("#news-watchlist-count").forEach((node) => {
      node.textContent = String(Object.keys(state.watchlist).length);
    });
  }

  function handleWatchlistClick(event) {
    const button = event.target.closest("[data-watch-toggle]");
    if (!button) return;
    event.preventDefault();
    const symbol = button.dataset.watchSymbol;
    if (!symbol) return;
    if (state.watchlist[symbol]) {
      delete state.watchlist[symbol];
    } else {
      state.watchlist[symbol] = {
        symbol,
        name: button.dataset.watchName || symbol,
        kind: button.dataset.watchKind || "asset",
      };
    }
    saveWatchlist();
    refreshWatchlistButtons();
    if (IS_NEWS_PAGE && state.news.data && state.news.filters.watchlist) {
      refreshNewsView();
    }
  }

  /* ---------------------------------------------------------
     Small utilities
     --------------------------------------------------------- */

  function $(selector, root = document) {
    return root.querySelector(selector);
  }

  function $$(selector, root = document) {
    return Array.from(root.querySelectorAll(selector));
  }

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => {
      switch (character) {
        case "&":
          return "&amp;";
        case "<":
          return "&lt;";
        case ">":
          return "&gt;";
        case '"':
          return "&quot;";
        default:
          return "&#39;";
      }
    });
  }

  function safeUrl(value) {
    try {
      const parsed = new URL(String(value || ""), window.location.origin);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.href;
      }
    } catch {
      // Invalid URLs are rendered as inert links.
    }
    return "#";
  }

  function isBlank(value) {
    return value === null || value === undefined || value === "";
  }

  function asNumber(value, fallback = 0) {
    if (isBlank(value)) return fallback;
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function formatPrice(value) {
    if (isBlank(value)) return "—";
    const number = Number(value);
    return Number.isFinite(number) ? priceFormatter.format(number) : "—";
  }

  function formatNumber(value, decimals = 2) {
    if (isBlank(value)) return "—";
    const number = Number(value);
    if (!Number.isFinite(number)) return "—";
    return new Intl.NumberFormat("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(number);
  }

  function formatQuotePrice(item) {
    const decimals = Number.isInteger(item.decimals) ? item.decimals : 2;
    const prefix = item.pricePrefix || "";
    return `${prefix}${formatNumber(item.price, decimals)}`;
  }

  function formatPercent(value) {
    if (isBlank(value)) return "—";
    const number = Number(value);
    return Number.isFinite(number) ? `${signedFormatter.format(number)}%` : "—";
  }

  function formatAbsolutePercent(value) {
    if (isBlank(value)) return "—";
    const number = Number(value);
    return Number.isFinite(number)
      ? `${priceFormatter.format(Math.abs(number))}%`
      : "—";
  }

  function formatPoints(value) {
    if (isBlank(value)) return "—";
    const number = Number(value);
    return Number.isFinite(number) ? `${signedFormatter.format(number)} pts` : "—";
  }

  function effectivePercent(index) {
    return asNumber(
      index.changePercent,
      isBlank(index.price) || isBlank(index.previousClose) || !Number(index.previousClose)
        ? 0
        : ((Number(index.price) - Number(index.previousClose)) /
            Number(index.previousClose)) *
            100
    );
  }

  function trendFor(value) {
    if (value > 0.00001) return "up";
    if (value < -0.00001) return "down";
    return "flat";
  }

  function relativeTime(value) {
    const timestamp = Date.parse(value || "");
    if (!Number.isFinite(timestamp)) return "";

    const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
    if (seconds < 45) return "just now";

    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min ago`;

    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} hr${hours === 1 ? "" : "s"} ago`;

    const days = Math.floor(hours / 24);
    if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;

    return shortDateFormatter.format(new Date(timestamp));
  }

  function absoluteTime(value) {
    const timestamp = Date.parse(value || "");
    return Number.isFinite(timestamp)
      ? absoluteTimeFormatter.format(new Date(timestamp))
      : "";
  }

  function startOfDay(date) {
    const copy = new Date(date);
    copy.setHours(0, 0, 0, 0);
    return copy;
  }

  function dayHeading(value) {
    const timestamp = Date.parse(value || "");
    if (!Number.isFinite(timestamp)) return "Latest";

    const date = new Date(timestamp);
    const today = startOfDay(new Date());
    const target = startOfDay(date);
    const difference = Math.round((today - target) / 86400000);
    const monthDay = shortDateFormatter.format(date);

    if (difference === 0) return `Today · ${monthDay}`;
    if (difference === 1) return `Yesterday · ${monthDay}`;
    if (difference > 1 && difference < 7) {
      return `${weekdayFormatter.format(date)} · ${monthDay}`;
    }
    return `${weekdayFormatter.format(date)} · ${monthDay}`;
  }

  function dateGroupKey(value) {
    const timestamp = Date.parse(value || "");
    if (!Number.isFinite(timestamp)) return "undated";
    const date = new Date(timestamp);
    return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
  }

  function hueFromString(value) {
    let hash = 0;
    const text = String(value || "tape");
    for (let index = 0; index < text.length; index += 1) {
      hash = (hash * 31 + text.charCodeAt(index)) % 360;
    }
    return Math.abs(hash);
  }

  function sourceMonogram(source) {
    const clean = String(source || "Tape").replace(/^the\s+/i, "").trim();
    const letter = clean.match(/[a-z0-9]/i);
    return letter ? letter[0].toUpperCase() : "•";
  }

  function pluralize(count, singular, plural = `${singular}s`) {
    return `${count} ${count === 1 ? singular : plural}`;
  }

  function debounce(callback, wait) {
    let timer = null;
    return (...args) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => callback(...args), wait);
    };
  }

  function getJson(path, options = {}) {
    return fetch(`${API_BASE}${path}`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: options.signal,
    }).then(async (response) => {
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        // The error below is more useful than a JSON parse error.
      }

      if (!response.ok) {
        const error = new Error(
          payload && payload.error
            ? payload.error
            : `Request failed with status ${response.status}`
        );
        error.status = response.status;
        error.detail = payload && payload.detail;
        throw error;
      }
      return payload;
    });
  }

  function showDemoBanner(payload) {
    if (!payload || !payload.demo) return;
    const banner = $("#demo-banner");
    if (banner) banner.hidden = false;
  }

  function logWarnings(payload) {
    if (payload && Array.isArray(payload.warnings) && payload.warnings.length) {
      console.info("[TAPE] Source warnings:", payload.warnings);
    }
  }

  /* ---------------------------------------------------------
     Clock & market session
     --------------------------------------------------------- */

  function getNewYorkTime(now = new Date()) {
    const parts = nyClockFormatter.formatToParts(now);
    const values = {};
    parts.forEach((part) => {
      values[part.type] = part.value;
    });

    return {
      weekday: values.weekday || "Mon",
      hour: Number(values.hour || 0),
      minute: Number(values.minute || 0),
      second: Number(values.second || 0),
    };
  }

  function getSession(now = new Date()) {
    const time = getNewYorkTime(now);
    const minutes = time.hour * 60 + time.minute;
    const isWeekday = !["Sat", "Sun"].includes(time.weekday);

    let key = "closed";
    let label = "Market closed";
    let short = "Closed";

    if (isWeekday && minutes >= 240 && minutes < 570) {
      key = "pre";
      label = "Pre-market";
      short = "Pre-market";
    } else if (isWeekday && minutes >= 570 && minutes < 960) {
      key = "open";
      label = "Market open";
      short = "Open";
    } else if (isWeekday && minutes >= 960 && minutes < 1200) {
      key = "after";
      label = "After-hours";
      short = "After-hours";
    }

    let next = "Opens tomorrow · 9:30 AM ET";
    if (isWeekday && minutes >= 570 && minutes < 960) {
      next = "Closes today · 4:00 PM ET";
    } else if (isWeekday && minutes >= 240 && minutes < 570) {
      next = "Opens today · 9:30 AM ET";
    } else if (isWeekday && minutes >= 960 && minutes < 1200) {
      next = "After-hours end · 8:00 PM ET";
    } else if (isWeekday && minutes < 240) {
      next = "Pre-market · 4:00 AM ET";
    } else if (time.weekday === "Fri" || time.weekday === "Sat") {
      next = "Opens Monday · 9:30 AM ET";
    } else if (time.weekday === "Sun") {
      next = "Opens tomorrow · 9:30 AM ET";
    }

    return {
      ...time,
      minutes,
      key,
      label,
      short,
      next,
      clock: `${String(time.hour).padStart(2, "0")}:${String(
        time.minute
      ).padStart(2, "0")}:${String(time.second).padStart(2, "0")}`,
      headerClock: `${String(time.hour).padStart(2, "0")}:${String(
        time.minute
      ).padStart(2, "0")}`,
    };
  }

  function getMarketTime(timeZone, now = new Date()) {
    const parts = marketClockFormatter(timeZone).formatToParts(now);
    const values = {};
    parts.forEach((part) => {
      values[part.type] = part.value;
    });
    return {
      weekday: values.weekday || "Mon",
      hour: Number(values.hour || 0),
      minute: Number(values.minute || 0),
    };
  }

  function clockLabel(totalMinutes) {
    return `${String(Math.floor(totalMinutes / 60)).padStart(2, "0")}:${String(
      totalMinutes % 60
    ).padStart(2, "0")}`;
  }

  function marketSessionStatus(definition, now = new Date()) {
    const time = getMarketTime(definition.timeZone, now);
    const minutes = time.hour * 60 + time.minute;
    const isWeekday = !["Sat", "Sun"].includes(time.weekday);
    if (!isWeekday) {
      return { key: "closed", status: "Closed", next: "weekend" };
    }
    const breakActive = definition.breaks.some(
      ([start, end]) => minutes >= start && minutes < end
    );
    if (minutes < definition.open) {
      return { key: "closed", status: "Closed", next: `opens ${clockLabel(definition.open)}` };
    }
    if (minutes >= definition.close) {
      return { key: "closed", status: "Closed", next: `opens ${clockLabel(definition.open)}` };
    }
    if (breakActive) {
      const nextBreak = definition.breaks.find(
        ([start, end]) => minutes >= start && minutes < end
      );
      return {
        key: "lunch",
        status: "Lunch",
        next: `resumes ${clockLabel(nextBreak ? nextBreak[1] : definition.close)}`,
      };
    }
    const upcomingBreak = definition.breaks.find(([start]) => minutes < start);
    if (upcomingBreak) {
      return {
        key: "open",
        status: "Open",
        next: `break ${clockLabel(upcomingBreak[0])}`,
      };
    }
    return { key: "open", status: "Open", next: `closes ${clockLabel(definition.close)}` };
  }

  function updateMarketSessions(now = new Date()) {
    const container = $("#market-sessions");
    if (!container) return;
    MARKET_SESSIONS.forEach((definition) => {
      const row = container.querySelector(`[data-market-session="${definition.id}"]`);
      if (!row) return;
      const state = marketSessionStatus(definition, now);
      row.classList.toggle("is-open", state.key === "open");
      row.classList.toggle("is-lunch", state.key === "lunch");
      const status = row.querySelector("[data-market-session-status]");
      const next = row.querySelector("[data-market-session-next]");
      if (status) status.textContent = state.status;
      if (next) next.textContent = state.next ? `· ${state.next}` : "";
      row.title = `${definition.label} · ${definition.timeZone.replace("_", " ")} · regular weekday hours`;
    });
  }

  function updateClock() {
    const session = getSession();
    updateMarketSessions();
    const headerClock = $("#header-clock");
    const headerMarket = $("#header-market");
    const headerLight = $("#header-light");

    if (headerClock) headerClock.textContent = `New York ${session.headerClock}`;
    if (headerMarket) headerMarket.textContent = session.short;
    if (headerLight) {
      headerLight.classList.toggle("is-open", session.key === "open");
      headerLight.classList.toggle("is-pre", session.key === "pre");
    }

    const clock = $("#ny-clock");
    const sessionLabel = $("#session-label");
    const sessionPill = $("#session-pill");
    const nextEvent = $("#next-event");

    if (clock) clock.textContent = session.clock;
    if (sessionLabel) sessionLabel.textContent = session.label;
    if (sessionPill) {
      sessionPill.classList.toggle("is-open", session.key === "open");
      sessionPill.classList.toggle("is-pre", session.key === "pre");
    }
    if (nextEvent) nextEvent.textContent = session.next;
  }

  function updateRelativeTimes() {
    $$(".news-time[data-time]").forEach((element) => {
      element.textContent = relativeTime(element.dataset.time);
      const absolute = absoluteTime(element.dataset.time);
      if (absolute) element.title = absolute;
    });

    const lastScan = $("#last-scan");
    if (lastScan && lastScan.dataset.time && !lastScan.dataset.failed) {
      const prefix = lastScan.dataset.stale ? "Cached · " : "";
      lastScan.textContent = `${prefix}${relativeTime(lastScan.dataset.time)}`;
      const absolute = absoluteTime(lastScan.dataset.time);
      if (absolute) lastScan.title = absolute;
    }

    const marketUpdated = $("#market-updated");
    if (marketUpdated && marketUpdated.dataset.time) {
      const relative = relativeTime(marketUpdated.dataset.time);
      if (relative) marketUpdated.textContent = `Updated ${relative}`;
    }
  }

  /* ---------------------------------------------------------
     Markets page
     --------------------------------------------------------- */

  function periodData(item, period) {
    if (period === "1D") {
      return item.periods && item.periods["1D"]
        ? item.periods["1D"]
        : { change: item.change, changePercent: item.changePercent };
    }
    return item.periods && item.periods[period] ? item.periods[period] : null;
  }

  function selectedPeriod(item) {
    const selected = state.market.periods.get(item.symbol) || "1D";
    return periodData(item, selected) ? selected : "1D";
  }

  function periodNote(period, item) {
    switch (period) {
      case "1Y":
        return "1-year price return";
      case "5Y":
        return "5-year price return";
      case "10Y":
        return "10-year price return";
      default:
        return item && item.kind === "crypto"
          ? "24-hour change"
          : "Since last close";
    }
  }

  function periodPercent(item, period) {
    const data = periodData(item, period);
    return data ? Number(data.changePercent) : Number.NaN;
  }

  function periodSelectMarkup(item, kind) {
    const period = selectedPeriod(item);
    const options = MARKET_PERIODS.map((value) => {
      const available = Boolean(periodData(item, value));
      return `<option value="${value}"${value === period ? " selected" : ""}${
        available ? "" : " disabled"
      }>${value}</option>`;
    }).join("");

    return `<select class="period-select" data-period-select data-symbol="${escapeHTML(
      item.symbol
    )}" data-kind="${kind}" aria-label="Time period for ${escapeHTML(
      item.name || item.symbol
    )}" title="${escapeHTML(periodNote(period, item))}">${options}</select>`;
  }

  function sampleSeries(values, limit = 40) {
    if (!Array.isArray(values) || values.length <= limit) return values;
    const sampled = [];
    for (let index = 0; index < limit; index += 1) {
      const position = Math.round((index * (values.length - 1)) / (limit - 1));
      sampled.push(values[position]);
    }
    return sampled;
  }

  function periodSparkline(item, period) {
    if (period === "1D") return item.spark || [];
    const years = PERIOD_YEARS[period];
    if (!years || !item.history || !Array.isArray(item.history.t)) {
      return item.spark || [];
    }
    const cutoff = Date.now() / 1000 - years * 365.25 * 86400;
    const values = [];
    let lastTimestamp = 0;
    for (let index = 0; index < item.history.t.length; index += 1) {
      const timestamp = Number(item.history.t[index]);
      const value = Number(item.history.c[index]);
      if (!Number.isFinite(timestamp) || !Number.isFinite(value)) continue;
      if (timestamp >= cutoff) {
        values.push(value);
        lastTimestamp = timestamp;
      }
    }
    if (Number.isFinite(item.price)) {
      const nowSeconds = Date.now() / 1000;
      if (!values.length || lastTimestamp < nowSeconds - 86400) {
        values.push(item.price);
      }
    }
    return values.length >= 2 ? sampleSeries(values, 40) : item.spark || [];
  }

  function ratePeriodData(item, period) {
    if (period === "1D") return { changeBp: item.changeBp };
    return item.periods && item.periods[period] ? item.periods[period] : null;
  }

  function ratePeriodNote(period) {
    return period === "1D" ? "1D yield change" : `${period} yield change`;
  }

  function buildSparkline(values) {
    const numbers = Array.isArray(values)
      ? values
          .filter((value) => !isBlank(value))
          .map(Number)
          .filter(Number.isFinite)
      : [];

    if (numbers.length < 2) return "";

    const width = 260;
    const height = 48;
    const padding = 4;
    const min = Math.min(...numbers);
    const max = Math.max(...numbers);
    const range = max - min;
    const step = width / (numbers.length - 1);

    const points = numbers.map((value, index) => {
      const x = index * step;
      const y =
        range === 0
          ? height / 2
          : height - padding - ((value - min) / range) * (height - padding * 2);
      return [Number(x.toFixed(2)), Number(y.toFixed(2))];
    });

    const line = points
      .map(([x, y], index) => `${index === 0 ? "M" : "L"}${x} ${y}`)
      .join(" ");
    const area = `${line} L${width} ${height} L0 ${height} Z`;

    return `
      <div class="index-spark" aria-hidden="true">
        <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" focusable="false">
          <path class="spark-area" d="${area}"></path>
          <path class="spark-line" d="${line}"></path>
        </svg>
      </div>`;
  }

  function renderIndexCard(index) {
    const period = selectedPeriod(index);
    const stats = periodData(index, period) || {
      change: index.change,
      changePercent: index.changePercent,
    };
    const percent = Number(stats.changePercent);
    const direction = trendFor(percent);
    const arrow = direction === "up" ? "▲" : direction === "down" ? "▼" : "—";
    const code =
      index.code || INDEX_CODES[index.symbol] || String(index.symbol || "").replace("^", "");

    return `
      <article class="index-card is-${direction}${index.excludeFromBreadth ? " is-volatility" : ""}" data-market-symbol="${escapeHTML(
      index.symbol
    )}" data-market-kind="index" title="${escapeHTML(
      `${index.name || code} · as of ${absoluteTime(index.asOf) || "unavailable"}`
    )}">
        <div class="index-head">
          <h2 class="index-name">${escapeHTML(index.name || code)}</h2>
          <span class="index-head-tools">
            <span class="index-symbol">${escapeHTML(code)}</span>
            ${watchButtonMarkup(index.symbol, index.name || code, "index")}
          </span>
        </div>
        <div class="index-value">${formatPrice(index.price)}</div>
        <div class="index-move">
          <span class="index-pct"><span aria-hidden="true">${arrow}</span>${formatPercent(
      percent
    )}</span>
          <span class="index-points">${formatPoints(stats.change)}</span>
        </div>
        ${buildSparkline(periodSparkline(index, period))}
        <div class="index-foot">
          <span>${periodNote(period, index)}</span>
          ${periodSelectMarkup(index, "index")}
        </div>
      </article>`;
  }

  function buildMiniSparkline(values) {
    const numbers = Array.isArray(values)
      ? values
          .filter((value) => !isBlank(value))
          .map(Number)
          .filter(Number.isFinite)
      : [];

    if (numbers.length < 2) return '<div class="mini-spark" aria-hidden="true"></div>';

    const width = 58;
    const height = 24;
    const padding = 2;
    const min = Math.min(...numbers);
    const max = Math.max(...numbers);
    const range = max - min;
    const step = width / (numbers.length - 1);
    const points = numbers.map((value, index) => {
      const x = index * step;
      const y =
        range === 0
          ? height / 2
          : height - padding - ((value - min) / range) * (height - padding * 2);
      return [Number(x.toFixed(2)), Number(y.toFixed(2))];
    });
    const line = points
      .map(([x, y], index) => `${index === 0 ? "M" : "L"}${x} ${y}`)
      .join(" ");

    return `
      <div class="mini-spark" aria-hidden="true">
        <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" focusable="false">
          <path class="spark-line" d="${line}"></path>
        </svg>
      </div>`;
  }

  function renderWorldIndexCard(index) {
    const period = selectedPeriod(index);
    const stats = periodData(index, period) || {
      change: index.change,
      changePercent: index.changePercent,
    };
    const percent = Number(stats.changePercent);
    const direction = trendFor(percent);
    const arrow = direction === "up" ? "▲" : direction === "down" ? "▼" : "—";
    const code = index.code || String(index.symbol || "").replace("^", "");
    const isHome = index.group === "netherlands" || index.symbol === "^AEX";

    return `
      <article class="world-index is-${direction}${isHome ? " is-home" : ""}" data-market-symbol="${escapeHTML(
      index.symbol
    )}" data-market-kind="index" title="${escapeHTML(
      `${index.name || code} · as of ${absoluteTime(index.asOf) || "unavailable"}`
    )}">
        <div class="world-index__head">
          <span class="world-region">${escapeHTML(index.region || index.groupLabel || "Global")}</span>
          <span class="world-index__right">
            ${isHome ? '<span class="home-badge">NL</span>' : ""}
            <span class="world-code">${escapeHTML(code)}</span>
            ${watchButtonMarkup(index.symbol, index.name || code, "index")}
          </span>
        </div>
        <h3 class="world-name">${escapeHTML(index.name || code)}</h3>
        <div class="world-value">${formatPrice(index.price)}</div>
        <div class="world-move">
          <span class="world-change"><span aria-hidden="true">${arrow}</span>${formatPercent(
      percent
    )}</span>
          <span class="world-points">${formatPoints(stats.change)}</span>
          ${periodSelectMarkup(index, "index")}
        </div>
        ${buildSparkline(periodSparkline(index, period))}
      </article>`;
  }

  function renderAssetRow(item) {
    const period = selectedPeriod(item);
    const stats = periodData(item, period) || {
      change: item.change,
      changePercent: item.changePercent,
    };
    const percent = Number(stats.changePercent);
    const direction = trendFor(percent);
    const arrow = direction === "up" ? "▲" : direction === "down" ? "▼" : "—";
    const code = item.code || String(item.symbol || "").replace(/=.*$/, "");
    const name = item.name || code;

    return `
      <div class="asset-row is-${direction}" data-market-symbol="${escapeHTML(
      item.symbol
    )}" data-market-kind="asset" title="${escapeHTML(
      `${name} · ${periodNote(period, item)} · as of ${absoluteTime(item.asOf) || "unavailable"}`
    )}">
        <div class="asset-id">
          <div class="asset-headline">
            ${watchButtonMarkup(item.symbol, name, "asset")}
            <span class="asset-code">${escapeHTML(code)}</span>
          </div>
          <span class="asset-name">${escapeHTML(name)}</span>
        </div>
        <div class="asset-quote">
          <span class="asset-price">${escapeHTML(formatQuotePrice(item))}</span>
          <span class="asset-change"><span aria-hidden="true">${arrow}</span>${formatPercent(
      percent
    )}</span>
        </div>
        ${buildMiniSparkline(periodSparkline(item, period))}
        ${periodSelectMarkup(item, "asset")}
      </div>`;
  }

  function renderCrossAsset(payload) {
    const groups = Array.isArray(payload.crossAsset) ? payload.crossAsset : [];
    const section = $("#cross-asset");
    const units = { currencies: "rates", crypto: "coins", futures: "contracts", commodities: "markets" };
    let total = 0;

    groups.forEach((group) => {
      const list = document.querySelector(`[data-asset-list="${group.id}"]`);
      const panel = document.querySelector(`[data-asset-panel="${group.id}"]`);
      const count = document.querySelector(`[data-asset-count="${group.id}"]`);
      const items = Array.isArray(group.items) ? group.items : [];
      if (!list || !panel) return;

      total += items.length;
      if (count) {
        count.textContent = items.length
          ? `${items.length} ${units[group.id] || "items"}`
          : "No data";
      }

      list.innerHTML = items.length
        ? items.map(renderAssetRow).join("")
        : '<div class="asset-empty">No quotes available right now.</div>';
      list.setAttribute("aria-busy", "false");
    });

    if (section) section.hidden = total === 0;
  }

  function renderRateRow(item) {
    const period = state.market.ratePeriod || "1D";
    const stats = ratePeriodData(item, period);
    const bp = Number(stats ? stats.changeBp : item.changeBp);
    const direction = Number.isFinite(bp) ? trendFor(bp) : "flat";
    const arrow = direction === "up" ? "▲" : direction === "down" ? "▼" : "";
    const decimals = Number.isInteger(item.decimals) ? item.decimals : 3;
    const changeContent = Number.isFinite(bp)
      ? `<span aria-hidden="true">${arrow}</span>${escapeHTML(
          signedFormatter.format(bp)
        )} bp`
      : "—";
    const source = item.source ? ` · ${item.source}` : "";
    const asOf = item.asOf ? absoluteTime(item.asOf) : "";

    return `
      <div class="rate-row is-${direction}" title="${escapeHTML(
      `${item.name || item.code || "Rate"} · ${ratePeriodNote(period)}${source}${asOf ? ` · ${asOf}` : ""}`
    )}">
        <div class="rate-id">
          <span class="rate-name">${escapeHTML(item.name || item.code || "Rate")}</span>
          <span class="rate-code">${escapeHTML(
            `${item.country || "Global"} · ${item.code || ""}`
          )}</span>
        </div>
        <div class="rate-quote">
          <span class="rate-yield">${formatNumber(item.yield, decimals)}%</span>
          <span class="rate-change">${changeContent}</span>
        </div>
      </div>`;
  }

  function renderRates(payload) {
    const groups = Array.isArray(payload.rates) ? payload.rates : [];
    const section = $("#rates");
    const link = document.querySelector('.market-jump__link[href="#rates"]');
    const units = { us: "rates", sovereign: "benchmarks" };
    let total = 0;

    groups.forEach((group) => {
      const list = document.querySelector(`[data-rate-list="${group.id}"]`);
      const panel = document.querySelector(`[data-rate-group="${group.id}"]`);
      const count = document.querySelector(`[data-rate-count="${group.id}"]`);
      const items = Array.isArray(group.items) ? group.items : [];
      if (!list || !panel) return;

      total += items.length;
      if (count) {
        count.textContent = items.length
          ? `${items.length} ${units[group.id] || "rates"}`
          : "No data";
      }
      list.innerHTML = items.length
        ? items.map(renderRateRow).join("")
        : '<div class="asset-empty">No bond yields available right now.</div>';
      list.setAttribute("aria-busy", "false");
    });

    if (section) section.hidden = total === 0;
    if (link) link.hidden = total === 0;
    const rateSelect = $("#rate-period-select");
    if (rateSelect) rateSelect.value = state.market.ratePeriod || "1D";
  }

  function renderMarketBoard(payload) {
    const indices = Array.isArray(payload.indices) ? payload.indices : [];
    const groups = Array.isArray(payload.groups) && payload.groups.length
      ? payload.groups
      : [{ id: "us", label: "United States", items: indices }];
    const usGroup = groups.find((group) => group.id === "us") || groups[0];
    const worldGroups = groups.filter((group) => group.id !== (usGroup && usGroup.id));
    const usItems = usGroup && Array.isArray(usGroup.items) ? usGroup.items : [];
    const worldItems = worldGroups.flatMap((group) =>
      (Array.isArray(group.items) ? group.items : []).map((item) => ({
        ...item,
        group: item.group || group.id,
        groupLabel: item.groupLabel || group.label,
      }))
    );

    if (!indices.length) throw new Error("No market data returned");

    const usGrid = $("#us-index-grid");
    const worldGrid = $("#world-index-grid");
    const worldSection = $("#world-market-section");
    const usMeta = $("#us-market-meta");
    const worldMeta = $("#world-market-meta");

    if (usGrid) {
      usGrid.innerHTML = usItems.map(renderIndexCard).join("");
      usGrid.hidden = false;
      usGrid.setAttribute("aria-busy", "false");
    }

    if (usMeta) usMeta.textContent = `${usItems.length} indexes · 1D move`;

    if (worldGrid) {
      worldGrid.innerHTML = worldItems.map(renderWorldIndexCard).join("");
      worldGrid.hidden = worldItems.length === 0;
      worldGrid.setAttribute("aria-busy", "false");
    }

    if (worldSection) worldSection.hidden = worldItems.length === 0;
    if (worldMeta) {
      worldMeta.textContent = `${worldItems.length} indexes · incl. AEX`;
    }

    const board = $("#market-board");
    if (board) board.hidden = false;
    const jumpBar = document.querySelector(".market-jump-bar");
    if (jumpBar) jumpBar.hidden = false;
    const error = $("#market-error");
    if (error) error.hidden = true;
    const readout = $("#session-readout");
    if (readout) readout.hidden = false;

    const readoutYear = $("#session-readout-year");
    if (readoutYear) readoutYear.hidden = false;
    renderReadout(buildMarketRead(indices, "1D"), "");
    renderReadout(buildMarketRead(indices, "1Y"), "-year");

    const liveLabel = $("#market-live-label");
    const updated = $("#market-updated");
    const sourceStamp = $("#market-source-stamp");

    if (liveLabel) {
      const warnings = Array.isArray(payload.warnings) ? payload.warnings : [];
      liveLabel.textContent = payload.demo
        ? "Sample cross-asset data"
        : payload.stale
        ? "Cached market data · source unavailable"
        : warnings.length
        ? "Live cross-asset data · partial"
        : "Live cross-asset data";
      liveLabel.title = warnings.join(" · ");
    }

    if (updated) {
      const stamp = payload.generatedAt || new Date().toISOString();
      updated.dataset.time = stamp;
      updated.textContent = `Updated ${relativeTime(stamp)}`;
      updated.title = absoluteTime(stamp);
    }

    if (sourceStamp) {
      sourceStamp.textContent = payload.stale
        ? "Source · Yahoo Finance · cached"
        : "Source · Yahoo Finance · indices, FX, crypto & futures";
    }

    renderRates(payload);
    renderCrossAsset(payload);
    syncGlobalPeriodControl();
    showDemoBanner(payload);
    logWarnings(payload);

    if (state.market.retryPending) {
      state.market.retryPending = false;
      if (usGrid && typeof usGrid.focus === "function") {
        usGrid.focus({ preventScroll: true });
      }
    }
  }

  function buildMarketRead(indices, period = "1D") {
    const breadthIndices = indices.filter(
      (index) => index.excludeFromBreadth !== true
    );
    const entries = breadthIndices
      .map((item) => ({ item, percent: periodPercent(item, period) }))
      .filter((entry) => Number.isFinite(entry.percent));

    if (!entries.length) {
      return {
        period,
        copy:
          period === "1Y"
            ? "Waiting for one-year price history."
            : "Waiting for index data.",
        leader: null,
        laggard: null,
        leaderPercent: null,
        laggardPercent: null,
        higher: 0,
        total: 0,
      };
    }

    const sorted = [...entries].sort((a, b) => b.percent - a.percent);
    const leader = sorted[0].item;
    const laggard = sorted[sorted.length - 1].item;
    const leaderPercent = sorted[0].percent;
    const laggardPercent = sorted[sorted.length - 1].percent;
    const higher = entries.filter((entry) => entry.percent > 0).length;
    const lower = entries.filter((entry) => entry.percent < 0).length;
    const total = entries.length;
    const leaderMove = formatAbsolutePercent(leaderPercent);
    const laggardMove = formatAbsolutePercent(laggardPercent);
    const lead =
      period === "1Y" ? "Over the past year" : "Since the previous close";

    let copy;
    if (higher === total) {
      copy = `${lead}, global markets are higher across the board. The ${leader.name} leads, up ${leaderMove}, and all ${total} benchmarks are in the green.`;
    } else if (lower === total) {
      copy = `${lead}, global markets are lower across the board. The ${laggard.name} is the weakest, down ${laggardMove}, with all ${total} benchmarks in the red.`;
    } else if (higher === 0) {
      copy = `${lead}, global benchmarks are mixed, with no clear bid. The ${leader.name} is the relative leader at ${formatPercent(
        leaderPercent
      )}.`;
    } else {
      copy = `${lead}, ${higher} of ${total} global benchmarks are higher. The ${leader.name} leads, up ${leaderMove}, while the ${laggard.name} lags, down ${laggardMove}.`;
    }

    return {
      period,
      copy,
      leader,
      laggard,
      leaderPercent,
      laggardPercent,
      higher,
      total,
    };
  }

  function renderReadout(read, suffix = "") {
    const summary = $(`#market-summary${suffix}`);
    const leader = $(`#fact-leader${suffix}`);
    const laggard = $(`#fact-laggard${suffix}`);
    const breadth = $(`#fact-breadth${suffix}`);

    if (summary) summary.textContent = read.copy;

    if (leader) {
      leader.textContent = read.leader
        ? `${read.leader.name} ${formatPercent(read.leaderPercent)}`
        : "—";
      leader.className = read.leader
        ? `fact-value is-${trendFor(read.leaderPercent)}`
        : "fact-value";
    }

    if (laggard) {
      laggard.textContent = read.laggard
        ? `${read.laggard.name} ${formatPercent(read.laggardPercent)}`
        : "—";
      laggard.className = read.laggard
        ? `fact-value is-${trendFor(read.laggardPercent)}`
        : "fact-value";
    }

    if (breadth) {
      breadth.textContent = read.total
        ? `${read.higher} of ${read.total} higher`
        : "—";
    }
  }

  function renderMarket(payload) {
    renderMarketBoard(payload);
  }

  function showMarketError(error) {
    const board = $("#market-board");
    const grid = $("#us-index-grid");
    const errorCard = $("#market-error");
    const liveLabel = $("#market-live-label");
    const updated = $("#market-updated");

    if (state.market.data) {
      if (liveLabel) liveLabel.textContent = "Connection issue · showing last data";
      if (updated) {
        const relative = updated.dataset.time
          ? relativeTime(updated.dataset.time)
          : "";
        updated.textContent = relative ? `Last update ${relative}` : "Last update unavailable";
      }
      if (state.market.retryPending) {
        state.market.retryPending = false;
        if (grid && !grid.hidden) grid.focus({ preventScroll: true });
      }
      return;
    }

    if (board) board.hidden = true;
    const jumpBar = document.querySelector(".market-jump-bar");
    if (jumpBar) jumpBar.hidden = true;
    if (grid) {
      grid.hidden = true;
      grid.setAttribute("aria-busy", "false");
    }
    if (errorCard) {
      errorCard.hidden = false;
      if (state.market.retryPending) {
        state.market.retryPending = false;
        errorCard.focus({ preventScroll: true });
      }
    }
    if (liveLabel) liveLabel.textContent = "Market data unavailable";
    if (updated) updated.textContent = "No quote received";
    console.warn("[TAPE] Market data unavailable:", error);
  }

  async function loadMarket({ fresh = false } = {}) {
    if (state.market.loading) return;
    state.market.loading = true;

    if (state.market.controller) state.market.controller.abort();
    const controller = new AbortController();
    state.market.controller = controller;

    const errorCard = $("#market-error");
    if (errorCard) errorCard.hidden = true;

    const board = $("#market-board");
    if (board && !state.market.data) board.hidden = false;
    const grid = $("#us-index-grid");
    if (grid && !state.market.data) grid.hidden = false;

    const liveLabel = $("#market-live-label");
    if (liveLabel && !state.market.data) {
      liveLabel.textContent = "Scanning market data";
    }

    try {
      const endpoint = `/market${fresh ? "?fresh=1" : ""}`;
      const payload = await getJson(endpoint, { signal: controller.signal });
      renderMarket(payload);
      state.market.data = payload;
      state.market.lastLoad = Date.now();
      syncGlobalPeriodControl();
    } catch (error) {
      if (error.name === "AbortError") return;
      showMarketError(error);
    } finally {
      if (state.market.controller === controller) {
        state.market.controller = null;
        state.market.loading = false;
      }
    }
  }

  function allMarketItems(data) {
    const indices = Array.isArray(data.indices) ? data.indices : [];
    const assets = (Array.isArray(data.crossAsset) ? data.crossAsset : []).flatMap(
      (group) => (Array.isArray(group.items) ? group.items : [])
    );
    return [...indices, ...assets];
  }

  function syncGlobalPeriodControl() {
    const select = $("#global-period-select");
    if (!select || !state.market.data) return;
    const periods = allMarketItems(state.market.data).map(selectedPeriod);
    const hasRates = (state.market.data.rates || []).some(
      (group) => (group.items || []).length
    );
    if (hasRates) periods.push(state.market.ratePeriod || "1D");
    const unique = new Set(periods);
    select.value = unique.size === 1 ? [...unique][0] : "mixed";
  }

  function applyGlobalPeriod(period) {
    if (!state.market.data || !period || period === "mixed") return;
    for (const item of allMarketItems(state.market.data)) {
      state.market.periods.set(item.symbol, period);
    }
    state.market.ratePeriod = period;
    renderMarketBoard(state.market.data);
  }

  function handleMarketPeriodChange(event) {
    const select = event.target.closest("select[data-period-select]");
    if (!select || !state.market.data) return;

    const symbol = select.dataset.symbol;
    const kind = select.dataset.kind;
    state.market.periods.set(symbol, select.value);

    const holder = select.closest(".index-card, .world-index, .asset-row");
    if (!holder) return;

    if (kind === "asset") {
      const item = (state.market.data.crossAsset || [])
        .flatMap((group) => group.items)
        .find((entry) => entry.symbol === symbol);
      if (item) holder.outerHTML = renderAssetRow(item);
      syncGlobalPeriodControl();
      return;
    }

    const item = (state.market.data.indices || []).find(
      (entry) => entry.symbol === symbol
    );
    if (!item) return;

    holder.outerHTML = holder.classList.contains("world-index")
      ? renderWorldIndexCard(item)
      : renderIndexCard(item);
    syncGlobalPeriodControl();
  }

  function initMarkets() {
    document.addEventListener("change", handleMarketPeriodChange);

    const globalPeriod = $("#global-period-select");
    if (globalPeriod) {
      globalPeriod.addEventListener("change", () => applyGlobalPeriod(globalPeriod.value));
    }

    const ratePeriod = $("#rate-period-select");
    if (ratePeriod) {
      ratePeriod.addEventListener("change", () => {
        state.market.ratePeriod = ratePeriod.value;
        if (state.market.data) renderRates(state.market.data);
        syncGlobalPeriodControl();
      });
    }

    const retry = $("#market-retry");
    if (retry) {
      retry.addEventListener("click", () => {
        state.market.retryPending = true;
        loadMarket({ fresh: true });
      });
    }

    loadMarket();

    window.setInterval(() => {
      if (!document.hidden && Date.now() - state.market.lastLoad >= MARKET_REFRESH_MS) {
        loadMarket();
      }
    }, 30000);

    document.addEventListener("visibilitychange", () => {
      if (
        !document.hidden &&
        Date.now() - state.market.lastLoad >= MARKET_REFRESH_MS
      ) {
        loadMarket();
      }
    });
  }

  /* ---------------------------------------------------------
     News page rendering
     --------------------------------------------------------- */

  function newsMatchesFilter(item, filter) {
    if (filter === "all") return true;
    const tags = Array.isArray(item.tags) ? item.tags : [];
    const key = String(filter).toLowerCase();
    const terms = FILTER_TERMS[key] || [key];

    return tags.some((tag) => {
      const value = String(tag).toLowerCase();
      return value === key || terms.some((term) => value.includes(term));
    });
  }

  function renderNewsItem(item, index, query) {
    const url = safeUrl(item.url);
    const source = item.source || "Source";
    const ticker = item.ticker || (query && query.ticker) || "";
    const tags = (Array.isArray(item.tags) ? item.tags : [])
      .filter(
        (tag) =>
          String(tag).trim() &&
          String(tag).toLowerCase() !== String(ticker).toLowerCase()
      )
      .slice(0, 2);
    const published = item.publishedAt || "";
    const time = relativeTime(published);
    const title = item.title || "Untitled story";
    const summary = item.summary || "";
    const via = item.via || "";
    const isLead = index === 0;

    const tagMarkup = tags
      .filter((tag) => String(tag).trim())
      .map((tag) => `<span class="news-tag">${escapeHTML(tag)}</span>`)
      .join("");

    const tickerMarkup = ticker
      ? `<span class="ticker-badge">${escapeHTML(ticker)}</span>`
      : "";

    const viaMarkup = via
      ? `<span class="news-via">via ${escapeHTML(via)}</span>`
      : "";

    const timeMarkup = time
      ? `<time class="news-time" datetime="${escapeHTML(
          published
        )}" data-time="${escapeHTML(published)}" title="${escapeHTML(
          absoluteTime(published)
        )}">${escapeHTML(time)}</time>`
      : "";

    const summaryMarkup = summary
      ? `<p class="news-summary">${escapeHTML(summary)}</p>`
      : "";

    return `
      <article class="news-item${isLead ? " news-item--lead" : ""}">
        <div class="source-avatar" style="--hue:${hueFromString(
          source
        )}" aria-hidden="true">${escapeHTML(sourceMonogram(source))}</div>
        <div class="news-body">
          <div class="news-topline">
            <span class="news-source">${escapeHTML(source)}</span>
            ${viaMarkup}
            ${isLead ? '<span class="latest-pill">Latest</span>' : ""}
            ${timeMarkup}
          </div>
          <h2 class="news-title">
            <a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(
      title
    )}</a>
          </h2>
          ${summaryMarkup}
          <div class="news-foot">
            ${tickerMarkup}
            ${ticker ? watchButtonMarkup(ticker, item.company || ticker, "stock") : ""}
            ${tagMarkup}
            <a class="read-link" href="${escapeHTML(
              url
            )}" target="_blank" rel="noopener noreferrer">
              Read at ${escapeHTML(source)}
              ${ARROW_SVG}
            </a>
          </div>
        </div>
      </article>`;
  }

  const NEWS_SOURCE_WEIGHT = {
    reuters: 5,
    bloomberg: 5,
    "financial times": 5,
    "wall street journal": 5,
    "associated press": 4,
    cnbc: 3,
    bbc: 3,
    "bbc news": 3,
    "the guardian": 2,
    "new york times": 3,
    politico: 2,
    npr: 2,
    marketwatch: 2,
    "barron's": 3,
    barrons: 3,
    "the economist": 4,
  };

  function newsImportanceScore(item) {
    const title = String(item.title || "");
    const summary = String(item.summary || "");
    const text = `${title} ${summary}`;
    const weights = [
      [/\b(federal reserve|fed|interest rates?|inflation|cpi|ppi|payrolls?|jobs report|gdp|recession|treasury yields?|rate cuts?|rate hikes?|central bank)\b/i, 4],
      [/\b(earnings|revenue|guidance|profit|quarterly results|merger|acquisition|buyout|takeover|deal|lawsuit|recall|bankruptcy|default|downgrade|upgrade|dividend|buyback|ceo|layoffs?)\b/i, 3],
      [/\b(tariffs?|sanctions?|opec|stimulus|antitrust|semiconductors?|chips?|oil|gold|bitcoin|crypto|artificial intelligence|ai)\b/i, 1.5],
      [/\b(record|surge|plunge|crash|rally|warns?|cut|raise|slump|jumps?|falls?|beats?|misses?)\b/i, 1],
    ];

    let score = 0;
    for (const [pattern, weight] of weights) {
      if (pattern.test(title)) score += weight * 1.6;
      if (pattern.test(summary)) score += weight;
    }

    const source = String(item.source || "").toLowerCase();
    score += NEWS_SOURCE_WEIGHT[source] || 0;

    const timestamp = Date.parse(item.publishedAt || "");
    const ageHours = Number.isFinite(timestamp)
      ? Math.max(0, (Date.now() - timestamp) / 3600000)
      : 24;
    score += Math.max(0, 8 - ageHours * 0.2);

    if (Array.isArray(item.tags) && item.tags.length) score += Math.min(2, item.tags.length * 0.5);
    if (!text.trim()) score -= 10;
    return score;
  }

  function renderNewsBrief(items) {
    const list = $("#news-brief");
    if (!list) return;

    const top = [...items]
      .sort((a, b) => {
        const scoreDiff = newsImportanceScore(b) - newsImportanceScore(a);
        if (scoreDiff !== 0) return scoreDiff;
        const aTime = Date.parse(a.publishedAt || "") || 0;
        const bTime = Date.parse(b.publishedAt || "") || 0;
        return bTime - aTime;
      })
      .slice(0, 3);

    if (!top.length) {
      list.innerHTML = '<li class="brief-empty">No stories to summarize yet.</li>';
      return;
    }

    list.innerHTML = top
      .map((item, index) => {
        const url = safeUrl(item.url);
        const source = item.source || "Source";
        const time = relativeTime(item.publishedAt);
        return `
          <li class="brief-item">
            <span class="brief-num">0${index + 1}</span>
            <div class="brief-body">
              <a class="brief-title" href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(
          item.title || "Untitled story"
        )}</a>
              ${item.summary ? `<p class="brief-summary">${escapeHTML(item.summary)}</p>` : ""}
              <span class="brief-source">${escapeHTML(source)}${
          time ? ` · ${escapeHTML(time)}` : ""
        }</span>
            </div>
          </li>`;
      })
      .join("");
  }

  function renderNewsFeed(items, query) {
    const feed = $("#news-feed");
    const empty = $("#news-empty");
    const emptyText = $("#news-empty-text");
    const error = $("#news-error");

    if (!feed) return;

    if (error) error.hidden = true;

    if (!items.length) {
      feed.innerHTML = "";
      feed.hidden = true;
      feed.setAttribute("aria-busy", "false");

      if (empty) empty.hidden = false;
      if (emptyText) {
        const target =
          query && (query.name || query.ticker)
            ? `${query.name || ""}${query.name && query.ticker ? " " : ""}${
                query.ticker ? `(${query.ticker})` : ""
              }`.trim()
            : "";
        emptyText.textContent = target
          ? `No recent stories were found for ${target}. Try the full company name or another ticker.`
          : PAGE_META[PAGE]
          ? PAGE_META[PAGE].empty
          : "Try again in a moment.";
      }
      return;
    }

    const sorted = [...items].sort((a, b) => {
      const aTime = Date.parse(a.publishedAt || "") || 0;
      const bTime = Date.parse(b.publishedAt || "") || 0;
      return bTime - aTime;
    });

    let currentGroup = null;
    const chunks = [];

    sorted.forEach((item, index) => {
      const group = dateGroupKey(item.publishedAt);
      if (group !== currentGroup) {
        currentGroup = group;
        chunks.push(
          `<div class="day-heading">${escapeHTML(dayHeading(item.publishedAt))}</div>`
        );
      }
      chunks.push(renderNewsItem(item, index, query));
    });

    feed.innerHTML = chunks.join("");
    feed.hidden = false;
    feed.setAttribute("aria-busy", "false");
    if (empty) empty.hidden = true;
  }

  function hasActiveNewsFilters() {
    const filters = state.news.filters;
    return (
      filters.source !== "all" ||
      filters.date !== "all" ||
      filters.sector !== "all" ||
      filters.watchlist === true
    );
  }

  function filterNewsItems(items) {
    const filters = state.news.filters;
    const windows = { "1d": 24, "3d": 72, "7d": 168, "30d": 720 };
    const maxAgeHours = windows[filters.date];
    return items.filter((item) => {
      if (!newsMatchesFilter(item, state.news.filter)) return false;
      if (filters.source !== "all" && item.source !== filters.source) return false;
      if (filters.sector !== "all" && item.sector !== filters.sector) return false;
      if (filters.watchlist && !(item.ticker && isWatched(item.ticker))) return false;
      if (maxAgeHours) {
        const timestamp = Date.parse(item.publishedAt || "");
        if (!Number.isFinite(timestamp)) return false;
        if (Date.now() - timestamp > maxAgeHours * 3600000) return false;
      }
      return true;
    });
  }

  function refreshNewsView() {
    const payload = state.news.data;
    if (!payload) return;
    const items = Array.isArray(payload.items) ? payload.items : [];
    const visible = filterNewsItems(items);
    updateNewsChrome(payload);
    renderNewsBrief(visible);
    renderNewsFeed(visible, payload.query || null);
  }

  function populateNewsFilters(payload) {
    const items = Array.isArray(payload.items) ? payload.items : [];
    const sourceSelect = $("#news-source-filter");
    const sectorSelect = $("#news-sector-filter");
    const sectorWrap = $("#news-sector-filter-wrap");

    if (sourceSelect) {
      const sources = [...new Set(items.map((item) => item.source).filter(Boolean))].sort((a, b) =>
        String(a).localeCompare(String(b))
      );
      const current = state.news.filters.source;
      sourceSelect.innerHTML =
        '<option value="all">All sources</option>' +
        sources
          .map((source) => `<option value="${escapeHTML(source)}">${escapeHTML(source)}</option>`)
          .join("");
      sourceSelect.value = sources.includes(current) ? current : "all";
      if (sourceSelect.value !== current) state.news.filters.source = "all";
    }

    if (sectorSelect && sectorWrap) {
      const sectors = [...new Set(items.map((item) => item.sector).filter(Boolean))].sort((a, b) =>
        String(a).localeCompare(String(b))
      );
      sectorWrap.hidden = sectors.length === 0;
      if (sectors.length) {
        const current = state.news.filters.sector;
        sectorSelect.innerHTML =
          '<option value="all">All sectors</option>' +
          sectors
            .map((sector) => `<option value="${escapeHTML(sector)}">${escapeHTML(sector)}</option>`)
            .join("");
        sectorSelect.value = sectors.includes(current) ? current : "all";
        if (sectorSelect.value !== current) state.news.filters.sector = "all";
      } else {
        sectorSelect.innerHTML = '<option value="all">All sectors</option>';
        state.news.filters.sector = "all";
      }
    }

    refreshWatchlistButtons();
  }

  function resetNewsFilters() {
    state.news.filters.source = "all";
    state.news.filters.date = "all";
    state.news.filters.sector = "all";
    state.news.filters.watchlist = false;
    const source = $("#news-source-filter");
    const sector = $("#news-sector-filter");
    const date = $("#news-date-filter");
    const watch = $("#news-watchlist-filter");
    if (source) source.value = "all";
    if (sector) sector.value = "all";
    if (date) date.value = "all";
    if (watch) {
      watch.classList.remove("is-active");
      watch.setAttribute("aria-pressed", "false");
    }
  }

  function initNewsFilters() {
    const source = $("#news-source-filter");
    const sector = $("#news-sector-filter");
    const date = $("#news-date-filter");
    const watch = $("#news-watchlist-filter");
    if (source) {
      source.addEventListener("change", () => {
        state.news.filters.source = source.value || "all";
        refreshNewsView();
      });
    }
    if (sector) {
      sector.addEventListener("change", () => {
        state.news.filters.sector = sector.value || "all";
        refreshNewsView();
      });
    }
    if (date) {
      date.addEventListener("change", () => {
        state.news.filters.date = date.value || "all";
        refreshNewsView();
      });
    }
    if (watch) {
      watch.addEventListener("click", () => {
        state.news.filters.watchlist = !state.news.filters.watchlist;
        watch.classList.toggle("is-active", state.news.filters.watchlist);
        watch.setAttribute("aria-pressed", String(state.news.filters.watchlist));
        refreshNewsView();
      });
    }
    refreshWatchlistButtons();
  }

  function updateNewsChrome(payload) {
    const items = Array.isArray(payload.items) ? payload.items : [];
    const query = payload.query || null;
    const visible = filterNewsItems(items);
    const total = $("#news-total");
    const lastScan = $("#last-scan");
    const count = $("#feed-count");
    const label = $("#feed-label");
    const resultBanner = $("#search-result");
    const resultLabel = $("#search-result-label");

    if (total) total.textContent = String(items.length);
    if (lastScan) {
      const stamp = payload.generatedAt || new Date().toISOString();
      lastScan.dataset.time = stamp;
      delete lastScan.dataset.failed;
      if (payload.stale) lastScan.dataset.stale = "1";
      else delete lastScan.dataset.stale;
      lastScan.textContent = `${
        payload.stale ? "Cached · " : ""
      }${relativeTime(stamp)}`;
      lastScan.title = absoluteTime(stamp);
    }
    if (count) {
      count.textContent = pluralize(visible.length, "story", "stories");
    }
    if (label) {
      label.textContent = query
        ? "Company search"
        : PAGE_META[PAGE]
        ? PAGE_META[PAGE].feedLabel
        : "Live wire";
    }

    if (resultBanner && resultLabel) {
      if (query) {
        const name = query.name || "";
        const ticker = query.ticker || "";
        resultLabel.textContent = name
          ? `${name}${ticker ? ` · ${ticker}` : ""}`
          : ticker || query.q || state.news.queryValue || "Search results";
        resultBanner.hidden = false;
      } else {
        resultBanner.hidden = true;
      }
    }

    const emptyButton = $("#empty-clear");
    if (emptyButton) {
      if (hasActiveNewsFilters()) {
        emptyButton.textContent = state.news.filters.watchlist
          ? "Clear watchlist filter"
          : "Clear filters";
      } else if (PAGE === "companies" && query) {
        emptyButton.textContent = "Clear search";
      } else if (PAGE === "sentiment") {
        emptyButton.textContent = "Show all themes";
      } else {
        emptyButton.textContent = "Refresh now";
      }
    }
  }

  function renderNews(payload) {
    const items = Array.isArray(payload.items) ? payload.items : [];
    const visible = filterNewsItems(items);
    state.news.data = payload;
    populateNewsFilters(payload);
    updateNewsChrome(payload);
    renderNewsBrief(visible);
    renderNewsFeed(visible, payload.query || null);
    showDemoBanner(payload);
    logWarnings(payload);

    if (state.news.retryPending) {
      state.news.retryPending = false;
      const feed = $("#news-feed");
      const empty = $("#news-empty");
      const target = feed && !feed.hidden ? feed : empty;
      if (target && typeof target.focus === "function") {
        target.focus({ preventScroll: true });
      }
    }
  }

  function showNewsError(error) {
    const feed = $("#news-feed");
    const errorCard = $("#news-error");
    const empty = $("#news-empty");
    const lastScan = $("#last-scan");
    const count = $("#feed-count");

    const activeQuery = state.news.queryValue || null;
    const cachedQuery =
      state.news.data && state.news.data.query
        ? state.news.data.query.q || null
        : null;

    if (state.news.data && activeQuery === cachedQuery) {
      if (lastScan) {
        lastScan.textContent = "Refresh failed";
        lastScan.dataset.failed = "1";
      }
      if (count) count.textContent = "showing last scan";
      if (state.news.retryPending) {
        state.news.retryPending = false;
        if (feed && !feed.hidden) feed.focus({ preventScroll: true });
      }
      console.warn("[TAPE] News refresh failed:", error);
      return;
    }

    if (feed) {
      feed.hidden = true;
      feed.setAttribute("aria-busy", "false");
    }
    const brief = $("#news-brief");
    if (brief) {
      brief.innerHTML = '<li class="brief-empty">Live feed unavailable.</li>';
    }
    if (empty) empty.hidden = true;
    if (errorCard) {
      errorCard.hidden = false;
      if (state.news.retryPending) {
        state.news.retryPending = false;
        errorCard.focus({ preventScroll: true });
      }
    }
    if (lastScan) lastScan.textContent = "—";
    if (count) count.textContent = "—";
    console.warn("[TAPE] News unavailable:", error);
  }

  function setNewsLoading(isLoading, { hasData = false } = {}) {
    const refresh = $("#refresh-news");
    const feed = $("#news-feed");
    const label = $("#feed-label");

    if (refresh) {
      refresh.classList.toggle("is-loading", isLoading);
      refresh.disabled = isLoading;
    }
    if (feed) feed.setAttribute("aria-busy", String(isLoading));
    if (isLoading && !hasData && label) {
      label.textContent = "Scanning the wire…";
    }
  }

  async function loadNews({
    fresh = false,
    query = state.news.queryValue,
    force = false,
  } = {}) {
    if (!IS_NEWS_PAGE || (state.news.loading && !force)) return;
    state.news.loading = true;

    if (state.news.controller) state.news.controller.abort();
    const controller = new AbortController();
    state.news.controller = controller;

    const error = $("#news-error");
    if (error) error.hidden = true;

    const meta = PAGE_META[PAGE];
    state.news.queryValue = query || null;
    setNewsLoading(true, { hasData: Boolean(state.news.data) });

    const params = new URLSearchParams({
      category: meta.category,
      limit: "18",
    });
    if (query) params.set("q", query);
    if (fresh) params.set("fresh", "1");

    try {
      const payload = await getJson(`/news?${params.toString()}`, {
        signal: controller.signal,
      });
      state.news.lastLoad = Date.now();
      renderNews(payload);
    } catch (error) {
      if (error.name === "AbortError") return;
      showNewsError(error);
    } finally {
      if (state.news.controller === controller) {
        state.news.controller = null;
        state.news.loading = false;
        setNewsLoading(false, { hasData: Boolean(state.news.data) });
      }
    }
  }

  /* ---------------------------------------------------------
     Theme filters (sentiment)
     --------------------------------------------------------- */

  function initThemeFilters() {
    const filters = $("#theme-filters");
    if (!filters) return;

    filters.addEventListener("click", (event) => {
      const button = event.target.closest("[data-filter]");
      if (!button) return;

      state.news.filter = button.dataset.filter || "all";
      $$(".filter-chip", filters).forEach((chip) => {
        const active = chip === button;
        chip.classList.toggle("is-active", active);
        chip.setAttribute("aria-pressed", String(active));
      });

      if (state.news.data) {
        const payload = state.news.data;
        const items = Array.isArray(payload.items) ? payload.items : [];
        const visible = filterNewsItems(items);
        updateNewsChrome(payload);
        renderNewsBrief(visible);
        renderNewsFeed(visible, payload.query || null);
      }
    });
  }

  /* ---------------------------------------------------------
     Company search
     --------------------------------------------------------- */

  function closeSuggestions() {
    state.search.requestId += 1;
    if (state.search.controller) {
      state.search.controller.abort();
      state.search.controller = null;
    }
    const suggestions = $("#search-suggestions");
    const searchEmpty = $("#search-empty");
    const input = $("#company-query");
    if (suggestions) {
      suggestions.hidden = true;
      suggestions.innerHTML = "";
    }
    if (searchEmpty) searchEmpty.hidden = true;
    if (input) {
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    }
    state.search.results = [];
    state.search.active = -1;
  }

  function setActiveSuggestion(index) {
    const input = $("#company-query");
    const suggestions = $("#search-suggestions");
    if (!input || !suggestions) return;

    const options = $$(".suggestion", suggestions);
    if (!options.length) return;

    const normalized = (index + options.length) % options.length;
    state.search.active = normalized;

    options.forEach((option, optionIndex) => {
      const active = optionIndex === normalized;
      option.classList.toggle("is-active", active);
      option.setAttribute("aria-selected", String(active));
    });

    if (options[normalized].id) {
      input.setAttribute("aria-activedescendant", options[normalized].id);
    }
    options[normalized].scrollIntoView({ block: "nearest" });
  }

  function chooseSuggestion(index) {
    const result = state.search.results[index];
    if (!result) return;
    const input = $("#company-query");
    if (input) input.value = result.ticker || result.name;
    closeSuggestions();
    runCompanySearch(result.ticker || result.name);
  }

  function renderSuggestions(results) {
    const suggestions = $("#search-suggestions");
    const searchEmpty = $("#search-empty");
    const input = $("#company-query");
    if (!suggestions || !input) return;

    state.search.results = results;
    state.search.active = -1;

    if (!results.length) {
      suggestions.hidden = true;
      suggestions.innerHTML = "";
      if (searchEmpty) searchEmpty.hidden = false;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      return;
    }

    if (searchEmpty) searchEmpty.hidden = true;

    suggestions.innerHTML = results
      .map(
        (result, index) => `
        <button class="suggestion" type="button" role="option" id="suggestion-${index}" aria-selected="false" data-index="${index}">
          <span class="suggestion__ticker">${escapeHTML(result.ticker || "—")}</span>
          <span class="suggestion__name">${escapeHTML(result.name || result.ticker || "")}</span>
          <span class="suggestion__exchange">${escapeHTML(result.exchange || "US")}</span>
        </button>`
      )
      .join("");

    suggestions.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  async function fetchSuggestions(query) {
    if (state.search.controller) state.search.controller.abort();
    const controller = new AbortController();
    state.search.controller = controller;
    const requestId = state.search.requestId + 1;
    state.search.requestId = requestId;

    try {
      const payload = await getJson(`/search?q=${encodeURIComponent(query)}`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || requestId !== state.search.requestId) return;
      renderSuggestions(Array.isArray(payload.results) ? payload.results : []);
    } catch (error) {
      if (error.name !== "AbortError") {
        console.warn("[TAPE] Search suggestions unavailable:", error);
      }
    }
  }

  function setUrlQuery(query) {
    if (PAGE !== "companies") return;
    const url = new URL(window.location.href);
    const current = url.searchParams.get("q");
    const next = query || null;
    if ((current || null) === next) return;

    if (next) url.searchParams.set("q", next);
    else url.searchParams.delete("q");
    window.history.pushState({}, "", url);
  }

  function runCompanySearch(query) {
    const clean = String(query || "").trim().slice(0, 80);
    if (!clean) return;

    state.news.queryValue = clean;
    setUrlQuery(clean);
    closeSuggestions();
    loadNews({ query: clean, force: true });
  }

  function clearCompanySearch({ focus = true } = {}) {
    state.news.queryValue = null;
    const input = $("#company-query");
    if (input) {
      input.value = "";
      if (focus) input.focus();
    }
    setUrlQuery(null);
    closeSuggestions();
    loadNews({ query: null, force: true });
  }

  function initSearch() {
    const form = $("#company-search");
    const input = $("#company-query");
    const suggestions = $("#search-suggestions");
    if (!form || !input || !suggestions) return;

    const debouncedSuggestions = debounce((value) => {
      if (value.length < 1) {
        closeSuggestions();
        return;
      }
      fetchSuggestions(value);
    }, 220);

    input.addEventListener("input", () => {
      const value = input.value.trim();
      const searchEmpty = $("#search-empty");
      if (searchEmpty) searchEmpty.hidden = true;
      if (!value) {
        closeSuggestions();
        return;
      }
      debouncedSuggestions(value);
    });

    input.addEventListener("keydown", (event) => {
      const isOpen = !suggestions.hidden;

      if (event.key === "ArrowDown" && isOpen && state.search.results.length) {
        event.preventDefault();
        setActiveSuggestion(state.search.active + 1);
      } else if (event.key === "ArrowUp" && isOpen && state.search.results.length) {
        event.preventDefault();
        setActiveSuggestion(state.search.active - 1);
      } else if (event.key === "Enter" && isOpen && state.search.active >= 0) {
        event.preventDefault();
        chooseSuggestion(state.search.active);
      } else if (event.key === "Escape") {
        closeSuggestions();
      }
    });

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const value = input.value.trim();
      if (!value) {
        if (state.news.queryValue) clearCompanySearch();
        return;
      }
      runCompanySearch(value);
    });

    suggestions.addEventListener("click", (event) => {
      const option = event.target.closest("[data-index]");
      if (!option) return;
      chooseSuggestion(Number(option.dataset.index));
    });

    form.addEventListener("focusout", (event) => {
      if (!form.contains(event.relatedTarget)) closeSuggestions();
    });

    document.addEventListener("click", (event) => {
      if (!form.contains(event.target)) closeSuggestions();
    });

    $$(".quick-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        const query = chip.dataset.query || chip.textContent.trim();
        input.value = query;
        runCompanySearch(query);
      });
    });

    const clear = $("#clear-search");
    if (clear) clear.addEventListener("click", () => clearCompanySearch());

    const fromUrl = new URLSearchParams(window.location.search).get("q");
    if (fromUrl) {
      input.value = fromUrl;
      state.news.queryValue = fromUrl;
      loadNews({ query: fromUrl, fresh: true });
    } else {
      loadNews({ fresh: true });
    }

    window.addEventListener("popstate", () => {
      const value = new URLSearchParams(window.location.search).get("q");
      input.value = value || "";
      state.news.queryValue = value || null;
      closeSuggestions();
      loadNews({ query: value || null, force: true });
    });
  }

  /* ---------------------------------------------------------
     Page initialisation
     --------------------------------------------------------- */

  function initEmptyAction() {
    const button = $("#empty-clear");
    if (!button) return;

    button.addEventListener("click", () => {
      if (hasActiveNewsFilters()) {
        resetNewsFilters();
        refreshNewsView();
        return;
      }

      if (PAGE === "companies") {
        if (state.news.queryValue) {
          clearCompanySearch();
        } else {
          loadNews({ fresh: true, force: true });
        }
        return;
      }

      if (PAGE === "sentiment") {
        state.news.filter = "all";
        const filters = $("#theme-filters");
        if (filters) {
          $$(".filter-chip", filters).forEach((chip) => {
            const active = chip.dataset.filter === "all";
            chip.classList.toggle("is-active", active);
            chip.setAttribute("aria-pressed", String(active));
          });
        }
        if (state.news.data) {
          const payload = state.news.data;
          const visible = filterNewsItems(
            Array.isArray(payload.items) ? payload.items : []
          );
          updateNewsChrome(payload);
          renderNewsBrief(visible);
          renderNewsFeed(visible, payload.query || null);
        }
        return;
      }

      loadNews({ fresh: true, force: true });
    });
  }

  function initNewsPage() {
    const meta = PAGE_META[PAGE];
    if (!meta) return;

    const refresh = $("#refresh-news");
    if (refresh) {
      refresh.addEventListener("click", () => loadNews({ fresh: true, force: true }));
    }

    const retry = $("#news-retry");
    if (retry) {
      retry.addEventListener("click", () => {
        state.news.retryPending = true;
        loadNews({ fresh: true, force: true });
      });
    }

    initEmptyAction();
    initNewsFilters();

    if (PAGE === "sentiment") {
      initThemeFilters();
      loadNews({ fresh: true, force: true });
    } else if (PAGE === "companies") {
      initSearch();
    } else {
      loadNews({ fresh: true, force: true });
    }

    window.setInterval(() => {
      if (!document.hidden && Date.now() - state.news.lastLoad >= NEWS_REFRESH_MS) {
        loadNews();
      }
    }, 60000);

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && Date.now() - state.news.lastLoad >= NEWS_REFRESH_MS) {
        loadNews();
      }
    });
  }

  function syncHeaderOffset() {
    const header = $(".site-header");
    const root = document.documentElement;
    if (
      !header ||
      !root ||
      !root.style ||
      typeof header.getBoundingClientRect !== "function"
    ) {
      return;
    }

    const apply = () => {
      const height = Math.ceil(header.getBoundingClientRect().height);
      if (height > 0) {
        root.style.setProperty("--header-offset", `${height}px`);
      }
    };

    apply();
    window.addEventListener("resize", apply, { passive: true });

    if (typeof ResizeObserver !== "undefined") {
      try {
        headerResizeObserver = new ResizeObserver(apply);
        headerResizeObserver.observe(header);
      } catch {
        // Non-critical enhancement: the CSS fallback still applies.
      }
    }

    window.addEventListener("load", apply, { once: true });
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(apply).catch(() => {});
    }
  }

  function init() {
    state.watchlist = loadWatchlist();
    refreshWatchlistButtons();
    document.addEventListener("click", handleWatchlistClick);
    syncHeaderOffset();
    updateClock();
    window.setInterval(updateClock, 1000);
    window.setInterval(updateRelativeTimes, 30000);

    const year = $("#footer-year");
    if (year) year.textContent = String(new Date().getFullYear());

    if (PAGE === "markets") {
      initMarkets();
    } else if (IS_NEWS_PAGE) {
      initNewsPage();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
