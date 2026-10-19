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
  const REQUEST_DELAY_MS = 8000; // Exactamente 8 segundos entre peticiones

  function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async function fetchPrice(appid, marketHashName, currency = 3, country = 'ES') {
    const key = String(appid) + '_' + String(marketHashName);
    if (_cache.has(key)) {
      return _cache.get(key);
    }

    // Si ya hay una consulta en curso para el mismo item, agruparla a la misma promesa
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

    while (_queue.length > 0) {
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
          // Si priceoverview está temporalmente bloqueado por IP, consultamos la página html del listing de mercado
          console.warn('[SBT] priceoverview rate-limited (429). Falling back to market listing page...');
          try {
            const listingUrl = 'https://steamcommunity.com/market/listings/' + task.appid + '/' + encodedName;
            const listingResp = await fetch(listingUrl, { credentials: 'include' });
            console.log('[SBT] Listing URL requested:', listingUrl, 'Status:', listingResp.status);
            if (listingResp.ok) {
              const html = await listingResp.text();
              console.log('[SBT] Listing page loaded (' + html.length + ' chars). Searching price markers...');
              
              let parsedCents = 0;

              // Strategy A: Direct item_nameid in HTML
              const itemIdMatch = html.match(/Market_LoadOrderSpread\(\s*(\d+)\s*\)/i)
                || html.match(/ItemActivityTicker\.Start\(\s*(\d+)\s*\)/i)
                || html.match(/item_nameid["']?\s*[:=]\s*["']?(\d+)/i)
                || html.match(/"item_nameid"\s*:\s*"(\d+)"/i);

              if (itemIdMatch && itemIdMatch[1]) {
                try {
                  const itemId = itemIdMatch[1];
                  console.log('[SBT] Found item_nameid:', itemId, 'Fetching itemordershistogram...');
                  const histUrl = 'https://steamcommunity.com/market/itemordershistogram?country=' + task.country + '&language=spanish&currency=' + task.currency + '&item_nameid=' + itemId + '&two_factor=0';
                  const histResp = await fetch(histUrl, { credentials: 'include' });
                  if (histResp.ok) {
                    const histData = await histResp.json();
                    console.log('[SBT] itemordershistogram response:', histData?.lowest_sell_order);
                    if (histData && histData.lowest_sell_order) {
                      parsedCents = parseInt(histData.lowest_sell_order, 10);
                    } else if (histData && histData.sell_order_graph && histData.sell_order_graph.length > 0) {
                      parsedCents = Math.round(histData.sell_order_graph[0][0] * 100);
                    }
                  }
                } catch (e) {
                  console.warn('[SBT] itemordershistogram fetch error:', e);
                }
              } else {
                console.log('[SBT] No item_nameid match found in listing HTML.');
              }

              // Strategy B: Embedded g_rgListingInfo price (active non-commodity listings)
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

              // Strategy D: Search Render endpoint (/market/search/render/) with strict exact match
              if (!parsedCents || parsedCents <= 0) {
                try {
                  const cleanName = task.marketHashName.replace(/^\d+-/, '').trim();
                  const queriesToTry = [
                    encodeURIComponent('"' + task.marketHashName + '"'),
                    encodeURIComponent('"' + cleanName + '"'),
                    encodeURIComponent(task.marketHashName),
                    encodeURIComponent(cleanName)
                  ];

                  // Extract game appid if marketHashName is formatted like "292410-:DYNO:"
                  const gameAppIdMatch = task.marketHashName.match(/^(\d+)-/);
                  const gameTag = gameAppIdMatch ? ('&category_753_Game[]=tag_app_' + gameAppIdMatch[1]) : '';

                  for (const q of queriesToTry) {
                    // Try with game tag filter first for pinpoint accuracy, then general
                    const searchUrls = [
                      'https://steamcommunity.com/market/search/render/?query=' + q + '&start=0&count=10&appid=' + task.appid + gameTag + '&norender=1',
                      'https://steamcommunity.com/market/search/render/?query=' + q + '&start=0&count=10&appid=' + task.appid + '&norender=1'
                    ];

                    for (const sUrl of searchUrls) {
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
                            console.log('[SBT] Matched exact candidate:', match.name, 'Hash:', match.hash_name, 'Price:', match.sell_price, match.sell_price_text);
                            if (match.sell_price) {
                              parsedCents = match.sell_price;
                              break;
                            } else if (match.sell_price_text) {
                              parsedCents = SBT_Fees.parseSteamPriceToCents(match.sell_price_text);
                              if (parsedCents > 0) break;
                            }
                          }
                        }
                      }
                    }
                    if (parsedCents > 0) break;
                  }
                } catch (sErr) {
                  console.warn('[SBT] Search render fallback error:', sErr);
                }
              }

              if (parsedCents > 0) {
                console.log('[SBT] Successfully retrieved market price via listing fallback:', task.marketHashName, parsedCents, 'cents');
                result = {
                  lowestPriceCents: parsedCents,
                  medianPriceCents: parsedCents,
                  effectivePriceCents: parsedCents,
                  raw: { source: 'market_listing_page' },
                  status: 'ok'
                };
                _cache.set(key, result);
              } else {
                // Diagnostic sample log: first 400 chars of market elements in html
                const sample = (html.match(/market_[a-zA-Z0-9_]+/g) || []).slice(0, 15).join(', ');
                console.warn('[SBT] Could not parse order price for:', task.marketHashName, 'Markers in page:', sample);
              }
            }
          } catch (fallbackErr) {
            console.warn('[SBT] Listing page fallback error:', fallbackErr);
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
        console.warn('[SBT] Error fetching price for:', task.marketHashName, err);
        result = {
          lowestPriceCents: 0,
          medianPriceCents: 0,
          effectivePriceCents: 0,
          raw: null,
          status: 'error'
        };
      }

      notifyListeners(key, result);

      // Si quedan elementos en la cola, esperar rigurosamente 8 segundos entre cada petición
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

  return {
    fetchPrice,
    getCachedPrice,
    clearCache,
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
          results.push({ item: items[i], success: false, status: 'Canceled by user' });
          continue;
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
      if (err.name !== 'AbortError') {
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
    _isSelling = false;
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
