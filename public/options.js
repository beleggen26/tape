(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const state = { items: [], query: "" };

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
    const number = Number(value);
    return Number.isFinite(number) ? `${number.toFixed(digits)}%` : "—";
  }

  function formatPe(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? priceFormatter.format(number) : "—";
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

  function rowMarkup(item) {
    const rank = Number(item.ivRank);
    const bar = Number.isFinite(rank) ? Math.max(0, Math.min(100, rank)) : 0;
    return `
      <tr>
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
        <td class="options-number-cell">${escapeHTML(formatPe(item.peTtm))}</td>
        <td class="options-country-cell">${escapeHTML(item.country || "—")}</td>
      </tr>`;
  }

  function render() {
    const body = $("#options-table-body");
    const noResults = $("#options-no-results");
    const showing = $("#options-showing");
    if (!body) return;
    const visible = filteredItems();
    body.innerHTML = visible.map(rowMarkup).join("");
    if (noResults) noResults.hidden = visible.length > 0;
    if (showing) {
      showing.textContent =
        visible.length === state.items.length
          ? `${state.items.length.toLocaleString("en-US")} companies · ranked by IV rank`
          : `${visible.length.toLocaleString("en-US")} of ${state.items.length.toLocaleString("en-US")} companies`;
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
    load();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
