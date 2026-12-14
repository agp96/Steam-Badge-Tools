/**
 * Steam Badge Tools — Background Service
 *
 * Handles Fanatical deal pricing, Drive (Google Drive / Google Sheets / OneDrive)
 * .ods library sync, Steam Store card/booster lookups, ASF IPC checks, STM bot list
 * caching, and shared market price session caching.
 */

const FANATICAL_STORE_ID = '15';
const ITAD_FANATICAL_SHOP_ID = 6;
const ITAD_DEFAULT_COUNTRY = 'ES';
const FANATICAL_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const FX_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const DEFAULT_USD_TO_EUR = 0.92;
const ODS_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000; // Auto-sync Drive every 6 hours

let _activeSyncPromise = null;

browser.runtime.onMessage.addListener((message) => {
  if (!message || !message.action) return;

  if (message.action === 'SBT_GET_FANATICAL_PRICE') {
    return handleFanaticalPriceRequest(message.payload || {}).catch((error) => ({
      success: false,
      error: error.message
    }));
  }

  if (message.action === 'SBT_PARSE_ODS_BASE64') {
    return handleParseOdsBase64(message.base64).catch((error) => ({
      success: false,
      error: error.message
    }));
  }

  if (message.action === 'SBT_SYNC_DRIVE_URL' || message.action === 'SBT_SYNC_ONEDRIVE_URL') {
    return handleSyncDriveUrl(message.url).catch((error) => ({
      success: false,
      error: error.message
    }));
  }

  if (message.action === 'SBT_CHECK_ODS_GAME') {
    return handleCheckOdsGame(message.rawTitle).catch((error) => ({
      loaded: false,
      owned: false,
      error: error.message
    }));
  }

  if (message.action === 'SBT_GET_CARDS_AND_BOOSTER') {
    return handleCardsAndBoosterRequest(
      message.appId,
      Boolean(message.hasTradingCardsInDom),
      message.country,
      message.currency
    ).catch((error) => ({
      success: false,
      error: error.message
    }));
  }

  if (message.action === 'SBT_ASF_TEST_AND_STATUS') {
    return handleAsfTestAndStatus().catch((error) => ({
      success: false,
      error: error.message
    }));
  }

  if (message.action === 'SBT_STM_GET_BOTS_LIST') {
    return handleGetStmBotsList().catch((error) => ({
      success: false,
      error: error.message
    }));
  }

  if (message.action === 'SBT_GET_GAMECARD_PRICES_CACHE') {
    return handleGetSessionPricesCache(message.keys).catch((error) => ({
      success: false,
      prices: {},
      error: error.message
    }));
  }

  if (message.action === 'SBT_SET_GAMECARD_PRICE_CACHE') {
    return handleSetSessionPriceCache(message.key, message.data, message.ttlMs).catch((error) => ({
      success: false,
      error: error.message
    }));
  }
});

// ──────────────────────────────────────────────
// .ODS Library Sync (Google Drive, Google Sheets & OneDrive)
// ──────────────────────────────────────────────

async function handleParseOdsBase64(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const parsedLib = await SBT_ODS.parseODSBuffer(bytes.buffer);
  await browser.storage.local.set({ sbt_ods_library: parsedLib });
  return { success: true, totalGames: parsedLib.uniqueGames };
}

async function handleSyncDriveUrl(rawUrl) {
  const cleanUrl = (rawUrl || '').trim();
  if (!cleanUrl) throw new Error('Empty URL');

  const buffer = await downloadCloudOdsFile(cleanUrl);
  const parsedLib = await SBT_ODS.parseODSBuffer(buffer);

  await browser.storage.local.set({
    sbt_ods_library: parsedLib,
    sbt_drive_url: cleanUrl,
    sbt_drive_last_sync: Date.now(),
    sbt_onedrive_url: cleanUrl,
    sbt_onedrive_last_sync: Date.now()
  });

  return { success: true, totalGames: parsedLib.uniqueGames };
}

function isZipBuffer(buffer) {
  if (!buffer || buffer.byteLength < 4) return false;
  const view = new DataView(buffer);
  return view.getUint32(0, true) === 0x04034b50; // PK\x03\x04
}

async function fetchZipBuffer(url) {
  const resp = await fetch(url);
  if (!resp.ok) return null;
  const buf = await resp.arrayBuffer();
  return isZipBuffer(buf) ? buf : null;
}

function extractGoogleDriveFileId(parsedUrl) {
  const pathMatch = parsedUrl.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (pathMatch && pathMatch[1]) return pathMatch[1];

  const paramId = parsedUrl.searchParams.get('id');
  if (paramId && /^[a-zA-Z0-9_-]+$/.test(paramId)) return paramId;

  return null;
}

function extractGoogleSheetId(parsedUrl) {
  const match = parsedUrl.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  return match && match[1] ? match[1] : null;
}

async function downloadCloudOdsFile(shareUrl) {
  let parsedUrl;
  try {
    parsedUrl = new URL(shareUrl.trim());
  } catch (e) {
    throw new Error('Invalid URL format.');
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('Only HTTP/HTTPS URLs are supported.');
  }

  const host = parsedUrl.hostname.toLowerCase();

  // 1. Google Sheets (export directly as .ods)
  if (host === 'docs.google.com') {
    const sheetId = extractGoogleSheetId(parsedUrl);
    if (sheetId) {
      const exportUrl = 'https://docs.google.com/spreadsheets/d/' + encodeURIComponent(sheetId) + '/export?format=ods';
      const buf = await fetchZipBuffer(exportUrl);
      if (buf) return buf;
      throw new Error("Google Sheets did not return a valid .ods file. Ensure sharing is set to 'Anyone with the link'.");
    }
  }

  // 2. Google Drive (.ods file or Sheet linked via drive.google.com)
  if (host === 'drive.google.com' || host === 'drive.usercontent.google.com') {
    const fileId = extractGoogleDriveFileId(parsedUrl);
    if (fileId) {
      const candidates = [
        'https://drive.usercontent.google.com/download?id=' + encodeURIComponent(fileId) + '&export=download&confirm=t',
        'https://drive.google.com/uc?export=download&confirm=t&id=' + encodeURIComponent(fileId),
        'https://docs.google.com/spreadsheets/d/' + encodeURIComponent(fileId) + '/export?format=ods'
      ];
      for (const candidateUrl of candidates) {
        try {
          const buf = await fetchZipBuffer(candidateUrl);
          if (buf) return buf;
        } catch (e) { /* try next candidate */ }
      }
      throw new Error("Google Drive did not return a valid .ods file. Ensure sharing is set to 'Anyone with the link'.");
    }
  }

  // 3. OneDrive / SharePoint / direct .ods URL
  let directUrl = shareUrl.trim();
  if (directUrl.includes('embed?')) {
    directUrl = directUrl.replace('embed?', 'download?');
  } else if (directUrl.includes('?')) {
    if (!directUrl.includes('download=1')) directUrl += '&download=1';
  } else {
    directUrl += '?download=1';
  }

  try {
    const b64 = btoa(shareUrl.trim()).replace(/\//g, '_').replace(/\+/g, '-').replace(/=+$/, '');
    const apiUrl = 'https://api.onedrive.com/v1.0/shares/u!' + b64 + '/root/content';
    const buf = await fetchZipBuffer(apiUrl);
    if (buf) return buf;
  } catch (e) { /* continue */ }

  const resp = await fetch(directUrl);
  if (!resp.ok) throw new Error('HTTP ' + resp.status);

  const buffer = await resp.arrayBuffer();
  if (isZipBuffer(buffer)) return buffer;

  throw new Error("Drive blocked direct download. Share the file as 'Anyone with the link' or paste the Embed src URL for OneDrive.");
}

async function handleCheckOdsGame(rawTitle) {
  const stored = await browser.storage.local.get([
    'sbt_ods_library',
    'sbt_drive_url',
    'sbt_drive_last_sync',
    'sbt_onedrive_url',
    'sbt_onedrive_last_sync'
  ]);

  let lib = stored.sbt_ods_library;
  const driveUrl = stored.sbt_drive_url || stored.sbt_onedrive_url;
  const lastSync = stored.sbt_drive_last_sync || stored.sbt_onedrive_last_sync || 0;

  if (driveUrl && (!lib || (Date.now() - lastSync > ODS_SYNC_INTERVAL_MS))) {
    try {
      if (!_activeSyncPromise) {
        _activeSyncPromise = handleSyncDriveUrl(driveUrl).finally(() => {
          _activeSyncPromise = null;
        });
      }
      const syncRes = await _activeSyncPromise;
      if (syncRes.success) {
        const refreshed = await browser.storage.local.get('sbt_ods_library');
        lib = refreshed.sbt_ods_library;
      }
    } catch (e) { /* ignore transient background sync failure */ }
  }

  if (!lib || !lib.gamesMap) {
    return { loaded: false, owned: false, platforms: [], hasUrl: Boolean(driveUrl) };
  }

  const match = SBT_ODS.findGameInLibrary(lib.gamesMap, rawTitle);
  if (match) {
    return {
      loaded: true,
      owned: true,
      platforms: match.platforms,
      matchedTitle: match.originalTitle,
      totalGames: lib.uniqueGames,
      hasUrl: Boolean(driveUrl)
    };
  }

  return {
    loaded: true,
    owned: false,
    platforms: [],
    totalGames: lib.uniqueGames,
    hasUrl: Boolean(driveUrl)
  };
}

// ──────────────────────────────────────────────
// Fanatical Deals (ITAD + CheapShark Fallback)
// ──────────────────────────────────────────────

async function getUsdToEurRate() {
  const rateKey = 'sbt_usd_eur_rate_v2';
  try {
    if (browser.storage && browser.storage.session) {
      const cached = await browser.storage.session.get(rateKey);
      const entry = cached[rateKey];
      if (entry && entry.rate && (!entry.expiresAt || Date.now() < entry.expiresAt)) {
        return entry.rate;
      }
    }
    const resp = await fetch('https://api.frankfurter.app/latest?from=USD&to=EUR');
    if (resp.ok) {
      const data = await resp.json();
      const rate = data && data.rates && data.rates.EUR;
      if (rate) {
        if (browser.storage && browser.storage.session) {
          await browser.storage.session.set({
            [rateKey]: { rate, expiresAt: Date.now() + FX_CACHE_TTL_MS }
          });
        }
        return rate;
      }
    }
  } catch (err) { /* ignore */ }
  return DEFAULT_USD_TO_EUR;
}

function buildFanaticalSearchUrl(gameName) {
  return gameName
    ? 'https://www.fanatical.com/en/search?search=' + encodeURIComponent(gameName)
    : 'https://www.fanatical.com/en/';
}

async function formatItadPrice(priceObj, targetCurrency = 3) {
  if (!priceObj || typeof priceObj.amount !== 'number' || priceObj.amount < 0) return null;
  if (priceObj.currency === 'EUR') {
    return SBT_Utils.formatPriceMinorUnits(Math.round(priceObj.amount * 100), 3);
  }
  if (priceObj.currency === 'USD') {
    if (Number(targetCurrency) === 3) {
      const rate = await getUsdToEurRate();
      return SBT_Utils.formatPriceMinorUnits(Math.round(priceObj.amount * rate * 100), 3);
    }
    return SBT_Utils.formatPriceMinorUnits(Math.round(priceObj.amount * 100), 1);
  }
  if (priceObj.currency === 'GBP') {
    return SBT_Utils.formatPriceMinorUnits(Math.round(priceObj.amount * 100), 2);
  }
  return priceObj.amount.toFixed(2).replace('.', ',') + ' ' + (priceObj.currency || '');
}

async function fetchFanaticalFromItad(appId, fallbackTitle = '', country = ITAD_DEFAULT_COUNTRY, targetCurrency = 3) {
  const numericId = parseInt(appId, 10);
  if (!numericId || Number.isNaN(numericId)) return null;

  const resp = await fetch('https://api.augmentedsteam.com/prices/v2', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      country: country || ITAD_DEFAULT_COUNTRY,
      apps: [numericId],
      shops: [ITAD_FANATICAL_SHOP_ID]
    })
  });
  if (!resp.ok) return null;

  const json = await resp.json().catch(() => null);
  const entry = json && json.prices && json.prices['app/' + numericId];
  if (!entry || !entry.current || !entry.current.price) return null;

  const current = entry.current;
  if (current.shop && current.shop.id !== ITAD_FANATICAL_SHOP_ID) return null;

  const currentPrice = await formatItadPrice(current.price, targetCurrency);
  if (!currentPrice) return null;

  const retailPrice = (await formatItadPrice(current.regular, targetCurrency)) || currentPrice;
  const discountPercent = Math.round(Number(current.cut || 0));

  let lowestPrice = null;
  if (entry.lowest && entry.lowest.price && (!entry.lowest.shop || entry.lowest.shop.id === ITAD_FANATICAL_SHOP_ID)) {
    lowestPrice = await formatItadPrice(entry.lowest.price, targetCurrency);
  }

  return {
    gameName: fallbackTitle,
    currentPrice,
    retailPrice,
    discountPercent,
    isOnSale: discountPercent > 0,
    lowestPrice,
    voucher: current.voucher || null,
    url: buildFanaticalSearchUrl(fallbackTitle)
  };
}

async function handleFanaticalPriceRequest({ appId, cleanTitle, country = ITAD_DEFAULT_COUNTRY, currency = 3 }) {
  const safeCountry = String(country || ITAD_DEFAULT_COUNTRY).toUpperCase();
  const targetCurrency = Number(currency) || SBT_Utils.inferCurrencyFromCountry(safeCountry);
  const cacheKey = 'sbt_fanatical_v4_' + safeCountry + '_' + targetCurrency + '_' + (appId || (cleanTitle || '').toLowerCase());

  try {
    if (browser.storage && browser.storage.session) {
      const cached = await browser.storage.session.get(cacheKey);
      const entry = cached[cacheKey];
      if (entry && entry.data && (!entry.expiresAt || Date.now() < entry.expiresAt)) {
        return { success: true, data: entry.data };
      }
    }
  } catch (e) { /* ignore */ }

  let result = null;
  if (appId) {
    try { result = await fetchFanaticalFromItad(appId, cleanTitle, safeCountry, targetCurrency); } catch (e) {}
  }
  if (!result && appId) {
    try { result = await fetchPriceBySteamAppId(appId, cleanTitle, targetCurrency); } catch (e) {}
  }
  if (!result && cleanTitle) {
    try { result = await fetchPriceByTitle(cleanTitle, appId, targetCurrency); } catch (e) {}
  }

  if (result !== null) {
    try {
      if (browser.storage && browser.storage.session) {
        await browser.storage.session.set({
          [cacheKey]: { data: result, expiresAt: Date.now() + FANATICAL_CACHE_TTL_MS }
        });
      }
    } catch (e) {}
  }

  return result
    ? { success: true, data: result }
    : { success: false, error: 'Not available on Fanatical' };
}

async function fetchPriceBySteamAppId(appId, fallbackTitle, targetCurrency = 3) {
  const url = 'https://www.cheapshark.com/api/1.0/games?steamAppID=' + encodeURIComponent(appId);
  const resp = await fetch(url);
  if (!resp.ok) return null;
  const games = await resp.json();
  if (!Array.isArray(games) || games.length === 0) return null;
  return await fetchDealDetails(games[0].gameID, fallbackTitle, targetCurrency);
}

async function fetchPriceByTitle(title, originalAppId, targetCurrency = 3) {
  const url = 'https://www.cheapshark.com/api/1.0/games?title=' + encodeURIComponent(title) + '&limit=5';
  const resp = await fetch(url);
  if (!resp.ok) return null;
  const games = await resp.json();
  if (!Array.isArray(games) || games.length === 0) return null;

  const normalizedTarget = SBT_ODS.normalizeTitle(title);
  const matched = games.find((g) => {
    if (originalAppId && g.steamAppID === String(originalAppId)) return true;
    return SBT_ODS.normalizeTitle(g.external) === normalizedTarget;
  });

  if (!matched) return null;
  return await fetchDealDetails(matched.gameID, title, targetCurrency);
}

async function fetchDealDetails(gameID, fallbackTitle = '', targetCurrency = 3) {
  const url = 'https://www.cheapshark.com/api/1.0/games?id=' + encodeURIComponent(gameID);
  const resp = await fetch(url);
  if (!resp.ok) return null;

  const details = await resp.json();
  const deals = details.deals || [];
  const fanaticalDeal = deals.find((d) => d.storeID === FANATICAL_STORE_ID);
  if (!fanaticalDeal) return null;

  const retailUsd = parseFloat(fanaticalDeal.retailPrice || '0');
  const priceUsd = parseFloat(fanaticalDeal.price || '0');
  const savings = Math.round(parseFloat(fanaticalDeal.savings || '0'));
  const gameName = (details.info && details.info.title) || fallbackTitle || '';

  let currentPrice;
  let retailPrice;
  if (Number(targetCurrency) === 1) {
    currentPrice = SBT_Utils.formatPriceMinorUnits(Math.round(priceUsd * 100), 1);
    retailPrice = SBT_Utils.formatPriceMinorUnits(Math.round(retailUsd * 100), 1);
  } else {
    const rate = await getUsdToEurRate();
    currentPrice = SBT_Utils.formatPriceMinorUnits(Math.round(priceUsd * rate * 100), 3);
    retailPrice = SBT_Utils.formatPriceMinorUnits(Math.round(retailUsd * rate * 100), 3);
  }

  return {
    gameName,
    currentPrice,
    retailPrice,
    discountPercent: savings,
    isOnSale: savings > 0,
    lowestPrice: null,
    voucher: null,
    url: buildFanaticalSearchUrl(gameName)
  };
}

// ──────────────────────────────────────────────
// Steam Store Cards & Booster Pack Market Info
// ──────────────────────────────────────────────

async function formatAmountForTarget(minorAmount, eCurrency, targetCurrency = 3) {
  if (typeof minorAmount !== 'number' || minorAmount <= 0) return null;
  const sourceCurrency = Number(eCurrency) || Number(targetCurrency) || 3;

  if (sourceCurrency === 1 && Number(targetCurrency) === 3) {
    const rate = await getUsdToEurRate();
    return SBT_Utils.formatPriceMinorUnits(Math.round(minorAmount * rate), 3);
  }
  return SBT_Utils.formatPriceMinorUnits(minorAmount, sourceCurrency);
}

async function handleCardsAndBoosterRequest(
  appId,
  hasTradingCardsInDom = false,
  country = ITAD_DEFAULT_COUNTRY,
  currency = 3
) {
  if (!appId) return { success: false };

  const safeCountry = String(country || ITAD_DEFAULT_COUNTRY).toUpperCase();
  const targetCurrency = Number(currency) || SBT_Utils.inferCurrencyFromCountry(safeCountry);
  const cacheKey = 'sbt_market_buyorder_v7_' + safeCountry + '_' + targetCurrency + '_' + appId;

  try {
    if (browser.storage && browser.storage.session) {
      const cached = await browser.storage.session.get(cacheKey);
      const entry = cached[cacheKey];
      if (entry && entry.data && (!entry.expiresAt || Date.now() < entry.expiresAt)) {
        return {
          success: true,
          data: {
            ...entry.data,
            hasCards: Boolean(entry.data.hasCards || hasTradingCardsInDom)
          }
        };
      }
    }
  } catch (e) { /* ignore */ }

  const strAppId = String(appId);
  const cardsParams = [{
    appid: 753,
    filters: {
      Game: ['app_' + strAppId],
      cardborder: ['cardborder_0'],
      item_class: ['item_class_2']
    },
    start: 0,
    count: 1
  }];
  const boosterParams = [{
    appid: 753,
    filters: {
      Game: ['app_' + strAppId],
      item_class: ['item_class_5']
    },
    start: 0,
    count: 1
  }];

  let cardsRes;
  let boosterRes = null;

  if (hasTradingCardsInDom) {
    [cardsRes, boosterRes] = await Promise.all([
      SBT_Utils.fetchMarketAction('/market/actions', 'Search', cardsParams),
      SBT_Utils.fetchMarketAction('/market/actions', 'Search', boosterParams)
    ]);
  } else {
    cardsRes = await SBT_Utils.fetchMarketAction('/market/actions', 'Search', cardsParams);
    const foundCards = (cardsRes.ok && cardsRes.data && cardsRes.data.total_count) || 0;
    if (foundCards > 0) {
      boosterRes = await SBT_Utils.fetchMarketAction('/market/actions', 'Search', boosterParams);
    }
  }

  const totalCards = (cardsRes && cardsRes.ok && cardsRes.data && cardsRes.data.total_count) || 0;
  let boosterPrice = null;
  let boosterMarketUrl = null;
  const boosterResults = boosterRes && boosterRes.ok && boosterRes.data && boosterRes.data.results;

  if (Array.isArray(boosterResults) && boosterResults.length > 0) {
    const item = boosterResults[0];
    const assetDesc = item.asset_description;
    const marketHashName = item.strHash || (assetDesc && assetDesc.market_hash_name) || item.hash_name || item.name;

    if (marketHashName) {
      boosterMarketUrl = SBT_Utils.buildMarketListingUrl(753, marketHashName);
      boosterPrice = await fetchBoosterMarketPrice(marketHashName, safeCountry, targetCurrency);

      if (!boosterPrice && item.strMinSellSubtotal) {
        const subtotalCents = SBT_Utils.parseSteamPriceToCents(item.strMinSellSubtotal);
        if (subtotalCents > 0) {
          const srcCur = item.eCurrency || (item.strMinSellSubtotal.includes('$') ? 1 : (item.strMinSellSubtotal.includes('\u20AC') ? 3 : targetCurrency));
          const formatted = await formatAmountForTarget(subtotalCents, srcCur, targetCurrency);
          if (formatted) boosterPrice = formatted + ' (est. sell)';
        }
      }
      if (!boosterPrice && typeof item.sell_price === 'number' && item.sell_price > 0) {
        const formatted = await formatAmountForTarget(item.sell_price, item.eCurrency || 1, targetCurrency);
        if (formatted) boosterPrice = formatted + ' (sell)';
      }
    }
  }

  const data = {
    hasCards: totalCards > 0 || Boolean(boosterPrice) || hasTradingCardsInDom,
    totalCards,
    boosterPrice,
    boosterMarketUrl
  };

  const searchSucceeded = cardsRes && cardsRes.ok && (!boosterRes || boosterRes.ok);
  if (searchSucceeded && browser.storage && browser.storage.session) {
    let ttlMs = 0;
    if (boosterPrice && !boosterPrice.includes('(sell)') && !boosterPrice.includes('(est. sell)') && data.totalCards > 0) {
      ttlMs = 6 * 60 * 60 * 1000;
    } else if (!hasTradingCardsInDom && !data.hasCards) {
      ttlMs = 30 * 60 * 1000;
    } else if (data.hasCards && data.totalCards === 0) {
      ttlMs = 5 * 60 * 1000;
    }

    if (ttlMs > 0) {
      try {
        await browser.storage.session.set({
          [cacheKey]: { data, expiresAt: Date.now() + ttlMs }
        });
      } catch (e) { /* ignore */ }
    }
  }

  return { success: true, data };
}

async function fetchBoosterMarketPrice(marketHashName, country, targetCurrency) {
  try {
    let obRes = await SBT_Utils.fetchMarketAction('/market/orderbook', 'Load', [753, marketHashName], 'include');
    if (!obRes.ok && obRes.status !== 429) {
      obRes = await SBT_Utils.fetchMarketAction('/market/orderbook', 'Load', [753, marketHashName], 'omit');
    }

    const book = obRes.ok && obRes.data && obRes.data.success ? obRes.data.data : null;
    if (book) {
      const buyOrderPrice = await formatAmountForTarget(book.amtMaxBuyOrder, book.eCurrency, targetCurrency);
      if (buyOrderPrice) return buyOrderPrice;

      const sellOrderPrice = await formatAmountForTarget(book.amtMinSellOrder, book.eCurrency, targetCurrency);
      if (sellOrderPrice) return sellOrderPrice + ' (sell)';
    }

    const po = await SBT_Utils.fetchPriceOverview(753, marketHashName, country, targetCurrency, 'omit');
    if (po.result && po.result.status === 'ok' && po.result.lowestSellCents > 0) {
      return SBT_Utils.formatPriceMinorUnits(po.result.lowestSellCents, targetCurrency) + ' (sell)';
    }
  } catch (err) {
    console.warn('[SBT] Error fetching booster price:', err);
  }
  return null;
}

// ──────────────────────────────────────────────
// ArchiSteamFarm (Local IPC) & STM Bot Directory
// ──────────────────────────────────────────────

async function getAsfConfig() {
  const stored = await browser.storage.local.get('sbt_asf_config');
  return stored.sbt_asf_config || {
    ipcUrl: '',
    ipcPassword: '',
    botName: 'ASF'
  };
}

async function handleAsfTestAndStatus() {
  const cfg = await getAsfConfig();
  if (!cfg.ipcUrl) {
    return { success: false, error: 'ASF IPC URL is not configured' };
  }

  const botName = cfg.botName || 'ASF';
  const baseUrl = cfg.ipcUrl.replace(/\/+$/, '');
  const headers = { 'Accept': 'application/json', 'Content-Type': 'application/json' };
  if (cfg.ipcPassword) {
    headers['Authentication'] = cfg.ipcPassword;
  }

  let resp;
  try {
    resp = await fetch(baseUrl + '/Api/Bot/' + encodeURIComponent(botName), { method: 'GET', headers });
  } catch (err) {
    throw new Error('Cannot reach ASF at ' + baseUrl + ' (' + err.message + ')');
  }

  if (!resp.ok) {
    const hint = resp.status === 401 || resp.status === 403 ? ' (check IPC Password)' : '';
    throw new Error('HTTP ' + resp.status + hint);
  }

  const json = await resp.json();
  return { success: json.Success !== false, data: json.Result, message: json.Message };
}

async function handleGetStmBotsList() {
  let botsList = [];
  const cachedBots = await browser.storage.session.get('sbt_asf_stm_bots');
  if (cachedBots.sbt_asf_stm_bots) {
    botsList = cachedBots.sbt_asf_stm_bots;
  } else {
    const resp = await fetch('https://asf.justarchi.net/Api/Listing/Bots');
    if (!resp.ok) throw new Error('Could not retrieve ASF STM bot list (HTTP ' + resp.status + ')');
    const rawText = await resp.text();
    const safeText = rawText.replace(/"SteamID"\s*:\s*(\d+)/g, '"SteamID":"$1"');
    const json = JSON.parse(safeText);
    botsList = (json.Result || []).filter((b) => b.MatchableTypes && b.MatchableTypes.includes(2));
    await browser.storage.session.set({ sbt_asf_stm_bots: botsList });
  }
  return { success: true, bots: botsList };
}

// ──────────────────────────────────────────────
// Shared Market Price Session Cache
// ──────────────────────────────────────────────

const SESSION_CACHE_STORAGE_KEY = 'sbt_gamecard_prices_v1';
const SESSION_CACHE_MAX_ENTRIES = 500;
let _memorySessionCache = {};
let _sessionCacheQueue = Promise.resolve();

async function readSessionCacheMap() {
  if (browser.storage && browser.storage.session) {
    try {
      const stored = await browser.storage.session.get(SESSION_CACHE_STORAGE_KEY);
      const map = stored && stored[SESSION_CACHE_STORAGE_KEY];
      if (map && typeof map === 'object') {
        _memorySessionCache = map;
        return map;
      }
    } catch (e) { /* fall back to memory */ }
  }
  return _memorySessionCache;
}

async function writeSessionCacheMap(map) {
  _memorySessionCache = map;
  if (browser.storage && browser.storage.session) {
    try {
      await browser.storage.session.set({ [SESSION_CACHE_STORAGE_KEY]: map });
    } catch (e) { /* ignore quota errors */ }
  }
}

async function handleGetSessionPricesCache(keys) {
  if (!Array.isArray(keys) || keys.length === 0) {
    return { success: true, prices: {} };
  }

  const map = await readSessionCacheMap();
  const now = Date.now();
  const prices = {};

  for (const key of keys) {
    if (typeof key !== 'string' || !key) continue;
    const entry = map[key];
    if (entry && entry.data && (!entry.expiresAt || now < entry.expiresAt)) {
      prices[key] = entry.data;
    }
  }

  return { success: true, prices };
}

function handleSetSessionPriceCache(key, data, ttlMs) {
  if (typeof key !== 'string' || !key || !data || typeof ttlMs !== 'number' || ttlMs <= 0) {
    return Promise.resolve({ success: false });
  }

  const task = _sessionCacheQueue.then(async () => {
    const existing = await readSessionCacheMap();
    const now = Date.now();
    const pruned = {};

    for (const [k, entry] of Object.entries(existing)) {
      if (entry && entry.data && (!entry.expiresAt || now < entry.expiresAt)) {
        pruned[k] = entry;
      }
    }

    pruned[key] = {
      data,
      expiresAt: now + ttlMs
    };

    const entries = Object.entries(pruned);
    if (entries.length > SESSION_CACHE_MAX_ENTRIES) {
      entries.sort((a, b) => (a[1].expiresAt || 0) - (b[1].expiresAt || 0));
      const trimmed = {};
      for (const [k, v] of entries.slice(entries.length - SESSION_CACHE_MAX_ENTRIES)) {
        trimmed[k] = v;
      }
      await writeSessionCacheMap(trimmed);
    } else {
      await writeSessionCacheMap(pruned);
    }

    return { success: true };
  });

  _sessionCacheQueue = task.catch(() => {});
  return task;
}
