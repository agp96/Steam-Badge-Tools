/**
 * Steam Badge Tools - Inventory Seller & Price Fetcher
 *
 * Uses Steam's /market/orderbook first (with /market/priceoverview/ and listing
 * histogram fallbacks) plus shared session caching, epoch-based cancellation,
 * and polite delays between unique uncached items.
 */
const SBT_PriceFetcher = (() => {
  'use strict';

  const _cache = new Map();
  const _pendingTasks = new Map(); // taskKey -> Array<{ resolve, epoch }>
  const _queue = [];
  let _isProcessing = false;
  let _queueEpoch = 0;
  let _delayAbortController = null;

  const ORDERBOOK_DELAY_MS = 1200;
  const FALLBACK_DELAY_MS = 4000;
  const CACHE_TTL_OK_MS = 10 * 60 * 1000;

  function makeItemKey(appid, marketHashName) {
    return String(appid) + '_' + String(marketHashName);
  }

  function makeSessionCacheKey(appid, marketHashName, country, currency) {
    return String(country || 'ES').toUpperCase() + '_' + String(currency || 3) + '_' + String(appid) + '_' + String(marketHashName);
  }

  async function readSessionCache(cacheKey) {
    if (typeof browser === 'undefined' || !browser.runtime || !browser.runtime.sendMessage) {
      return null;
    }
    try {
      const resp = await browser.runtime.sendMessage({
        action: 'SBT_GET_GAMECARD_PRICES_CACHE',
        keys: [cacheKey]
      });
      return (resp && resp.success && resp.prices && resp.prices[cacheKey]) || null;
    } catch (e) {
      return null;
    }
  }

  function writeSessionCache(cacheKey, data) {
    if (typeof browser === 'undefined' || !browser.runtime || !browser.runtime.sendMessage) {
      return;
    }
    if (!data || data.status !== 'ok') return;
    browser.runtime.sendMessage({
      action: 'SBT_SET_GAMECARD_PRICE_CACHE',
      key: cacheKey,
      data,
      ttlMs: CACHE_TTL_OK_MS
    }).catch(() => {});
  }

  function normalizeResult(rawResult) {
    if (!rawResult) {
      return {
        lowestPriceCents: 0,
        medianPriceCents: 0,
        effectivePriceCents: 0,
        highestBuyCents: 0,
        raw: null,
        status: 'error',
        source: 'error'
      };
    }

    const lowest = rawResult.lowestPriceCents ?? rawResult.lowestSellCents ?? 0;
    const median = rawResult.medianPriceCents ?? 0;
    const effective = lowest > 0 ? lowest : (median > 0 ? median : 0);

    return {
      lowestPriceCents: lowest,
      medianPriceCents: median,
      effectivePriceCents: effective,
      highestBuyCents: rawResult.highestBuyCents || 0,
      raw: rawResult.raw || { source: rawResult.source || 'market' },
      status: rawResult.status || 'ok',
      source: rawResult.source || 'orderbook'
    };
  }

  async function fetchSingleItemPrice(task) {
    const sessionKey = makeSessionCacheKey(task.appid, task.marketHashName, task.country, task.currency);
    const sessionHit = await readSessionCache(sessionKey);
    if (sessionHit && sessionHit.status === 'ok') {
      const normalized = normalizeResult(sessionHit);
      _cache.set(task.key, normalized);
      return { result: normalized, fromCache: true };
    }

    // 1. Primary: /market/orderbook
    const ob = await SBT_Utils.fetchMarketOrderbook(task.appid, task.marketHashName, task.currency, 'include');
    if (ob.rateLimited) {
      return {
        result: normalizeResult({ status: 'rate_limited', source: 'rate_limited' }),
        fromCache: false
      };
    }
    if (ob.result && (ob.result.status === 'ok' || ob.result.status === 'no_listings')) {
      const normalized = normalizeResult(ob.result);
      if (normalized.status === 'ok') {
        _cache.set(task.key, normalized);
        writeSessionCache(sessionKey, normalized);
      }
      return { result: normalized, fromCache: false };
    }

    // 2. Fallback: /market/priceoverview/
    const po = await SBT_Utils.fetchPriceOverview(task.appid, task.marketHashName, task.country, task.currency, 'include');
    if (po.rateLimited) {
      return {
        result: normalizeResult({ status: 'rate_limited', source: 'rate_limited' }),
        fromCache: false
      };
    }
    if (po.result) {
      const normalized = normalizeResult(po.result);
      if (normalized.status === 'ok') {
        _cache.set(task.key, normalized);
        writeSessionCache(sessionKey, normalized);
      }
      return { result: normalized, fromCache: false };
    }

    // 3. Fallback: Listing page + histogram
    const listing = await SBT_Utils.fetchListingPriceFallback(
      task.appid,
      task.marketHashName,
      task.country,
      task.language || 'english',
      task.currency,
      'include'
    );
    if (listing.rateLimited) {
      return {
        result: normalizeResult({ status: 'rate_limited', source: 'rate_limited' }),
        fromCache: false
      };
    }
    if (listing.result) {
      const normalized = normalizeResult(listing.result);
      if (normalized.status === 'ok') {
        _cache.set(task.key, normalized);
        writeSessionCache(sessionKey, normalized);
      }
      return { result: normalized, fromCache: false };
    }

    return {
      result: normalizeResult(null),
      fromCache: false
    };
  }

  async function fetchPrice(appid, marketHashName, currency = 3, country = 'ES', language = 'english') {
    const key = makeItemKey(appid, marketHashName);
    if (_cache.has(key)) {
      return _cache.get(key);
    }

    const epoch = _queueEpoch;
    if (_pendingTasks.has(key)) {
      return new Promise((resolve) => {
        _pendingTasks.get(key).push({ resolve, epoch });
      });
    }

    return new Promise((resolve) => {
      _pendingTasks.set(key, [{ resolve, epoch }]);
      _queue.push({ appid, marketHashName, currency, country, language, key, epoch });
      processQueue();
    });
  }

  async function processQueue() {
    if (_isProcessing || _queue.length === 0) return;
    _isProcessing = true;

    try {
      while (_queue.length > 0) {
        const task = _queue.shift();
        if (task.epoch !== _queueEpoch) {
          notifyListeners(task.key, task.epoch, normalizeResult({ status: 'aborted', source: 'aborted' }));
          continue;
        }

        if (_cache.has(task.key)) {
          notifyListeners(task.key, task.epoch, _cache.get(task.key));
          continue;
        }

        const { result, fromCache } = await fetchSingleItemPrice(task);

        if (task.epoch !== _queueEpoch) {
          notifyListeners(task.key, task.epoch, normalizeResult({ status: 'aborted', source: 'aborted' }));
          continue;
        }

        notifyListeners(task.key, task.epoch, result);

        if (!fromCache && _queue.length > 0) {
          const waitMs = result.source === 'orderbook' ? ORDERBOOK_DELAY_MS : FALLBACK_DELAY_MS;
          _delayAbortController = new AbortController();
          try {
            await SBT_Utils.delay(waitMs, _delayAbortController.signal);
          } catch (e) {
            // Delay aborted by abortFetching() — loop continues and checks task.epoch
          } finally {
            _delayAbortController = null;
          }
        }
      }
    } finally {
      _isProcessing = false;
      if (_queue.length > 0) {
        processQueue();
      }
    }
  }

  function notifyListeners(key, epoch, result) {
    const entries = _pendingTasks.get(key) || [];
    const remaining = [];
    for (const item of entries) {
      if (item.epoch === epoch) {
        try {
          item.resolve(result);
        } catch (e) {}
      } else {
        remaining.push(item);
      }
    }
    if (remaining.length > 0) {
      _pendingTasks.set(key, remaining);
    } else {
      _pendingTasks.delete(key);
    }
  }

  function getCachedPrice(appid, marketHashName) {
    return _cache.get(makeItemKey(appid, marketHashName)) || null;
  }

  function clearCache() {
    _cache.clear();
  }

  function abortFetching() {
    const prevEpoch = _queueEpoch;
    _queueEpoch++;

    if (_delayAbortController) {
      _delayAbortController.abort();
      _delayAbortController = null;
    }

    const abortedRes = normalizeResult({ status: 'aborted', source: 'aborted' });
    for (let i = _queue.length - 1; i >= 0; i--) {
      if (_queue[i].epoch === prevEpoch) {
        const task = _queue.splice(i, 1)[0];
        notifyListeners(task.key, prevEpoch, abortedRes);
      }
    }

    for (const [key] of _pendingTasks.entries()) {
      notifyListeners(key, prevEpoch, abortedRes);
    }
  }

  return {
    fetchPrice,
    getCachedPrice,
    clearCache,
    abortFetching,
    ORDERBOOK_DELAY_MS
  };
})();

const SBT_InventorySeller = (() => {
  'use strict';

  const DEFAULT_SELL_DELAY = 1350;
  let _abortController = null;
  let _isSelling = false;

  async function sellSingleItem(item, sessionId) {
    if (!item || !item.assetid || !sessionId) {
      return { success: false, status: 'Missing item data or sessionid' };
    }

    const price = Math.max(1, Math.round(Number(item.priceReceiveCents) || 1));
    const url = 'https://steamcommunity.com/market/sellitem/';

    const params = new URLSearchParams();
    params.append('sessionid', sessionId);
    params.append('appid', String(item.appid));
    params.append('contextid', String(item.contextid));
    params.append('assetid', String(item.assetid));
    params.append('amount', '1');
    params.append('price', String(price));

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
        },
        body: params.toString(),
        credentials: 'include'
      });

      if (!response.ok) {
        return { success: false, status: 'HTTP ' + response.status };
      }

      const data = await response.json();
      if (data && data.success) {
        if (data.requires_confirmation) {
          return { success: true, status: 'Needs Mobile Confirmation', details: data };
        }
        return { success: true, status: 'Listed successfully', details: data };
      }
      const errorMsg = (data && data.message) ? data.message : 'Unknown Steam error';
      return { success: false, status: 'Error: ' + errorMsg, details: data };
    } catch (err) {
      return { success: false, status: 'Exception: ' + err.message };
    }
  }

  async function sellBatch(items, sessionId, onProgress, sellDelay = DEFAULT_SELL_DELAY) {
    if (_isSelling) {
      return { total: 0, succeeded: 0, failed: 0, results: [], error: 'Sale in progress' };
    }

    _isSelling = true;
    _abortController = new AbortController();
    const signal = _abortController.signal;

    const results = [];
    let succeeded = 0;
    let failed = 0;

    try {
      for (let i = 0; i < items.length; i++) {
        if (signal.aborted) {
          for (let j = i; j < items.length; j++) {
            results.push({ item: items[j], success: false, status: 'Canceled by user' });
            failed++;
            if (onProgress) {
              onProgress(j + 1, items.length, items[j], { success: false, status: 'Canceled by user' });
            }
          }
          break;
        }

        const item = items[i];
        const res = await sellSingleItem(item, sessionId);
        results.push({ item, ...res });

        if (res.success) {
          succeeded++;
        } else {
          failed++;
        }

        if (onProgress) {
          onProgress(i + 1, items.length, item, res);
        }

        if (i < items.length - 1 && !signal.aborted) {
          await SBT_Utils.delay(sellDelay, signal);
        }
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        for (let j = results.length; j < items.length; j++) {
          results.push({ item: items[j], success: false, status: 'Canceled by user' });
          failed++;
          if (onProgress) {
            onProgress(j + 1, items.length, items[j], { success: false, status: 'Canceled by user' });
          }
        }
      } else {
        console.error('[SBT] Batch selling error:', err);
      }
    }

    _isSelling = false;
    _abortController = null;

    return { total: items.length, succeeded, failed, results };
  }

  function abort() {
    if (_abortController) {
      _abortController.abort();
    }
  }

  function isSelling() {
    return _isSelling;
  }

  return {
    sellSingleItem,
    sellBatch,
    abort,
    isSelling,
    DEFAULT_SELL_DELAY
  };
})();
