/**
 * Steam Badge Tools — Gamecards Missing Card Price Overlay
 *
 * Modifies Steam gamecard pages (/id/<user>/gamecards/<appid>, /profiles/<id>/gamecards/<appid>, /my/gamecards/<appid>)
 * to display the lowest active sell price for every missing (unowned) trading card,
 * along with available listing counts and the estimated total to complete the set.
 */

(function SBT_GamecardsMain() {
  'use strict';

  const el = SBT_Utils.el;
  const CACHE_TTL_OK_MS = 10 * 60 * 1000;      // 10 minutes for priced cards
  const CACHE_TTL_EMPTY_MS = 5 * 60 * 1000;    // 5 minutes for zero active listings
  const ORDERBOOK_DELAY_MS = 450;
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

  function normalizeTitleForMatch(text) {
    return String(text || '')
      .replace(/\s*\((?:Foil(?:\s+Trading\s+Card)?|Trading\s+Card)\)\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function extractMultibuyHashes(appId) {
    const map = new Map();
    const link = document.querySelector('a[href*="/market/multibuy"]');
    if (!link) return map;

    try {
      const url = new URL(link.href, window.location.origin);
      const items = url.searchParams.getAll('items[]');
      const prefix = String(appId) + '-';
      for (const hashName of items) {
        if (!hashName.startsWith(prefix)) continue;
        const cardTitlePart = normalizeTitleForMatch(hashName.slice(prefix.length));
        if (cardTitlePart && !map.has(cardTitlePart)) {
          map.set(cardTitlePart, hashName);
        }
      }
    } catch (e) { /* ignore malformed URL */ }

    return map;
  }

  async function fetchSetMarketHashesFromSearch(appId, isFoil) {
    const map = new Map();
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
    if (!Array.isArray(results)) return map;

    const prefix = String(appId) + '-';
    for (const item of results) {
      const assetDesc = item && item.asset_description;
      const hashName = (item && item.strHash) || (assetDesc && assetDesc.market_hash_name) || (item && item.hash_name);
      if (!hashName) continue;

      const rawTitle = hashName.startsWith(prefix)
        ? hashName.slice(prefix.length)
        : ((assetDesc && assetDesc.name) || item.name || hashName);
      const norm = normalizeTitleForMatch(rawTitle);
      if (norm && !map.has(norm)) {
        map.set(norm, hashName);
      }
    }

    return map;
  }

  async function collectMissingCards(context) {
    const collectEls = Array.from(document.querySelectorAll('.badge_cards_to_collect .badge_card_to_collect'));
    if (collectEls.length === 0) return [];

    const missingCards = collectEls.map((collectEl) => {
      const textWrap = collectEl.querySelector('.badge_card_collect_text') || collectEl;
      const title = extractCardTitle(textWrap.querySelector('.badge_card_set_title'));
      const marketLinkEl = collectEl.querySelector('.badge_card_to_collect_links a[href*="/market/listings/753/"]');
      const marketHashName = extractMarketHashFromHref(marketLinkEl ? marketLinkEl.getAttribute('href') : '');
      const marketUrl = marketLinkEl
        ? marketLinkEl.href
        : (marketHashName ? SBT_Utils.buildMarketListingUrl(753, marketHashName) : null);

      return {
        title,
        marketHashName,
        marketUrl,
        collectEl,
        priceData: null,
        ui: {}
      };
    });

    const unresolved = missingCards.filter((card) => !card.marketHashName && card.title);
    if (unresolved.length > 0) {
      const multibuyMap = extractMultibuyHashes(context.appId);
      for (const card of unresolved) {
        const hash = multibuyMap.get(normalizeTitleForMatch(card.title));
        if (hash) {
          card.marketHashName = hash;
          card.marketUrl = SBT_Utils.buildMarketListingUrl(753, hash);
        }
      }

      const stillUnresolved = unresolved.filter((card) => !card.marketHashName);
      if (stillUnresolved.length > 0) {
        const searchMap = await fetchSetMarketHashesFromSearch(context.appId, context.isFoil);
        for (const card of stillUnresolved) {
          const hash = searchMap.get(normalizeTitleForMatch(card.title))
            || (String(context.appId) + '-' + card.title + (context.isFoil ? ' (Foil)' : ''));
          card.marketHashName = hash;
          card.marketUrl = SBT_Utils.buildMarketListingUrl(753, hash);
        }
      }
    }

    return missingCards.filter((card) => Boolean(card.marketHashName));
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
      rateLimitRetryDelayMs: RATE_LIMIT_RETRY_DELAY_MS
    });
  }

  function makeCacheKey(card, context) {
    return SBT_Utils.makeMarketSessionCacheKey(context.country, context.expectedCurrency, 753, card.marketHashName);
  }

  function saveCachedPrice(key, data) {
    const ttlMs = data.status === 'ok' ? CACHE_TTL_OK_MS : CACHE_TTL_EMPTY_MS;
    SBT_Utils.saveMarketSessionCache(key, data, ttlMs);
  }

  function createSummaryBar(missingCards, onRefresh) {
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

    const collectHeader = document.querySelector('.badge_cards_to_collect .badge_card_to_collect_header');
    if (collectHeader && collectHeader.parentNode) {
      collectHeader.parentNode.insertBefore(bar, collectHeader.nextSibling);
    } else {
      const cardGrid = document.querySelector('.badge_card_set_cards');
      if (cardGrid && cardGrid.parentNode) {
        cardGrid.parentNode.insertBefore(bar, cardGrid);
      } else if (missingCards[0] && missingCards[0].collectEl) {
        missingCards[0].collectEl.parentNode.insertBefore(bar, missingCards[0].collectEl);
      }
    }

    _summaryElements = { bar, statusSpan, refreshBtn };
  }

  function ensureCardUiPlaceholders(card) {
    if (!card.collectEl) return;
    const oldRow = card.collectEl.querySelector('.sbt-gc-collect-price');
    if (oldRow) oldRow.remove();

    const targetParent = card.collectEl.querySelector('.badge_card_collect_text')
      || card.collectEl.querySelector('.badge_card_to_collect_info')
      || card.collectEl;

    const row = el('div', 'sbt-gc-collect-price sbt-gc-loading', 'Lowest sell: loading\u2026');
    targetParent.appendChild(row);
    card.ui.collectRow = row;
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

  function updateCardPriceUI(card, priceData, context) {
    card.priceData = priceData;
    const currency = (priceData && priceData.currency) || context.expectedCurrency;
    const lowestCents = (priceData && (priceData.lowestSellCents || priceData.lowestPriceCents)) || 0;
    const formatted = (priceData && priceData.status === 'ok' && lowestCents > 0)
      ? SBT_Utils.formatPriceMinorUnits(lowestCents, currency)
      : null;
    const tooltip = buildPriceTooltip(priceData, formatted, context);

    if (card.ui.collectRow) {
      const row = card.ui.collectRow;
      row.className = 'sbt-gc-collect-price';
      row.textContent = '';
      row.title = tooltip;

      row.appendChild(el('span', 'sbt-gc-price-label', 'Lowest sell: '));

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
          row.appendChild(el('span', 'sbt-gc-price-meta', ' (' + metaParts.join(' \u00B7 ') + ')'));
        }
      } else if (priceData.status === 'no_listings') {
        row.appendChild(el('span', 'sbt-gc-price-muted', 'No active listings'));
      } else if (priceData.status === 'rate_limited') {
        row.appendChild(el('span', 'sbt-gc-price-error', 'Rate limited by Steam'));
      } else {
        row.appendChild(el('span', 'sbt-gc-price-error', 'Unavailable'));
      }
    }
  }

  function updateSummaryUI(missingCards, isLoading, processedCount, context) {
    if (!_summaryElements) return;
    const { statusSpan, refreshBtn } = _summaryElements;

    refreshBtn.disabled = isLoading;
    statusSpan.textContent = '';

    const totalCards = missingCards.length;
    if (isLoading) {
      statusSpan.textContent = 'Loading lowest sell prices (' + processedCount + '/' + totalCards + ')\u2026';
      return;
    }

    const priced = missingCards.filter((c) => {
      const cents = c.priceData && (c.priceData.lowestSellCents || c.priceData.lowestPriceCents);
      return c.priceData && c.priceData.status === 'ok' && cents > 0;
    });
    const rateLimited = missingCards.some((c) => c.priceData && c.priceData.status === 'rate_limited');

    if (priced.length === 0) {
      statusSpan.textContent = rateLimited
        ? 'Rate limited by Steam Market — try Refresh later'
        : 'No active market listings found for missing cards';
      return;
    }

    const currencies = new Set(priced.map((c) => c.priceData.currency || context.expectedCurrency));
    if (currencies.size > 1) {
      statusSpan.textContent = 'Loaded prices for ' + priced.length + '/' + totalCards + ' missing cards';
      return;
    }

    const currencyCode = priced[0].priceData.currency || context.expectedCurrency;
    const totalCents = priced.reduce((sum, c) => sum + (c.priceData.lowestSellCents || c.priceData.lowestPriceCents || 0), 0);
    const formattedTotal = SBT_Utils.formatPriceMinorUnits(totalCents, currencyCode);

    const allPriced = priced.length === totalCards;
    const prefix = allPriced ? 'Missing cards total: ' : 'Est. total (' + priced.length + '/' + totalCards + ' priced): ';
    statusSpan.appendChild(document.createTextNode(prefix));
    statusSpan.appendChild(el('span', 'sbt-gc-summary-total', (allPriced ? '' : '\u2265 ') + formattedTotal));

    if (rateLimited) {
      statusSpan.appendChild(el('span', 'sbt-gc-price-error', ' \u00B7 Rate limited'));
    }
  }

  async function runPriceLoad(missingCards, context, { forceRefresh = false } = {}) {
    const runId = ++_activeRunId;
    let processedCount = 0;

    missingCards.forEach((card) => {
      card.priceData = null;
      ensureCardUiPlaceholders(card);
    });
    updateSummaryUI(missingCards, true, 0, context);

    const keys = missingCards.map((c) => makeCacheKey(c, context));
    const cachedMap = forceRefresh ? {} : await SBT_Utils.getMarketSessionCache(keys);
    if (runId !== _activeRunId) return;

    const toFetch = [];
    missingCards.forEach((card, idx) => {
      const key = keys[idx];
      const cached = cachedMap[key];
      if (cached && (cached.status === 'ok' || cached.status === 'no_listings')) {
        updateCardPriceUI(card, cached, context);
        processedCount++;
      } else {
        toFetch.push({ card, key });
      }
    });

    updateSummaryUI(missingCards, toFetch.length > 0, processedCount, context);

    for (let i = 0; i < toFetch.length; i++) {
      if (runId !== _activeRunId) return;
      const { card, key } = toFetch[i];

      const priceData = await fetchSingleCardPrice(card.marketHashName, context);
      if (runId !== _activeRunId) return;

      updateCardPriceUI(card, priceData, context);
      processedCount++;

      if (priceData.status === 'ok' || priceData.status === 'no_listings') {
        saveCachedPrice(key, priceData);
      }

      if (priceData.status === 'rate_limited') {
        for (let j = i + 1; j < toFetch.length; j++) {
          updateCardPriceUI(toFetch[j].card, {
            status: 'rate_limited',
            lowestSellCents: 0,
            currency: context.expectedCurrency,
            source: 'rate_limited'
          }, context);
        }
        break;
      }

      updateSummaryUI(missingCards, i < toFetch.length - 1, processedCount, context);

      if (i < toFetch.length - 1) {
        const waitMs = (priceData.source === 'orderbook' && !priceData.orderbookRateLimited)
          ? ORDERBOOK_DELAY_MS
          : FALLBACK_DELAY_MS;
        await SBT_Utils.delay(waitMs);
      }
    }

    if (runId !== _activeRunId) return;
    updateSummaryUI(missingCards, false, missingCards.length, context);
  }

  async function init() {
    const context = extractGamecardsContext();
    if (!context) return;

    const missingCards = await collectMissingCards(context);
    if (!missingCards || missingCards.length === 0) return;

    createSummaryBar(missingCards, () => {
      runPriceLoad(missingCards, context, { forceRefresh: true });
    });

    await runPriceLoad(missingCards, context, { forceRefresh: false });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
