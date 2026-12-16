(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const state = {
    items: [],
    query: "",
    sortKey: "ivRank",
    sortDir: "desc",
    sortTouched: new Set(),
  };

  const SORT_CONFIG = {
    rank: { label: "rank", type: "number", defaultDir: "asc" },
    company: { label: "company", type: "text", defaultDir: "asc" },
    symbol: { label: "symbol", type: "text", defaultDir: "asc" },
    marketCap: { label: "market cap", type: "number", defaultDir: "desc" },
    ivRank: { label: "52-week IV rank", type: "number", defaultDir: "desc" },
    iv: { label: "30-day IV", type: "number", defaultDir: "desc" },
    ivPercentile: { label: "IV percentile", type: "number", defaultDir: "desc" },
    putCall: { label: "Put/Call OI", type: "number", defaultDir: "desc" },
    peTtm: { label: "P/E", type: "positive-number", defaultDir: "asc" },
    country: { label: "country", type: "text", defaultDir: "asc" },
  };

  const priceFormatter = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  function escapeHTML(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatMarketCap(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return "—";
    if (number >= 1e12) return `$${(number / 1e12).toFixed(2)}T`;
    if (number >= 1e9) return `$${(number / 1e9).toFixed(2)}B`;
    if (number >= 1e6) return `$${(number / 1e6).toFixed(2)}M`;
    return `$${number.toLocaleString("en-US")}`;
  }

  function formatPercent(value, digits = 1) {
    if (value === null || value === undefined || value === "") return "—";
    const number = Number(value);
    return Number.isFinite(number) ? `${number.toFixed(digits)}%` : "—";
  }

  function formatPe(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? priceFormatter.format(number) : "—";
  }

  function formatRatio(value) {
    if (value === null || value === undefined || value === "") return "—";
    const number = Number(value);
    return Number.isFinite(number) ? priceFormatter.format(number) : "—";
  }

  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  }

  function filteredItems() {
    const query = state.query.trim().toLowerCase();
    if (!query) return state.items;
    return state.items.filter((item) =>
      `${item.name || ""} ${item.symbol || ""} ${item.country || ""}`.toLowerCase().includes(query)
    );
  }

  function sortValue(item, key) {
    const config = SORT_CONFIG[key];
    if (!config) return null;
    let raw;
    switch (key) {
      case "company": raw = item.name; break;
      case "symbol": raw = item.symbol; break;
      case "rank": raw = item.rank; break;
      case "country": raw = item.country; break;
      default: raw = item[key];
    }
    if (config.type === "text") {
      const text = String(raw ?? "").trim();
      return text || null;
    }
    if (raw === null || raw === undefined || raw === "") return null;
    const number = Number(raw);
    if (!Number.isFinite(number)) return null;
    if (config.type === "positive-number" && number <= 0) return null;
    return number;
  }

  function sortedItems() {
    const visible = filteredItems();
    const config = SORT_CONFIG[state.sortKey] || SORT_CONFIG.ivRank;
    const direction = state.sortDir === "asc" ? 1 : -1;
    return [...visible].sort((a, b) => {
      const aValue = sortValue(a, state.sortKey);
      const bValue = sortValue(b, state.sortKey);
      // Missing values always stay at the bottom, regardless of sort direction.
      if (aValue === null && bValue !== null) return 1;
      if (aValue !== null && bValue === null) return -1;
      if (aValue === null && bValue === null) return (a.rank || 0) - (b.rank || 0);
      let comparison;
      if (config.type === "text") {
        comparison = String(aValue).localeCompare(String(bValue), "en", { sensitivity: "base", numeric: true });
      } else {
        comparison = aValue - bValue;
      }
      return comparison * direction || (a.rank || 0) - (b.rank || 0);
    });
  }

  function sortDescription() {
    const config = SORT_CONFIG[state.sortKey] || SORT_CONFIG.ivRank;
    if (state.sortDir === "asc") {
      return `${config.label}, low to high`;
    }
    return `${config.label}, high to low`;
  }

  function updateSortHeaders() {
    $$(".options-table thead [data-sort-key]").forEach((button) => {
      const key = button.dataset.sortKey;
      const active = key === state.sortKey;
      const header = button.closest("th");
      if (header) {
        header.setAttribute("aria-sort", active ? (state.sortDir === "asc" ? "ascending" : "descending") : "none");
      }
      button.classList.toggle("is-active", active);
      const arrow = button.querySelector(".options-sort-arrow");
      if (arrow) arrow.textContent = active ? (state.sortDir === "asc" ? "↑" : "↓") : "↕";
      const config = SORT_CONFIG[key];
      if (config) {
        button.setAttribute("aria-label", `Sort by ${config.label}`);
      }
    });
  }

  function handleSort(key) {
    const config = SORT_CONFIG[key];
    if (!config) return;
    if (state.sortKey !== key) {
      state.sortKey = key;
      state.sortDir = config.defaultDir;
    } else if (!state.sortTouched.has(key)) {
      state.sortDir = config.defaultDir;
    } else {
      state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
    }
    state.sortTouched.add(key);
    render();
  }

  function rowMarkup(item) {
    const rank = Number(item.ivRank);
    const bar = Number.isFinite(rank) ? Math.max(0, Math.min(100, rank)) : 0;
    return `
      <tr data-symbol="${escapeHTML(item.symbol || "")}" data-rank="${escapeHTML(item.rank ?? "")}">
        <td class="options-rank-cell">${escapeHTML(item.rank ?? "—")}</td>
        <td class="options-company-cell">
          <strong>${escapeHTML(item.name || "—")}</strong>
        </td>
        <td><span class="options-symbol">${escapeHTML(item.symbol || "—")}</span></td>
        <td class="options-number-cell">${escapeHTML(formatMarketCap(item.marketCap))}</td>
        <td class="options-iv-cell">
          <div class="options-iv-rank">
            <span>${escapeHTML(formatPercent(item.ivRank, 2))}</span>
            <i aria-hidden="true"><b style="width:${bar}%"></b></i>
          </div>
        </td>
        <td class="options-number-cell">${escapeHTML(formatPercent(item.iv, 1))}</td>
        <td class="options-number-cell">${escapeHTML(formatPercent(item.ivPercentile, 1))}</td>
        <td class="options-number-cell">${escapeHTML(formatRatio(item.putCall))}</td>
        <td class="options-number-cell">${escapeHTML(formatPe(item.peTtm))}</td>
        <td class="options-country-cell">${escapeHTML(item.country || "—")}</td>
      </tr>`;
  }

  function render() {
    const body = $("#options-table-body");
    const noResults = $("#options-no-results");
    const showing = $("#options-showing");
    if (!body) return;
    const visible = sortedItems();
    updateSortHeaders();
    body.innerHTML = visible.map(rowMarkup).join("");
    if (noResults) noResults.hidden = visible.length > 0;
    if (showing) {
      showing.textContent =
        visible.length === state.items.length
          ? `${state.items.length.toLocaleString("en-US")} companies · ${sortDescription()}`
          : `${visible.length.toLocaleString("en-US")} of ${state.items.length.toLocaleString("en-US")} companies · ${sortDescription()}`;
    }
  }

  function setError(message) {
    const loading = $("#options-loading");
    const error = $("#options-error");
    const text = $("#options-error-text");
    if (loading) loading.hidden = true;
    if (error) error.hidden = false;
    if (text && message) text.textContent = message;
    const showing = $("#options-showing");
    if (showing) showing.textContent = "Options data unavailable";
  }

  async function load() {
    try {
      let payload;
      if (window.__OPTIONS_DATA__) {
        payload = window.__OPTIONS_DATA__;
      } else {
        const response = await fetch(`options-data.json?ts=${Date.now()}`, { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        payload = await response.json();
      }
      const items = Array.isArray(payload.items) ? payload.items : [];
      if (!items.length) throw new Error("empty options dataset");
      state.items = items;

      const loading = $("#options-loading");
      const table = $("#options-table-wrap");
      if (loading) loading.hidden = true;
      if (table) table.hidden = false;

      const count = $("#options-count");
      const top = $("#options-top");
      const date = $("#options-date");
      if (count) count.textContent = items.length.toLocaleString("en-US");
      if (top) top.textContent = `${items[0].symbol || "—"} ${formatPercent(items[0].ivRank, 1)}`;
      if (date) date.textContent = formatDate(payload.generatedAt);

      render();
    } catch (error) {
      setError(`The options list could not be loaded (${error.message}).`);
    }
  }

  function init() {
    const search = $("#options-search");
    if (search) {
      search.addEventListener("input", () => {
        state.query = search.value || "";
        render();
      });
    }
    $$(".options-table thead [data-sort-key]").forEach((button) => {
      button.addEventListener("click", () => handleSort(button.dataset.sortKey));
    });
    updateSortHeaders();
    load();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
