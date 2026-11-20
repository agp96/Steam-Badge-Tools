/**
 * Steam Badge Tools - Inventory Seller & Price Fetcher
 * 
 * Handles querying the Steam Community Market for current lowest & median prices,
 * and performing sequential automated sales via application/x-www-form-urlencoded.
 * Strict rate limiting: at least 8 seconds between price requests to prevent HTTP 429.
 */
const SBT_PriceFetcher = (() => {
  'use strict';

  const _cache = new Map();
  const _pendingTasks = new Map(); // key -> Array of { resolve, reject }
  const _queue = [];
  let _isProcessing = false;
  let _aborted = false;
  let _delayController = null;
  const REQUEST_DELAY_MS = 8000;

  function delay(ms) {
    return new Promise((resolve, reject) => {
      _delayController = new AbortController();
      const signal = _delayController.signal;
      const timer = setTimeout(() => {
        _delayController = null;
        resolve();
      }, ms);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        _delayController = null;
        resolve(); // Resolve (not reject) so processQueue can check _aborted
      });
    });
  }

  async function fetchPrice(appid, marketHashName, currency = 3, country = 'ES') {
    const key = String(appid) + '_' + String(marketHashName);
    if (_cache.has(key)) {
      return _cache.get(key);
    }

    if (_pendingTasks.has(key)) {
      return new Promise((resolve) => {
        _pendingTasks.get(key).push(resolve);
      });
    }

    return new Promise((resolve) => {
      _pendingTasks.set(key, [resolve]);
      _queue.push({ appid, marketHashName, currency, country, key });
      processQueue();
    });
  }

  async function processQueue() {
    if (_isProcessing || _queue.length === 0) return;
    _isProcessing = true;
    _aborted = false;

    while (_queue.length > 0) {
      if (_aborted) {
        // Drain remaining items as aborted
        while (_queue.length > 0) {
          const task = _queue.shift();
          notifyListeners(task.key, {
            lowestPriceCents: 0, medianPriceCents: 0, effectivePriceCents: 0,
            raw: null, status: 'aborted'
          });
        }
        break;
      }

      const task = _queue.shift();
      const key = task.key;

      if (_cache.has(key)) {
        notifyListeners(key, _cache.get(key));
        continue;
      }

      let result = null;

      try {
        const encodedName = encodeURIComponent(task.marketHashName);
        const urlPriceOverview = 'https://steamcommunity.com/market/priceoverview/?country=' + task.country + '&currency=' + task.currency + '&appid=' + task.appid + '&market_hash_name=' + encodedName;
        
        let response = await fetch(urlPriceOverview, {
          method: 'GET',
          credentials: 'include'
        });

        if (response.ok) {
          const data = await response.json();
          let lowestCents = 0;
          let medianCents = 0;

          if (data && data.success) {
            lowestCents = data.lowest_price ? SBT_Fees.parseSteamPriceToCents(data.lowest_price) : 0;
            medianCents = data.median_price ? SBT_Fees.parseSteamPriceToCents(data.median_price) : 0;
          }

          const effectiveCents = lowestCents > 0 ? lowestCents : (medianCents > 0 ? medianCents : 0);

          result = {
            lowestPriceCents: lowestCents,
            medianPriceCents: medianCents,
            effectivePriceCents: effectiveCents,
            raw: data,
            status: 'ok'
          };
          _cache.set(key, result);
        } else if (response.status === 429) {
          // Rate-limited on priceoverview, fall back to market listing page
          try {
            const listingUrl = 'https://steamcommunity.com/market/listings/' + task.appid + '/' + encodedName;
            const listingResp = await fetch(listingUrl, { credentials: 'include' });
            if (listingResp.ok) {
              const html = await listingResp.text();
              
              let parsedCents = 0;

              // Strategy A: Direct item_nameid in HTML
              const itemIdMatch = html.match(/Market_LoadOrderSpread\(\s*(\d+)\s*\)/i)
                || html.match(/ItemActivityTicker\.Start\(\s*(\d+)\s*\)/i)
                || html.match(/item_nameid["']?\s*[:=]\s*["']?(\d+)/i)
                || html.match(/"item_nameid"\s*:\s*"(\d+)"/i);

              if (itemIdMatch && itemIdMatch[1]) {
                try {
                  const itemId = itemIdMatch[1];
                  const histUrl = 'https://steamcommunity.com/market/itemordershistogram?country=' + task.country + '&language=spanish&currency=' + task.currency + '&item_nameid=' + itemId + '&two_factor=0';
                  const histResp = await fetch(histUrl, { credentials: 'include' });
                  if (histResp.ok) {
                    const histData = await histResp.json();
                    if (histData && histData.lowest_sell_order) {
                      parsedCents = parseInt(histData.lowest_sell_order, 10);
                    } else if (histData && histData.sell_order_graph && histData.sell_order_graph.length > 0) {
                      parsedCents = Math.round(histData.sell_order_graph[0][0] * 100);
                    }
                  }
                } catch (e) {
                  // itemordershistogram fetch error
                }
              }

              // Strategy B: Embedded g_rgListingInfo price
              if (!parsedCents || parsedCents <= 0) {
                const listingInfoMatch = html.match(/"converted_price"\s*:\s*(\d+)[\s\S]*?"converted_fee"\s*:\s*(\d+)/i);
                if (listingInfoMatch && listingInfoMatch[1]) {
                  const basePrice = parseInt(listingInfoMatch[1], 10);
                  const fee = parseInt(listingInfoMatch[2] || 0, 10);
                  parsedCents = basePrice + fee;
                }
              }

              // Strategy C: HTML price text matching
              if (!parsedCents || parsedCents <= 0) {
                const priceMatch = html.match(/class="[^"]*market_listing_price_with_fee[^"]*"[^>]*>[\s\S]*?([0-9]+[.,][0-9]{2}[^<\r\n]*)/i)
                  || html.match(/market_commodity_orders_header_prompts[\s\S]*?([0-9]+[.,][0-9]{2}[^<\r\n]*)/i)
                  || html.match(/market_commodity_orders_header_purple[\s\S]*?([0-9]+[.,][0-9]{2}[^<\r\n]*)/i)
                  || html.match(/(?:A partir de|Starting at):?\s*<[^>]+>\s*([0-9]+[.,][0-9]{2}[^<\r\n]*)/i)
                  || html.match(/class="[^"]*market_listing_price[^"]*"[^>]*>[\s\S]*?([0-9]+[.,][0-9]{2}[^<\r\n]*)/i);

                if (priceMatch && priceMatch[1]) {
                  parsedCents = SBT_Fees.parseSteamPriceToCents(priceMatch[1]);
                }
              }

              // Strategy D: Search Render endpoint with rate-limit delays and currency param
              if (!parsedCents || parsedCents <= 0) {
                try {
                  const cleanName = task.marketHashName.replace(/^\d+-/, '').trim();
                  const queriesToTry = [
                    encodeURIComponent('"' + task.marketHashName + '"'),
                    encodeURIComponent('"' + cleanName + '"'),
                    encodeURIComponent(task.marketHashName),
                    encodeURIComponent(cleanName)
                  ];

                  const gameAppIdMatch = task.marketHashName.match(/^(\d+)-/);
                  const gameTag = gameAppIdMatch ? ('&category_753_Game[]=tag_app_' + gameAppIdMatch[1]) : '';
                  let strategyDAborted = false;

                  for (const q of queriesToTry) {
                    if (strategyDAborted || _aborted) break;

                    const searchUrls = [
                      'https://steamcommunity.com/market/search/render/?query=' + q + '&start=0&count=10&appid=' + task.appid + gameTag + '&currency=' + task.currency + '&norender=1',
                      'https://steamcommunity.com/market/search/render/?query=' + q + '&start=0&count=10&appid=' + task.appid + '&currency=' + task.currency + '&norender=1'
                    ];

                    for (const sUrl of searchUrls) {
                      if (strategyDAborted || _aborted) break;

                      // Delay between search requests to avoid bursts after 429
                      await delay(2000);
                      const sResp = await fetch(sUrl, { credentials: 'include' });
                      if (sResp.ok) {
                        const sData = await sResp.json();
                        if (sData && sData.results && sData.results.length > 0) {
                          const match = sData.results.find(r => {
                            const rHash = (r.hash_name || '').toLowerCase();
                            const rName = (r.name || '').toLowerCase();
                            const tHash = task.marketHashName.toLowerCase();
                            const tClean = cleanName.toLowerCase();
                            return rHash === tHash || rName === tClean || rName === tHash || rHash.endsWith('-' + tClean);
                          });

                          if (match) {
                            if (match.sell_price) {
                              parsedCents = match.sell_price;
                              break;
                            } else if (match.sell_price_text) {
                              parsedCents = SBT_Fees.parseSteamPriceToCents(match.sell_price_text);
                              if (parsedCents > 0) break;
                            }
                          }
                        }
                      } else if (sResp.status === 429) {
                        // If search also returns 429, stop both loops
                        strategyDAborted = true;
                        break;
                      }
                    }
                    if (parsedCents > 0) break;
                  }
                } catch (sErr) {
                  // Search render fallback error
                }
              }

              if (parsedCents > 0) {
                result = {
                  lowestPriceCents: parsedCents,
                  medianPriceCents: parsedCents,
                  effectivePriceCents: parsedCents,
                  raw: { source: 'market_listing_page' },
                  status: 'ok'
                };
                _cache.set(key, result);
              }
            }
          } catch (fallbackErr) {
            // Listing page fallback error
          }

          if (!result) {
            result = {
              lowestPriceCents: 0,
              medianPriceCents: 0,
              effectivePriceCents: 0,
              raw: null,
              status: 'rate_limited'
            };
            await delay(5000);
          }
        } else {
          result = {
            lowestPriceCents: 0,
            medianPriceCents: 0,
            effectivePriceCents: 0,
            raw: null,
            status: 'error'
          };
        }
      } catch (err) {
        result = {
          lowestPriceCents: 0,
          medianPriceCents: 0,
          effectivePriceCents: 0,
          raw: null,
          status: 'error'
        };
      }

      notifyListeners(key, result);

      if (_queue.length > 0) {
        await delay(REQUEST_DELAY_MS);
      }
    }

    _isProcessing = false;
  }

  function notifyListeners(key, result) {
    const listeners = _pendingTasks.get(key) || [];
    _pendingTasks.delete(key);
    listeners.forEach(resolve => {
      try {
        resolve(result);
      } catch (e) {}
    });
  }

  function getCachedPrice(appid, marketHashName) {
    return _cache.get(String(appid) + '_' + String(marketHashName)) || null;
  }

  function clearCache() {
    _cache.clear();
  }

  /**
   * Aborts the current price-fetching queue and cancels any in-progress delay.
   */
  function abortFetching() {
    _aborted = true;
    // Cancel any in-progress delay timer
    if (_delayController) {
      _delayController.abort();
    }
    // Clear remaining queue immediately
    while (_queue.length > 0) {
      const task = _queue.shift();
      notifyListeners(task.key, {
        lowestPriceCents: 0, medianPriceCents: 0, effectivePriceCents: 0,
        raw: null, status: 'aborted'
      });
    }
  }

  return {
    fetchPrice,
    getCachedPrice,
    clearCache,
    abortFetching,
    REQUEST_DELAY_MS
  };
})();

const SBT_InventorySeller = (() => {
  'use strict';

  const DEFAULT_SELL_DELAY = 1350;
  let _abortController = null;
  let _isSelling = false;

  function delay(ms, signal) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      if (signal) {
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        });
      }
    });
  }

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
      } else {
        const errorMsg = (data && data.message) ? data.message : 'Unknown Steam error';
        return { success: false, status: 'Error: ' + errorMsg, details: data };
      }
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
          // Mark remaining items as canceled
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
          await delay(sellDelay, signal);
        }
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        // Mark all remaining items as canceled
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
    // Do NOT set _isSelling = false here — the loop in sellBatch
    // will handle cleanup and set _isSelling = false when it exits.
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
