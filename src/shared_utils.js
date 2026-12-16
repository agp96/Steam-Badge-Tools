/**
 * Steam Badge Tools — Shared Utilities
 *
 * Centralizes DOM creation, delay/abort helpers, Steam currency tables,
 * price parsing/formatting, and Steam Community Market orderbook/fallback lookups.
 * Safe in both background scripts (no document) and content scripts.
 */

const SBT_Utils = (() => {
  'use strict';

  const CURRENCY_SYMBOLS = {
    1: '$',        // USD
    2: '\u00A3',   // GBP £
    3: '\u20AC',   // EUR €
    4: 'CHF',      // CHF
    5: '\u20BD',   // RUB ₽
    6: 'z\u0142',  // PLN zł
    7: 'R$',       // BRL
    8: '\u00A5',   // JPY ¥
    9: 'kr',       // NOK
    10: 'Rp',      // IDR
    11: 'RM',      // MYR
    12: '\u20B1',  // PHP ₱
    13: 'S$',      // SGD
    14: '\u0E3F',  // THB ฿
    15: '\u20AB',  // VND ₫
    16: '\u20A9',  // KRW ₩
    17: 'TL',      // TRY
    18: '\u20B4',  // UAH ₴
    19: 'Mex$',    // MXN
    20: 'CDN$',    // CAD
    21: 'A$',      // AUD
    22: 'NZ$',     // NZD
    23: 'CN\u00A5',// CNY
    24: '\u20B9',  // INR ₹
    25: 'CLP$',    // CLP
    26: 'PEN',     // PEN
    27: 'COP$',    // COP
    28: 'ZAR',     // ZAR
    29: 'HK$',     // HKD
    30: 'NT$',     // TWD
    31: 'SAR',     // SAR
    32: 'AED',     // AED
    34: 'ARS$',    // ARS
    35: '\u20AA',  // ILS ₪
    37: 'KZT',     // KZT
    38: 'KD',      // KWD
    39: 'QR',      // QAR
    40: '\u20A1',  // CRC ₡
    41: 'UYU$'     // UYU
  };

  const DEFAULT_CURRENCY_SYMBOL = '\u20AC';
  const ZERO_DECIMAL_CURRENCIES = new Set([8, 10, 15, 16, 25, 27, 37, 40]);

  const COUNTRY_TO_CURRENCY = {
    ES: 3, DE: 3, FR: 3, IT: 3, PT: 3, NL: 3, BE: 3, AT: 3, FI: 3, IE: 3,
    GR: 3, LU: 3, SK: 3, SI: 3, EE: 3, LV: 3, LT: 3, CY: 3, MT: 3, HR: 3,
    US: 1, GB: 2, UK: 2, CH: 4, RU: 5, PL: 6, BR: 7, JP: 8, NO: 9,
    ID: 10, MY: 11, PH: 12, SG: 13, TH: 14, VN: 15, KR: 16, TR: 17, UA: 18,
    MX: 19, CA: 20, AU: 21, NZ: 22, CN: 23, IN: 24, CL: 25, PE: 26, CO: 27,
    ZA: 28, HK: 29, TW: 30, SA: 31, AE: 32, AR: 34, IL: 35, KZ: 37, KW: 38,
    QA: 39, CR: 40, UY: 41
  };

  const MARKET_ACTION_HEADERS = {
    'Accept': 'application/json',
    'x-valve-request-type': 'queryAction'
  };

  function el(tag, cls, text) {
    if (typeof document === 'undefined') return null;
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function delay(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      let onAbort = null;
      const timer = setTimeout(() => {
        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }
        resolve();
      }, ms);
      if (signal) {
        onAbort = () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  function getCurrencySymbol(walletCurrency) {
    return CURRENCY_SYMBOLS[Number(walletCurrency)] || DEFAULT_CURRENCY_SYMBOL;
  }

  function inferCurrencyFromText(text) {
    if (!text || typeof text !== 'string') return 0;
    const checks = [
      ['Mex$', 19], ['CDN$', 20], ['CA$', 20], ['ARS$', 34], ['CLP$', 25],
      ['COP$', 27], ['UYU$', 41], ['NZ$', 22], ['HK$', 29], ['NT$', 30],
      ['CN\u00A5', 23], ['A$', 21], ['AU$', 21], ['S$', 13], ['R$', 7],
      ['\u20AC', 3], ['\u00A3', 2], ['\u20BD', 5], ['z\u0142', 6], ['\u00A5', 8],
      ['CHF', 4], ['kr', 9], ['Rp', 10], ['RM', 11], ['\u20B1', 12],
      ['\u0E3F', 14], ['\u20AB', 15], ['\u20A9', 16], ['TL', 17], ['\u20B4', 18],
      ['\u20B9', 24], ['\u20AA', 35], ['PEN', 26], ['ZAR', 28], ['SAR', 31],
      ['AED', 32], ['KZT', 37], ['KD', 38], ['QR', 39], ['\u20A1', 40],
      ['$', 1]
    ];
    for (const [symbol, code] of checks) {
      if (text.includes(symbol)) return code;
    }
    return 0;
  }

  function inferCurrencyFromCountry(country) {
    if (!country || typeof country !== 'string') return 3;
    return COUNTRY_TO_CURRENCY[country.trim().toUpperCase()] || 3;
  }

  function parseSteamPriceToCents(priceStr) {
    if (typeof priceStr === 'number') {
      return Math.max(0, Math.round(priceStr));
    }
    if (!priceStr || typeof priceStr !== 'string') {
      return 0;
    }

    let cleaned = priceStr.trim();
    cleaned = cleaned.replace(/&#(\d+);/g, (m, dec) => String.fromCharCode(Number(dec)));
    cleaned = cleaned.replace(/&[a-zA-Z]+;/g, '');
    cleaned = cleaned.replace(/,--/g, ',00').replace(/\.--/g, '.00');
    cleaned = cleaned.replace(/[^0-9.,-]/g, '');
    if (!cleaned) return 0;

    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');

    let standardNumStr = cleaned;
    if (lastComma !== -1 && lastDot !== -1) {
      standardNumStr = lastComma > lastDot
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned.replace(/,/g, '');
    } else if (lastComma !== -1) {
      standardNumStr = cleaned.replace(',', '.');
    }

    const floatVal = parseFloat(standardNumStr);
    if (Number.isNaN(floatVal) || floatVal < 0) {
      return 0;
    }

    return Math.round(floatVal * 100);
  }

  function formatPriceMinorUnits(cents, currencyCode = 3) {
    const safeCents = Math.max(0, Math.round(Number(cents) || 0));
    const code = Number(currencyCode) || 3;
    const symbol = getCurrencySymbol(code);

    if (ZERO_DECIMAL_CURRENCIES.has(code) && safeCents % 100 === 0) {
      return symbol + Math.round(safeCents / 100).toLocaleString();
    }

    const major = (safeCents / 100).toFixed(2);
    if (code === 3) {
      return major.replace('.', ',') + '\u20AC';
    }
    if (code === 1) {
      return '$' + major;
    }
    if (code === 2) {
      return '\u00A3' + major;
    }

    return symbol ? (major + ' ' + symbol) : major;
  }

  function encodeMarketHashName(marketHashName) {
    return encodeURIComponent(marketHashName)
      .replace(/!/g, '%21')
      .replace(/'/g, '%27')
      .replace(/\(/g, '%28')
      .replace(/\)/g, '%29')
      .replace(/\*/g, '%2A');
  }

  function buildMarketListingUrl(appId, marketHashName) {
    return 'https://steamcommunity.com/market/listings/' + encodeURIComponent(String(appId)) + '/' + encodeMarketHashName(marketHashName);
  }

  function parseJsonAttribute(element, attrName) {
    if (!element) return null;
    const raw = element.getAttribute(attrName);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  function parseApplicationConfig() {
    if (typeof document === 'undefined') {
      return { country: 'ES', language: 'english', loggedIn: false, steamId: null, expectedCurrency: 3 };
    }

    const appConfigEl = document.getElementById('application_config');
    const configData = parseJsonAttribute(appConfigEl, 'data-config') || {};
    const userInfoData = parseJsonAttribute(appConfigEl, 'data-userinfo') || {};

    const country = String(userInfoData.country_code || configData.COUNTRY || 'ES').toUpperCase();
    const language = String(configData.LANGUAGE || 'english');
    const loggedIn = Boolean(userInfoData.logged_in);
    const steamId = userInfoData.steamid ? String(userInfoData.steamid) : null;

    const walletEl = document.querySelector('#header_wallet_balance, .responsive_menu_user_wallet a');
    const walletCurrency = inferCurrencyFromText(walletEl ? walletEl.textContent : '');
    const expectedCurrency = walletCurrency || inferCurrencyFromCountry(country);

    return {
      country,
      language,
      loggedIn,
      steamId,
      expectedCurrency
    };
  }

  function toFiniteNumber(value) {
    if (value === null || value === undefined || value === '') return NaN;
    const num = Number(value);
    return Number.isFinite(num) ? num : NaN;
  }

  function parseOrderbookBook(book, fallbackCurrency = 3) {
    if (!book || typeof book !== 'object') return null;

    const currency = Number(book.eCurrency) || fallbackCurrency;
    const rawMinSell = toFiniteNumber(book.amtMinSellOrder);
    let minSell = rawMinSell > 0 ? rawMinSell : 0;

    let qtyAtLowest = null;
    if (Array.isArray(book.rgCompactSellOrders) && book.rgCompactSellOrders.length >= 2) {
      const firstPrice = toFiniteNumber(book.rgCompactSellOrders[0]) || 0;
      const firstQty = toFiniteNumber(book.rgCompactSellOrders[1]) || 0;
      if (minSell <= 0 && firstPrice > 0) {
        minSell = firstPrice;
      }
      if (minSell > 0 && firstPrice === minSell && firstQty > 0) {
        qtyAtLowest = firstQty;
      }
    }

    const rawTotal = toFiniteNumber(book.cSellOrders);
    const totalListings = rawTotal >= 0 ? rawTotal : null;
    const rawMaxBuy = toFiniteNumber(book.amtMaxBuyOrder);
    const highestBuyCents = rawMaxBuy > 0 ? rawMaxBuy : 0;

    if (minSell > 0) {
      return {
        status: 'ok',
        lowestSellCents: minSell,
        currency,
        qtyAtLowest,
        totalListings,
        highestBuyCents,
        source: 'orderbook'
      };
    }

    if (totalListings === 0 || (Array.isArray(book.rgCompactSellOrders) && book.rgCompactSellOrders.length === 0)) {
      return {
        status: 'no_listings',
        lowestSellCents: 0,
        currency,
        qtyAtLowest: 0,
        totalListings: 0,
        highestBuyCents,
        source: 'orderbook'
      };
    }

    return null;
  }

  async function fetchMarketAction(path, actionName, params, credentials = 'include') {
    try {
      const url = 'https://steamcommunity.com' + path
        + '?q=' + encodeURIComponent(actionName)
        + '&qp=' + encodeURIComponent(JSON.stringify(params));
      const resp = await fetch(url, { credentials, headers: MARKET_ACTION_HEADERS });
      if (!resp.ok) {
        return { ok: false, status: resp.status, data: null };
      }
      const rawText = await resp.text();
      let json = null;
      try {
        json = JSON.parse(rawText);
      } catch (e) {
        return { ok: false, status: resp.status, data: null };
      }
      if (!json || typeof json !== 'object') {
        return { ok: false, status: resp.status, data: null };
      }
      return { ok: true, status: resp.status, data: json.data ?? null };
    } catch (err) {
      return { ok: false, status: 0, data: null };
    }
  }

  async function fetchMarketOrderbook(appId, marketHashName, expectedCurrency = 3, credentials = 'include') {
    const obRes = await fetchMarketAction('/market/orderbook', 'Load', [Number(appId), marketHashName], credentials);
    if (obRes.status === 429) {
      return { rateLimited: true, rawCurrency: 0, result: null };
    }
    const book = obRes.ok && obRes.data && obRes.data.success ? obRes.data.data : null;
    if (!book || typeof book !== 'object') {
      return { rateLimited: false, rawCurrency: 0, result: null };
    }
    return {
      rateLimited: false,
      rawCurrency: Number(book.eCurrency) || 0,
      result: parseOrderbookBook(book, expectedCurrency)
    };
  }

  async function fetchPriceOverview(appId, marketHashName, country = 'ES', currency = 3, credentials = 'include') {
    const url = 'https://steamcommunity.com/market/priceoverview/?country=' +
      encodeURIComponent(country) +
      '&currency=' + encodeURIComponent(currency) +
      '&appid=' + encodeURIComponent(appId) +
      '&market_hash_name=' + encodeURIComponent(marketHashName);

    try {
      const resp = await fetch(url, { credentials });
      if (resp.status === 429) {
        return { rateLimited: true, result: null };
      }
      if (!resp.ok) {
        return { rateLimited: false, result: null };
      }

      const data = await resp.json().catch(() => null);
      if (!data || !data.success) {
        return { rateLimited: false, result: null };
      }

      const lowestCents = data.lowest_price ? parseSteamPriceToCents(data.lowest_price) : 0;
      const medianCents = data.median_price ? parseSteamPriceToCents(data.median_price) : 0;

      if (lowestCents > 0 || medianCents > 0) {
        const volume = data.volume
          ? (parseInt(String(data.volume).replace(/\D/g, ''), 10) || null)
          : null;
        return {
          rateLimited: false,
          result: {
            status: 'ok',
            lowestSellCents: lowestCents,
            medianPriceCents: medianCents,
            currency: Number(currency) || 3,
            qtyAtLowest: null,
            totalListings: null,
            volume,
            highestBuyCents: 0,
            source: 'priceoverview'
          }
        };
      }

      return {
        rateLimited: false,
        result: {
          status: 'no_listings',
          lowestSellCents: 0,
          medianPriceCents: 0,
          currency: Number(currency) || 3,
          qtyAtLowest: 0,
          totalListings: 0,
          highestBuyCents: 0,
          source: 'priceoverview'
        }
      };
    } catch (e) {
      return { rateLimited: false, result: null };
    }
  }

  function extractItemNameIdFromHtml(html) {
    if (!html) return null;
    const match = html.match(/Market_LoadOrderSpread\(\s*(\d+)\s*\)/i)
      || html.match(/ItemActivityTicker\.Start\(\s*(\d+)\s*\)/i)
      || html.match(/item_nameid["']?\s*[:=]\s*["']?(\d+)/i);
    return match && match[1] ? match[1] : null;
  }

  function extractTotalListingsFromSummary(summaryHtml) {
    if (!summaryHtml || typeof summaryHtml !== 'string') return null;
    const matches = summaryHtml.match(/market_commodity_orders_header_promote[^>]*>\s*([^<]+?)\s*</gi);
    if (!matches || matches.length < 2) return null;
    const firstMatch = matches[0].match(/>\s*([^<]+?)\s*</);
    if (!firstMatch || !firstMatch[1]) return null;
    const raw = firstMatch[1].trim();
    if (!/^\d(?:[\d.,\s\u00A0]*\d)?$/.test(raw)) return null;
    const parsed = parseInt(raw.replace(/\D/g, ''), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }

  async function fetchListingPriceFallback(appId, marketHashName, country = 'ES', language = 'english', currency = 3, credentials = 'include') {
    const listingUrl = buildMarketListingUrl(appId, marketHashName);
    try {
      const resp = await fetch(listingUrl, { credentials });
      if (resp.status === 429) {
        return { rateLimited: true, result: null };
      }
      if (!resp.ok) {
        return { rateLimited: false, result: null };
      }

      const html = await resp.text();
      let lowestCents = 0;
      let qtyAtLowest = null;
      let totalListings = null;
      let highestBuyCents = 0;

      const itemId = extractItemNameIdFromHtml(html);
      if (itemId) {
        const histUrl = 'https://steamcommunity.com/market/itemordershistogram?country=' +
          encodeURIComponent(country) +
          '&language=' + encodeURIComponent(language) +
          '&currency=' + encodeURIComponent(currency) +
          '&item_nameid=' + encodeURIComponent(itemId) +
          '&two_factor=0';

        const histResp = await fetch(histUrl, { credentials });
        if (histResp.status === 429) {
          return { rateLimited: true, result: null };
        }
        if (histResp.ok) {
          const hist = await histResp.json().catch(() => null);
          if (hist) {
            if (hist.lowest_sell_order) {
              lowestCents = parseInt(hist.lowest_sell_order, 10) || 0;
            }
            if (hist.highest_buy_order) {
              highestBuyCents = parseInt(hist.highest_buy_order, 10) || 0;
            }
            totalListings = extractTotalListingsFromSummary(hist.sell_order_summary);
            if (Array.isArray(hist.sell_order_graph) && hist.sell_order_graph.length > 0) {
              const firstPoint = hist.sell_order_graph[0];
              if (lowestCents <= 0 && typeof firstPoint[0] === 'number') {
                lowestCents = Math.round(firstPoint[0] * 100);
              }
              if (typeof firstPoint[1] === 'number' && firstPoint[1] > 0) {
                qtyAtLowest = firstPoint[1];
              }
            }
            if (hist.success === 1 && lowestCents <= 0 && (!hist.sell_order_graph || hist.sell_order_graph.length === 0)) {
              return {
                rateLimited: false,
                result: {
                  status: 'no_listings',
                  lowestSellCents: 0,
                  medianPriceCents: 0,
                  currency: Number(currency) || 3,
                  qtyAtLowest: 0,
                  totalListings: 0,
                  highestBuyCents,
                  source: 'listing_page'
                }
              };
            }
          }
        }
      }

      if (lowestCents <= 0) {
        const listingInfoMatch = html.match(/"converted_price"\s*:\s*(\d+)[\s\S]*?"converted_fee"\s*:\s*(\d+)/i);
        if (listingInfoMatch && listingInfoMatch[1]) {
          lowestCents = (parseInt(listingInfoMatch[1], 10) || 0) + (parseInt(listingInfoMatch[2] || '0', 10) || 0);
        }
      }

      if (lowestCents <= 0) {
        const priceMatch = html.match(/class="[^"]*market_listing_price_with_fee[^"]*"[^>]*>[\s\S]*?([0-9]+[.,][0-9]{2}[^<\r\n]*)/i)
          || html.match(/market_commodity_orders_header_prompts[\s\S]*?([0-9]+[.,][0-9]{2}[^<\r\n]*)/i)
          || html.match(/(?:A partir de|Starting at):?\s*<[^>]+>\s*([0-9]+[.,][0-9]{2}[^<\r\n]*)/i);
        if (priceMatch && priceMatch[1]) {
          lowestCents = parseSteamPriceToCents(priceMatch[1]);
        }
      }

      if (lowestCents > 0) {
        return {
          rateLimited: false,
          result: {
            status: 'ok',
            lowestSellCents: lowestCents,
            medianPriceCents: lowestCents,
            currency: Number(currency) || 3,
            qtyAtLowest,
            totalListings,
            highestBuyCents,
            source: 'listing_page'
          }
        };
      }

      return { rateLimited: false, result: null };
    } catch (e) {
      return { rateLimited: false, result: null };
    }
  }

  function makeMarketSessionCacheKey(country, currency, appId, marketHashName) {
    return String(country || 'ES').toUpperCase()
      + '_' + String(Number(currency) || 3)
      + '_' + String(appId)
      + '_' + String(marketHashName);
  }

  async function getMarketSessionCache(keys) {
    if (!Array.isArray(keys) || keys.length === 0) return {};
    if (typeof browser === 'undefined' || !browser.runtime || !browser.runtime.sendMessage) {
      return {};
    }
    try {
      const resp = await browser.runtime.sendMessage({
        action: 'SBT_GET_GAMECARD_PRICES_CACHE',
        keys
      });
      return (resp && resp.success && resp.prices) ? resp.prices : {};
    } catch (e) {
      return {};
    }
  }

  function saveMarketSessionCache(key, data, ttlMs) {
    if (!key || !data || typeof ttlMs !== 'number' || ttlMs <= 0) return;
    if (typeof browser === 'undefined' || !browser.runtime || !browser.runtime.sendMessage) {
      return;
    }
    browser.runtime.sendMessage({
      action: 'SBT_SET_GAMECARD_PRICE_CACHE',
      key,
      data,
      ttlMs
    }).catch(() => {});
  }

  function mergeListingCounts(baseResult, listingResult) {
    if (!baseResult || !listingResult || listingResult.status !== 'ok') return baseResult;
    const mergedQty = (typeof baseResult.qtyAtLowest === 'number' && baseResult.qtyAtLowest > 0)
      ? baseResult.qtyAtLowest
      : listingResult.qtyAtLowest;
    const mergedTotal = (typeof baseResult.totalListings === 'number' && baseResult.totalListings > 0)
      ? baseResult.totalListings
      : listingResult.totalListings;
    const mergedBuy = baseResult.highestBuyCents > 0
      ? baseResult.highestBuyCents
      : (listingResult.highestBuyCents || 0);
    return {
      ...baseResult,
      qtyAtLowest: mergedQty,
      totalListings: mergedTotal,
      highestBuyCents: mergedBuy
    };
  }

  async function fetchUnifiedMarketPrice({
    appId = 753,
    marketHashName,
    country = 'ES',
    language = 'english',
    expectedCurrency = 3,
    loggedIn = true,
    credentials = 'include',
    rateLimitRetryDelayMs = 2500,
    retryOrderbook = false,
    preferListingCounts = false
  }) {
    let backupOrderbook = null;
    let ob = await fetchMarketOrderbook(appId, marketHashName, expectedCurrency, credentials);

    if (ob.rateLimited) {
      if (rateLimitRetryDelayMs > 0) {
        await delay(rateLimitRetryDelayMs);
        const obRetry = await fetchMarketOrderbook(appId, marketHashName, expectedCurrency, credentials);
        if (!obRetry.rateLimited && obRetry.result) {
          ob = obRetry;
        }
      }
      if (ob.rateLimited) {
        const poAfter429 = await fetchPriceOverview(appId, marketHashName, country, expectedCurrency, credentials);
        if (poAfter429.result) {
          return { ...poAfter429.result, orderbookRateLimited: true };
        }
        return {
          status: 'rate_limited',
          lowestSellCents: 0,
          medianPriceCents: 0,
          highestBuyCents: 0,
          currency: expectedCurrency,
          source: 'rate_limited',
          orderbookRateLimited: true
        };
      }
    } else if (!ob.result && retryOrderbook) {
      await delay(500);
      const obRetry = await fetchMarketOrderbook(appId, marketHashName, expectedCurrency, credentials);
      if (!obRetry.rateLimited && obRetry.result) {
        ob = obRetry;
      }
    }

    if (ob.result) {
      const currencyMismatchLoggedOut = !loggedIn
        && expectedCurrency
        && ob.rawCurrency
        && ob.rawCurrency !== expectedCurrency;

      if (!currencyMismatchLoggedOut) {
        if (
          preferListingCounts
          && ob.result.status === 'ok'
          && ob.result.qtyAtLowest == null
          && ob.result.totalListings == null
        ) {
          const listing = await fetchListingPriceFallback(
            appId,
            marketHashName,
            country,
            language,
            expectedCurrency,
            credentials
          );
          if (listing.result) {
            return mergeListingCounts(ob.result, listing.result);
          }
        }
        return ob.result;
      }
      backupOrderbook = ob.result;
    }

    const po = await fetchPriceOverview(appId, marketHashName, country, expectedCurrency, credentials);
    if (po.rateLimited) {
      return backupOrderbook || {
        status: 'rate_limited',
        lowestSellCents: 0,
        medianPriceCents: 0,
        highestBuyCents: 0,
        currency: expectedCurrency,
        source: 'rate_limited'
      };
    }
    if (po.result && (po.result.status === 'no_listings' || po.result.lowestSellCents > 0 || po.result.medianPriceCents > 0)) {
      if (
        preferListingCounts
        && po.result.status === 'ok'
        && (po.result.qtyAtLowest == null || po.result.totalListings == null)
      ) {
        const listing = await fetchListingPriceFallback(
          appId,
          marketHashName,
          country,
          language,
          expectedCurrency,
          credentials
        );
        if (listing.result) {
          return mergeListingCounts(po.result, listing.result);
        }
      }
      return po.result;
    }

    const listing = await fetchListingPriceFallback(
      appId,
      marketHashName,
      country,
      language,
      expectedCurrency,
      credentials
    );
    if (listing.rateLimited) {
      return backupOrderbook || {
        status: 'rate_limited',
        lowestSellCents: 0,
        medianPriceCents: 0,
        highestBuyCents: 0,
        currency: expectedCurrency,
        source: 'rate_limited'
      };
    }
    if (listing.result) {
      return listing.result;
    }

    return backupOrderbook || {
      status: 'error',
      lowestSellCents: 0,
      medianPriceCents: 0,
      highestBuyCents: 0,
      currency: expectedCurrency,
      source: 'error'
    };
  }

  return {
    CURRENCY_SYMBOLS,
    DEFAULT_CURRENCY_SYMBOL,
    ZERO_DECIMAL_CURRENCIES,
    COUNTRY_TO_CURRENCY,
    el,
    delay,
    getCurrencySymbol,
    inferCurrencyFromText,
    inferCurrencyFromCountry,
    parseSteamPriceToCents,
    formatPriceMinorUnits,
    encodeMarketHashName,
    buildMarketListingUrl,
    parseJsonAttribute,
    parseApplicationConfig,
    parseOrderbookBook,
    fetchMarketAction,
    fetchMarketOrderbook,
    fetchPriceOverview,
    extractItemNameIdFromHtml,
    extractTotalListingsFromSummary,
    fetchListingPriceFallback,
    makeMarketSessionCacheKey,
    getMarketSessionCache,
    saveMarketSessionCache,
    fetchUnifiedMarketPrice
  };
})();
