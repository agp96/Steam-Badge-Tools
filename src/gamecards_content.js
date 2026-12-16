/**
 * Steam Badge Tools — Gamecards Market Price Overlay
 *
 * Modifies Steam gamecard pages (/id/<user>/gamecards/<appid>, /profiles/<id>/gamecards/<appid>, /my/gamecards/<appid>)
 * to display the lowest active sell price for every trading card (owned and unowned)
 * directly below its series subtitle, as well as in the cards-to-collect list,
 * along with available listing counts and estimated missing/full set totals.
 */

(function SBT_GamecardsMain() {
  'use strict';

  const el = SBT_Utils.el;
  const CACHE_TTL_OK_MS = 10 * 60 * 1000;      // 10 minutes for complete priced cards
  const CACHE_TTL_PARTIAL_MS = 60 * 1000;      // 1 minute for fallback prices missing listing counts
  const CACHE_TTL_EMPTY_MS = 5 * 60 * 1000;    // 5 minutes for zero active listings
  const ORDERBOOK_DELAY_MS = 750;
  const FALLBACK_DELAY_MS = 2000;
  const RATE_LIMIT_RETRY_DELAY_MS = 2500;

  let _activeRunId = 0;
  let _summaryElements = null;

  function extractGamecardsContext() {
    const pathMatch = window.location.pathname.match(/\/gamecards\/(\d+)/);
    if (!pathMatch) return null;

    const appId = pathMatch[1];
    const params = new URLSearchParams(window.location.search);
    const isFoil = params.get('border') === '1';

    return {
      appId,
      isFoil,
      ...SBT_Utils.parseApplicationConfig()
    };
  }

  function extractMarketHashFromHref(href) {
    if (!href) return null;
    const match = href.match(/\/market\/listings\/753\/([^?#]+)/);
    if (!match || !match[1]) return null;
    try {
      return decodeURIComponent(match[1]);
    } catch (e) {
      return match[1];
    }
  }

  function extractCardTitle(titleEl) {
    if (!titleEl) return '';
    const clone = titleEl.cloneNode(true);
    clone.querySelectorAll('.badge_card_set_text_qty, div').forEach((node) => node.remove());
    return clone.textContent.replace(/\s+/g, ' ').trim();
  }

  function extractCardSubtitle(container) {
    if (!container) return '';
    const subEl = container.querySelector('.badge_card_set_text:not(.badge_card_set_title):not(.sbt-gc-card-price):not(.sbt-gc-collect-price)');
    return subEl ? subEl.textContent.replace(/\s+/g, ' ').trim() : '';
  }

  function normalizeTitleForMatch(text) {
    return String(text || '')
      .replace(/\s*\((?:Foil(?:\s+Trading\s+Card)?|Trading\s+Card)\)\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function addHashToMaps(exactMap, normMap, rawTitle, hashName) {
    const exactKey = String(rawTitle || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (exactKey && !exactMap.has(exactKey)) {
      exactMap.set(exactKey, hashName);
    }
    const normKey = normalizeTitleForMatch(rawTitle);
    if (normKey && !normMap.has(normKey)) {
      normMap.set(normKey, hashName);
    }
  }

  function lookupMarketHash(title, hashMaps) {
    if (!hashMaps) return null;
    const exactKey = String(title || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (exactKey && hashMaps.exactMap.has(exactKey)) {
      return hashMaps.exactMap.get(exactKey);
    }
    const normKey = normalizeTitleForMatch(title);
    if (normKey && hashMaps.normMap.has(normKey)) {
      return hashMaps.normMap.get(normKey);
    }
    return null;
  }

  function extractSetMarketHashesFromLinks(appId) {
    const exactMap = new Map();
    const normMap = new Map();
    const links = document.querySelectorAll('a[href*="/market/multibuy"], a[href*="/market/multisell"]');
    const prefix = String(appId) + '-';

    for (const link of links) {
      try {
        const url = new URL(link.href, window.location.origin);
        const items = url.searchParams.getAll('items[]');
        for (const hashName of items) {
          if (!hashName.startsWith(prefix)) continue;
          addHashToMaps(exactMap, normMap, hashName.slice(prefix.length), hashName);
        }
      } catch (e) { /* ignore malformed URL */ }
    }

    return { exactMap, normMap };
  }

  async function fetchSetMarketHashesFromSearch(appId, isFoil) {
    const exactMap = new Map();
    const normMap = new Map();
    const params = [{
      appid: 753,
      filters: {
        Game: ['app_' + String(appId)],
        cardborder: [isFoil ? 'cardborder_1' : 'cardborder_0'],
        item_class: ['item_class_2']
      },
      start: 0,
      count: 100
    }];

    const res = await SBT_Utils.fetchMarketAction('/market/actions', 'Search', params, 'include');
    const results = res.ok && res.data && res.data.results;
    if (!Array.isArray(results)) return { exactMap, normMap };

    const prefix = String(appId) + '-';
    for (const item of results) {
      const assetDesc = item && item.asset_description;
      const hashName = (item && item.strHash) || (assetDesc && assetDesc.market_hash_name) || (item && item.hash_name);
      if (!hashName) continue;

      const rawTitle = hashName.startsWith(prefix)
        ? hashName.slice(prefix.length)
        : ((assetDesc && assetDesc.name) || item.name || hashName);
      addHashToMaps(exactMap, normMap, rawTitle, hashName);
    }

    return { exactMap, normMap };
  }

  async function collectCards(context) {
    const gridEls = Array.from(document.querySelectorAll('.badge_card_set_cards .badge_card_set_card'));
    const collectEls = Array.from(document.querySelectorAll('.badge_cards_to_collect .badge_card_to_collect'));
    if (gridEls.length === 0 && collectEls.length === 0) return [];

    const collectEntries = collectEls.map((collectEl) => {
      const textWrap = collectEl.querySelector('.badge_card_collect_text') || collectEl;
      const title = extractCardTitle(textWrap.querySelector('.badge_card_set_title'));
      const subtitle = extractCardSubtitle(textWrap);
      const marketLinkEl = collectEl.querySelector('.badge_card_to_collect_links a[href*="/market/listings/753/"]');
      const marketHashName = extractMarketHashFromHref(marketLinkEl ? marketLinkEl.getAttribute('href') : '');
      const marketUrl = marketLinkEl
        ? marketLinkEl.href
        : (marketHashName ? SBT_Utils.buildMarketListingUrl(753, marketHashName) : null);

      return {
        title,
        subtitle,
        marketHashName,
        marketUrl,
        isMissing: true,
        collectEl,
        gridEl: null,
        paired: false,
        priceData: null,
        ui: {}
      };
    });

    const cards = [];

    for (const gridEl of gridEls) {
      const title = extractCardTitle(gridEl.querySelector('.badge_card_set_title'));
      const subtitle = extractCardSubtitle(gridEl);
      const titleLower = title.toLowerCase();
      const isUnowned = gridEl.classList.contains('unowned');

      let matched = collectEntries.find(
        (entry) => !entry.paired && entry.title === title && entry.subtitle === subtitle
      );
      if (!matched && titleLower) {
        matched = collectEntries.find(
          (entry) => !entry.paired && entry.title.toLowerCase() === titleLower
        );
      }

      if (matched) {
        matched.paired = true;
        matched.gridEl = gridEl;
        matched.isMissing = true;
        cards.push(matched);
      } else {
        cards.push({
          title,
          subtitle,
          marketHashName: null,
          marketUrl: null,
          isMissing: isUnowned,
          collectEl: null,
          gridEl,
          priceData: null,
          ui: {}
        });
      }
    }

    for (const entry of collectEntries) {
      if (!entry.paired) {
        cards.push(entry);
      }
    }

    const unresolved = cards.filter((card) => !card.marketHashName && card.title);
    if (unresolved.length > 0) {
      const linkMaps = extractSetMarketHashesFromLinks(context.appId);
      for (const card of unresolved) {
        const hash = lookupMarketHash(card.title, linkMaps);
        if (hash) {
          card.marketHashName = hash;
          card.marketUrl = SBT_Utils.buildMarketListingUrl(753, hash);
        }
      }

      const stillUnresolved = unresolved.filter((card) => !card.marketHashName);
      if (stillUnresolved.length > 0) {
        const searchMaps = await fetchSetMarketHashesFromSearch(context.appId, context.isFoil);
        for (const card of stillUnresolved) {
          const hash = lookupMarketHash(card.title, searchMaps)
            || (String(context.appId) + '-' + card.title + (context.isFoil ? ' (Foil)' : ''));
          card.marketHashName = hash;
          card.marketUrl = SBT_Utils.buildMarketListingUrl(753, hash);
        }
      }
    }

    return cards.filter((card) => Boolean(card.marketHashName));
  }

  function hasCompleteListingCounts(priceData) {
    return Boolean(
      priceData
      && priceData.status === 'ok'
      && typeof priceData.qtyAtLowest === 'number' && priceData.qtyAtLowest > 0
      && typeof priceData.totalListings === 'number' && priceData.totalListings > 0
    );
  }

  function listingCountScore(priceData) {
    if (!priceData || priceData.status !== 'ok') return -1;
    let score = 0;
    if (typeof priceData.qtyAtLowest === 'number' && priceData.qtyAtLowest > 0) score++;
    if (typeof priceData.totalListings === 'number' && priceData.totalListings > 0) score++;
    return score;
  }

  function chooseBetterPriceData(fresh, fallback) {
    if (!fallback) return fresh;
    if (fresh.status === 'ok') {
      return listingCountScore(fresh) >= listingCountScore(fallback) ? fresh : fallback;
    }
    if (fresh.status === 'no_listings') {
      return fresh;
    }
    return fallback;
  }

  async function fetchSingleCardPrice(marketHashName, context) {
    return SBT_Utils.fetchUnifiedMarketPrice({
      appId: 753,
      marketHashName,
      country: context.country,
      language: context.language,
      expectedCurrency: context.expectedCurrency,
      loggedIn: context.loggedIn,
      credentials: 'include',
      rateLimitRetryDelayMs: RATE_LIMIT_RETRY_DELAY_MS,
      retryOrderbook: true,
      preferListingCounts: true
    });
  }

  function makeCacheKey(card, context) {
    return SBT_Utils.makeMarketSessionCacheKey(context.country, context.expectedCurrency, 753, card.marketHashName);
  }

  function saveCachedPrice(key, data) {
    let ttlMs = CACHE_TTL_EMPTY_MS;
    if (data.status === 'ok') {
      ttlMs = hasCompleteListingCounts(data) ? CACHE_TTL_OK_MS : CACHE_TTL_PARTIAL_MS;
    }
    SBT_Utils.saveMarketSessionCache(key, data, ttlMs);
  }

  function createSummaryBar(cards, onRefresh) {
    const existing = document.getElementById('sbt-gc-summary');
    if (existing) existing.remove();

    const bar = el('div', 'sbt-gc-summary');
    bar.id = 'sbt-gc-summary';

    const left = el('div', 'sbt-gc-summary-left');
    left.appendChild(el('span', 'sbt-header-title', 'Steam Badge Tools'));
    left.appendChild(el('span', 'sbt-header-sep', '|'));
    const statusSpan = el('span', 'sbt-gc-summary-status', 'Loading lowest sell prices...');
    left.appendChild(statusSpan);

    const refreshBtn = el('button', 'sbt-btn sbt-btn-sm', '\u21BB Refresh');
    refreshBtn.type = 'button';
    refreshBtn.disabled = true;
    refreshBtn.addEventListener('click', () => onRefresh());

    bar.appendChild(left);
    bar.appendChild(refreshBtn);

    const cardGrid = document.querySelector('.badge_card_set_cards');
    const collectHeader = document.querySelector('.badge_cards_to_collect .badge_card_to_collect_header');
    if (cardGrid && cardGrid.parentNode) {
      cardGrid.parentNode.insertBefore(bar, cardGrid);
    } else if (collectHeader && collectHeader.parentNode) {
      collectHeader.parentNode.insertBefore(bar, collectHeader.nextSibling);
    } else if (cards[0] && (cards[0].gridEl || cards[0].collectEl)) {
      const firstEl = cards[0].gridEl || cards[0].collectEl;
      firstEl.parentNode.insertBefore(bar, firstEl);
    }

    _summaryElements = { bar, statusSpan, refreshBtn };
  }

  function ensureCardUiPlaceholders(card) {
    if (card.gridEl) {
      const oldGridRow = card.gridEl.querySelector('.sbt-gc-card-price');
      if (oldGridRow) oldGridRow.remove();

      const gridRow = el('div', 'sbt-gc-card-price sbt-gc-loading', 'Loading\u2026');
      const subtitleEl = card.gridEl.querySelector('.badge_card_set_text:not(.badge_card_set_title)');
      if (subtitleEl && subtitleEl.parentNode) {
        subtitleEl.parentNode.insertBefore(gridRow, subtitleEl.nextSibling);
      } else {
        card.gridEl.appendChild(gridRow);
      }
      card.ui.gridRow = gridRow;
    }

    if (card.collectEl) {
      const oldRow = card.collectEl.querySelector('.sbt-gc-collect-price');
      if (oldRow) oldRow.remove();

      const targetParent = card.collectEl.querySelector('.badge_card_collect_text')
        || card.collectEl.querySelector('.badge_card_to_collect_info')
        || card.collectEl;

      const row = el('div', 'sbt-gc-collect-price sbt-gc-loading', 'Loading\u2026');
      targetParent.appendChild(row);
      card.ui.collectRow = row;
    }
  }

  function buildPriceTooltip(priceData, formattedPrice, context) {
    if (!priceData) return '';
    if (priceData.status === 'ok') {
      const parts = ['Lowest sell: ' + formattedPrice];
      if (typeof priceData.qtyAtLowest === 'number' && priceData.qtyAtLowest > 0) {
        parts.push(priceData.qtyAtLowest.toLocaleString() + ' at this price');
      }
      if (typeof priceData.totalListings === 'number' && priceData.totalListings > 0) {
        parts.push(priceData.totalListings.toLocaleString() + ' listed');
      } else if (typeof priceData.volume === 'number' && priceData.volume > 0) {
        parts.push(priceData.volume.toLocaleString() + ' sold (24h)');
      }
      if (typeof priceData.highestBuyCents === 'number' && priceData.highestBuyCents > 0) {
        parts.push('Highest buy: ' + SBT_Utils.formatPriceMinorUnits(priceData.highestBuyCents, priceData.currency || context.expectedCurrency));
      }
      return parts.join(' \u00B7 ');
    }
    if (priceData.status === 'no_listings') {
      return 'No active sell listings on Steam Market';
    }
    if (priceData.status === 'rate_limited') {
      return 'Rate limited by Steam Market — try Refresh in a moment';
    }
    return 'Could not load Steam Market price';
  }

  function renderPriceRow(row, card, priceData, baseClassName, formatted, tooltip) {
    row.className = baseClassName;
    row.textContent = '';
    row.title = tooltip;

    if (priceData.status === 'ok' && formatted) {
      const valEl = card.marketUrl ? el('a', 'sbt-gc-price-val', formatted) : el('span', 'sbt-gc-price-val', formatted);
      if (card.marketUrl) {
        valEl.href = card.marketUrl;
        valEl.target = '_blank';
        valEl.rel = 'noopener noreferrer';
      }
      row.appendChild(valEl);

      const metaParts = [];
      if (typeof priceData.qtyAtLowest === 'number' && priceData.qtyAtLowest > 0) {
        metaParts.push(priceData.qtyAtLowest.toLocaleString() + ' available');
      }
      if (typeof priceData.totalListings === 'number' && priceData.totalListings > 0) {
        metaParts.push(priceData.totalListings.toLocaleString() + ' listed');
      }
      if (metaParts.length > 0) {
        row.appendChild(document.createTextNode(' '));
        row.appendChild(el('span', 'sbt-gc-price-meta', '(' + metaParts.join(' \u00B7 ') + ')'));
      }
    } else if (priceData.status === 'no_listings') {
      row.appendChild(el('span', 'sbt-gc-price-muted', 'No active listings'));
    } else if (priceData.status === 'rate_limited') {
      row.appendChild(el('span', 'sbt-gc-price-error', 'Rate limited by Steam'));
    } else {
      row.appendChild(el('span', 'sbt-gc-price-error', 'Unavailable'));
    }
  }

  function updateCardPriceUI(card, priceData, context) {
    card.priceData = priceData;
    const currency = (priceData && priceData.currency) || context.expectedCurrency;
    const lowestCents = (priceData && (priceData.lowestSellCents || priceData.lowestPriceCents)) || 0;
    const formatted = (priceData && priceData.status === 'ok' && lowestCents > 0)
      ? SBT_Utils.formatPriceMinorUnits(lowestCents, currency)
      : null;
    const tooltip = buildPriceTooltip(priceData, formatted, context);

    if (card.ui.gridRow) {
      renderPriceRow(card.ui.gridRow, card, priceData, 'sbt-gc-card-price', formatted, tooltip);
    }
    if (card.ui.collectRow) {
      renderPriceRow(card.ui.collectRow, card, priceData, 'sbt-gc-collect-price', formatted, tooltip);
    }
  }

  function summarizeCardSubset(cardList, context) {
    const priced = cardList.filter((c) => {
      const cents = c.priceData && (c.priceData.lowestSellCents || c.priceData.lowestPriceCents);
      return c.priceData && c.priceData.status === 'ok' && cents > 0;
    });
    const currencies = new Set(priced.map((c) => c.priceData.currency || context.expectedCurrency));
    const singleCurrency = currencies.size === 1;
    const currencyCode = singleCurrency ? (priced[0].priceData.currency || context.expectedCurrency) : context.expectedCurrency;
    const totalCents = singleCurrency
      ? priced.reduce((sum, c) => sum + (c.priceData.lowestSellCents || c.priceData.lowestPriceCents || 0), 0)
      : 0;

    return {
      totalCount: cardList.length,
      pricedCount: priced.length,
      allPriced: priced.length === cardList.length && cardList.length > 0,
      singleCurrency,
      formattedTotal: singleCurrency ? SBT_Utils.formatPriceMinorUnits(totalCents, currencyCode) : null
    };
  }

  function appendTotalFragment(container, summary, fullLabel, partialLabel) {
    const prefix = summary.allPriced
      ? fullLabel
      : (partialLabel + ' (' + summary.pricedCount + '/' + summary.totalCount + ' priced): ');
    container.appendChild(document.createTextNode(prefix));
    container.appendChild(el('span', 'sbt-gc-summary-total', (summary.allPriced ? '' : '\u2265 ') + summary.formattedTotal));
  }

  function updateSummaryUI(cards, isLoading, processedCount, context) {
    if (!_summaryElements) return;
    const { statusSpan, refreshBtn } = _summaryElements;

    refreshBtn.disabled = isLoading;
    statusSpan.textContent = '';

    const totalCards = cards.length;
    if (isLoading) {
      statusSpan.textContent = 'Loading lowest sell prices (' + processedCount + '/' + totalCards + ')\u2026';
      return;
    }

    const allSummary = summarizeCardSubset(cards, context);
    const missingCards = cards.filter((c) => c.isMissing);
    const rateLimited = cards.some((c) => c.priceData && c.priceData.status === 'rate_limited');

    if (allSummary.pricedCount === 0) {
      statusSpan.textContent = rateLimited
        ? 'Rate limited by Steam Market — try Refresh later'
        : 'No active market listings found for these cards';
      return;
    }

    let showedRateLimited = false;
    if (missingCards.length > 0) {
      const missingSummary = summarizeCardSubset(missingCards, context);
      if (missingSummary.pricedCount === 0) {
        const missingRateLimited = missingCards.some((c) => c.priceData && c.priceData.status === 'rate_limited');
        showedRateLimited = missingRateLimited;
        statusSpan.textContent = missingRateLimited
          ? 'Missing cards rate limited'
          : 'No active listings for missing cards';
      } else if (!missingSummary.singleCurrency) {
        statusSpan.textContent = 'Loaded prices for ' + missingSummary.pricedCount + '/' + missingSummary.totalCount + ' missing cards';
      } else {
        appendTotalFragment(statusSpan, missingSummary, 'Missing cards total: ', 'Est. total');
      }

      if (cards.length > missingCards.length && allSummary.singleCurrency) {
        statusSpan.appendChild(el('span', 'sbt-gc-price-meta', ' \u00B7 '));
        appendTotalFragment(statusSpan, allSummary, 'Full set: ', 'Full set');
      }
    } else if (allSummary.singleCurrency) {
      appendTotalFragment(statusSpan, allSummary, 'Full set total: ', 'Est. full set');
    } else {
      statusSpan.textContent = 'Loaded prices for ' + allSummary.pricedCount + '/' + allSummary.totalCount + ' cards';
    }

    if (rateLimited && !showedRateLimited) {
      statusSpan.appendChild(el('span', 'sbt-gc-price-error', ' \u00B7 Rate limited'));
    }
  }

  async function runPriceLoad(cards, context, { forceRefresh = false } = {}) {
    const runId = ++_activeRunId;
    let processedCount = 0;

    cards.forEach((card) => {
      card.priceData = null;
      ensureCardUiPlaceholders(card);
    });
    updateSummaryUI(cards, true, 0, context);

    const keys = cards.map((c) => makeCacheKey(c, context));
    const cachedMap = forceRefresh ? {} : await SBT_Utils.getMarketSessionCache(keys);
    if (runId !== _activeRunId) return;

    const toFetch = [];
    cards.forEach((card, idx) => {
      const key = keys[idx];
      const cached = cachedMap[key];
      if (cached && cached.status === 'no_listings') {
        updateCardPriceUI(card, cached, context);
        processedCount++;
      } else if (cached && cached.status === 'ok' && hasCompleteListingCounts(cached)) {
        updateCardPriceUI(card, cached, context);
        processedCount++;
      } else if (cached && cached.status === 'ok') {
        // Show partial cached price right away, but re-fetch to populate listing counts.
        updateCardPriceUI(card, cached, context);
        toFetch.push({ card, key, fallbackData: cached });
      } else {
        toFetch.push({ card, key, fallbackData: null });
      }
    });

    // Fetch missing cards first so completion totals resolve promptly.
    toFetch.sort((a, b) => Number(Boolean(b.card.isMissing)) - Number(Boolean(a.card.isMissing)));

    updateSummaryUI(cards, toFetch.length > 0, processedCount, context);

    for (let i = 0; i < toFetch.length; i++) {
      if (runId !== _activeRunId) return;
      const { card, key, fallbackData } = toFetch[i];

      const priceData = await fetchSingleCardPrice(card.marketHashName, context);
      if (runId !== _activeRunId) return;

      const finalData = chooseBetterPriceData(priceData, fallbackData);
      updateCardPriceUI(card, finalData, context);
      processedCount++;

      if ((priceData.status === 'ok' || priceData.status === 'no_listings') && finalData === priceData) {
        saveCachedPrice(key, finalData);
      }

      if (priceData.status === 'rate_limited') {
        for (let j = i + 1; j < toFetch.length; j++) {
          if (!toFetch[j].fallbackData) {
            updateCardPriceUI(toFetch[j].card, {
              status: 'rate_limited',
              lowestSellCents: 0,
              currency: context.expectedCurrency,
              source: 'rate_limited'
            }, context);
          }
        }
        break;
      }

      updateSummaryUI(cards, i < toFetch.length - 1, processedCount, context);

      if (i < toFetch.length - 1) {
        const waitMs = (priceData.source === 'orderbook' && !priceData.orderbookRateLimited)
          ? ORDERBOOK_DELAY_MS
          : FALLBACK_DELAY_MS;
        await SBT_Utils.delay(waitMs);
      }
    }

    if (runId !== _activeRunId) return;
    updateSummaryUI(cards, false, cards.length, context);
  }

  async function init() {
    const context = extractGamecardsContext();
    if (!context) return;

    const cards = await collectCards(context);
    if (!cards || cards.length === 0) return;

    const cardGrid = document.querySelector('.badge_card_set_cards');
    if (cardGrid && cards.some((c) => Boolean(c.gridEl))) {
      if (window.getComputedStyle(cardGrid).display === 'block') {
        cardGrid.classList.add('sbt-gc-grid-flex');
      }
    }

    createSummaryBar(cards, () => {
      runPriceLoad(cards, context, { forceRefresh: true });
    });

    await runPriceLoad(cards, context, { forceRefresh: false });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
