/**
 * Steam Badge Tools — Background Service (Fanatical EUR + OneDrive ODS Sync)
 */

const FANATICAL_STORE_ID = "15";
const DEFAULT_USD_TO_EUR = 0.92;
const ODS_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000; // Auto-sincronizar OneDrive cada 6 horas

// Shared promise to deduplicate simultaneous OneDrive syncs
let _activeSyncPromise = null;

browser.runtime.onMessage.addListener((message) => {
  if (!message || !message.action) return;

  if (message.action === "SBT_GET_FANATICAL_PRICE") {
    return handleFanaticalPriceRequest(message.payload).catch((error) => ({
      success: false,
      error: error.message
    }));
  }

  if (message.action === "SBT_PARSE_ODS_BASE64") {
    return handleParseOdsBase64(message.base64).catch((error) => ({
      success: false,
      error: error.message
    }));
  }

  if (message.action === "SBT_SYNC_ONEDRIVE_URL") {
    return handleSyncOneDriveUrl(message.url).catch((error) => ({
      success: false,
      error: error.message
    }));
  }

  if (message.action === "SBT_CHECK_ODS_GAME") {
    return handleCheckOdsGame(message.rawTitle).catch((error) => ({
      loaded: false,
      owned: false,
      error: error.message
    }));
  }

  if (message.action === "SBT_GET_CARDS_AND_BOOSTER") {
    return handleCardsAndBoosterRequest(message.appId).catch((error) => ({
      success: false,
      error: error.message
    }));
  }

  if (message.action === "SBT_ASF_TEST_AND_STATUS") {
    return handleAsfTestAndStatus().catch((error) => ({
      success: false,
      error: error.message
    }));
  }

  // Reserved for future use
  if (message.action === "SBT_ASF_COMMAND") {
    return handleAsfCommand(message.command).catch((error) => ({
      success: false,
      error: error.message
    }));
  }

  if (message.action === "SBT_STM_SCAN_BOTS_FOR_APP") {
    return handleScanStmBotsForApp(message.appId, message.maxBots).catch((error) => ({
      success: false,
      error: error.message
    }));
  }

  if (message.action === "SBT_STM_GET_BOTS_LIST") {
    return handleGetStmBotsList().catch((error) => ({
      success: false,
      error: error.message
    }));
  }
});

// ──────────────────────────────────────────────
// Lógica de Biblioteca .ODS (OneDrive URL y Archivo)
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

/**
 * Convierte un enlace compartido de OneDrive en descarga directa y parsea el .ods
 */
async function handleSyncOneDriveUrl(rawUrl) {
  const cleanUrl = (rawUrl || '').trim();
  if (!cleanUrl) throw new Error("Empty URL");

  const buffer = await downloadOneDriveFile(cleanUrl);
  const parsedLib = await SBT_ODS.parseODSBuffer(buffer);

  await browser.storage.local.set({
    sbt_ods_library: parsedLib,
    sbt_onedrive_url: cleanUrl,
    sbt_onedrive_last_sync: Date.now()
  });

  return { success: true, totalGames: parsedLib.uniqueGames };
}

async function downloadOneDriveFile(shareUrl) {
  // Método 1: Si el usuario pega un enlace de tipo "Insertar / Embed" o "resid=", cambiar a download
  let directUrl = shareUrl.trim();
  if (directUrl.includes('embed?')) {
    directUrl = directUrl.replace('embed?', 'download?');
  } else if (directUrl.includes('?')) {
    if (!directUrl.includes('download=1')) directUrl += '&download=1';
  } else {
    directUrl += '?download=1';
  }

  // Método 2: Intentar API de OneDrive Shares (u!base64)
  try {
    const b64 = btoa(shareUrl.trim()).replace(/\//g, '_').replace(/\+/g, '-').replace(/=+$/, '');
    const apiUrl = 'https://api.onedrive.com/v1.0/shares/u!' + b64 + '/root/content';
    const apiResp = await fetch(apiUrl);
    if (apiResp.ok) {
      const buf = await apiResp.arrayBuffer();
      if (isZipBuffer(buf)) return buf;
    }
  } catch (e) { /* continuar */ }

  // Método 3: Fetch directo siguiendo redirecciones
  const resp = await fetch(directUrl);
  if (!resp.ok) throw new Error('HTTP ' + resp.status);

  const buffer = await resp.arrayBuffer();
  if (isZipBuffer(buffer)) return buffer;

  throw new Error("OneDrive blocked direct download. On OneDrive web, right-click the file -> 'Embed' and paste the URL found inside src=\"...\"");
}

function isZipBuffer(buffer) {
  if (!buffer || buffer.byteLength < 4) return false;
  const view = new DataView(buffer);
  return view.getUint32(0, true) === 0x04034b50; // Firma PK\x03\x04
}

async function handleCheckOdsGame(rawTitle) {
  const stored = await browser.storage.local.get([
    'sbt_ods_library',
    'sbt_onedrive_url',
    'sbt_onedrive_last_sync'
  ]);

  let lib = stored.sbt_ods_library;
  const oneDriveUrl = stored.sbt_onedrive_url;
  const lastSync = stored.sbt_onedrive_last_sync || 0;

  if (oneDriveUrl && (!lib || (Date.now() - lastSync > ODS_SYNC_INTERVAL_MS))) {
    try {
      // Deduplicate simultaneous sync requests by sharing the promise
      if (!_activeSyncPromise) {
        _activeSyncPromise = handleSyncOneDriveUrl(oneDriveUrl).finally(() => {
          _activeSyncPromise = null;
        });
      }
      const syncRes = await _activeSyncPromise;
      if (syncRes.success) {
        const refreshed = await browser.storage.local.get('sbt_ods_library');
        lib = refreshed.sbt_ods_library;
      }
    } catch (e) { /* ignore */ }
  }

  if (!lib || !lib.gamesMap) {
    return { loaded: false, owned: false, platforms: [], hasUrl: !!oneDriveUrl };
  }

  // Usar la búsqueda inteligente con sinónimos
  const match = SBT_ODS.findGameInLibrary(lib.gamesMap, rawTitle);

  if (match) {
    return {
      loaded: true,
      owned: true,
      platforms: match.platforms,
      matchedTitle: match.originalTitle,
      totalGames: lib.uniqueGames,
      hasUrl: !!oneDriveUrl
    };
  }

  return {
    loaded: true,
    owned: false,
    platforms: [],
    totalGames: lib.uniqueGames,
    hasUrl: !!oneDriveUrl
  };
}

// ──────────────────────────────────────────────
// Lógica de Fanatical (CheapShark + EUR)
// ──────────────────────────────────────────────

async function getUsdToEurRate() {
  const rateKey = "sbt_usd_eur_rate";
  try {
    if (browser.storage && browser.storage.session) {
      const cached = await browser.storage.session.get(rateKey);
      if (cached[rateKey]) return cached[rateKey];
    }
    const resp = await fetch("https://api.frankfurter.app/latest?from=USD&to=EUR");
    if (resp.ok) {
      const data = await resp.json();
      const rate = data && data.rates && data.rates.EUR;
      if (rate) {
        if (browser.storage && browser.storage.session) {
          await browser.storage.session.set({ [rateKey]: rate });
        }
        return rate;
      }
    }
  } catch (err) { /* ignore */ }
  return DEFAULT_USD_TO_EUR;
}

async function handleFanaticalPriceRequest({ appId, cleanTitle }) {
  const cacheKey = 'sbt_fanatical_eur_' + (appId || cleanTitle.toLowerCase());
  try {
    if (browser.storage && browser.storage.session) {
      const cached = await browser.storage.session.get(cacheKey);
      if (cached[cacheKey] !== undefined) {
        return { success: true, data: cached[cacheKey] };
      }
    }
  } catch (e) { /* ignore */ }

  let result = null;
  if (appId) {
    try { result = await fetchPriceBySteamAppId(appId); } catch (e) {}
  }
  if (!result && cleanTitle) {
    try { result = await fetchPriceByTitle(cleanTitle, appId); } catch (e) {}
  }

  // Only cache non-null results to avoid persisting transient failures
  if (result !== null) {
    try {
      if (browser.storage && browser.storage.session) {
        await browser.storage.session.set({ [cacheKey]: result });
      }
    } catch (e) {}
  }

  return result
    ? { success: true, data: result }
    : { success: false, error: "Not available on Fanatical" };
}

async function fetchPriceBySteamAppId(appId) {
  const url = 'https://www.cheapshark.com/api/1.0/games?steamAppID=' + encodeURIComponent(appId);
  const resp = await fetch(url);
  if (!resp.ok) return null;
  const games = await resp.json();
  if (!Array.isArray(games) || games.length === 0) return null;
  return await fetchDealDetails(games[0].gameID);
}

async function fetchPriceByTitle(title, originalAppId) {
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
  return await fetchDealDetails(matched.gameID);
}

async function fetchDealDetails(gameID) {
  const url = 'https://www.cheapshark.com/api/1.0/games?id=' + encodeURIComponent(gameID);
  const resp = await fetch(url);
  if (!resp.ok) return null;

  const details = await resp.json();
  const deals = details.deals || [];
  const fanaticalDeal = deals.find((d) => d.storeID === FANATICAL_STORE_ID);
  if (!fanaticalDeal) return null;

  const rate = await getUsdToEurRate();
  const retailUsd = parseFloat(fanaticalDeal.retailPrice || "0");
  const priceUsd = parseFloat(fanaticalDeal.price || "0");
  const savings = Math.round(parseFloat(fanaticalDeal.savings || "0"));

  const retailEur = (retailUsd * rate).toFixed(2).replace('.', ',');
  const currentEur = (priceUsd * rate).toFixed(2).replace('.', ',');

  return {
    gameName: (details.info && details.info.title) || "",
    currentPrice: currentEur + '\u20AC',
    retailPrice: retailEur + '\u20AC',
    discountPercent: savings,
    isOnSale: savings > 0,
    url: 'https://www.cheapshark.com/redirect?dealID=' + encodeURIComponent(fanaticalDeal.dealID)
  };
}

// ──────────────────────────────────────────────
// Lógica de Cromos y Booster Pack (Highest Buy Order en EUR - Definitivo)
// ──────────────────────────────────────────────

async function handleCardsAndBoosterRequest(appId) {
  if (!appId) return { success: false };

  const cacheKey = 'sbt_market_buyorder_v5_' + appId;
  try {
    if (browser.storage && browser.storage.session) {
      const cached = await browser.storage.session.get(cacheKey);
      if (cached[cacheKey] !== undefined) {
        return { success: true, data: cached[cacheKey] };
      }
    }
  } catch (e) { /* ignore */ }

  const cardsUrl = 'https://steamcommunity.com/market/search/render/?query=&start=0&count=1&search_descriptions=0&norender=1&appid=753&category_753_Game%5B%5D=tag_app_' + encodeURIComponent(appId) + '&category_753_cardborder%5B%5D=tag_cardborder_0&category_753_item_class%5B%5D=tag_item_class_2';
  const boosterUrl = 'https://steamcommunity.com/market/search/render/?query=&start=0&count=1&search_descriptions=0&norender=1&appid=753&category_753_Game%5B%5D=tag_app_' + encodeURIComponent(appId) + '&category_753_item_class%5B%5D=tag_item_class_5';

  const [cardsResp, boosterResp] = await Promise.all([
    fetch(cardsUrl, { credentials: 'include' }).catch(() => null),
    fetch(boosterUrl, { credentials: 'include' }).catch(() => null)
  ]);

  let totalCards = 0;
  if (cardsResp && cardsResp.ok) {
    const cardsJson = await cardsResp.json();
    totalCards = cardsJson.total_count || 0;
  }

  let boosterPrice = null;
  let boosterMarketUrl = null;

  if (boosterResp && boosterResp.ok) {
    const boosterJson = await boosterResp.json();
    if (boosterJson.results && boosterJson.results.length > 0) {
      const item = boosterJson.results[0];
      const assetDesc = item.asset_description;
      const marketHashName = (assetDesc && assetDesc.market_hash_name) || item.hash_name || item.name;

      if (marketHashName) {
        // Codificación estricta compatible con las URLs del Mercado de Steam
        const encodedHash = encodeURIComponent(marketHashName)
          .replace(/!/g, '%21')
          .replace(/'/g, '%27')
          .replace(/\(/g, '%28')
          .replace(/\)/g, '%29')
          .replace(/\*/g, '%2A');

        boosterMarketUrl = 'https://steamcommunity.com/market/listings/753/' + encodedHash;

        // 1. Obtener el pedido de compra más alto (highest_buy_order) en Euros
        const buyOrderPrice = await fetchHighestBuyOrder(boosterMarketUrl);

        if (buyOrderPrice) {
          boosterPrice = buyOrderPrice;
        } else if (typeof item.sell_price === 'number' && item.sell_price > 0) {
          // Fallback: if no buy orders, convert sell_price (USD cents) to EUR
          const rate = await getUsdToEurRate();
          const sellEur = ((item.sell_price / 100) * rate).toFixed(2).replace('.', ',');
          boosterPrice = sellEur + '\u20AC (sell)';
        }
      }
    }
  }

  const data = {
    hasCards: totalCards > 0 || !!boosterPrice,
    totalCards,
    boosterPrice,
    boosterMarketUrl
  };

  // Only cache when we have a reliable buy order price AND card count
  if (boosterPrice && !boosterPrice.includes('(sell)') && data.totalCards > 0) {
    try {
      if (browser.storage && browser.storage.session) {
        await browser.storage.session.set({ [cacheKey]: data });
      }
    } catch (e) { /* ignore */ }
  }

  return { success: true, data };
}

/**
 * Descarga el listado del Booster Pack, extrae item_nameid con múltiples regex
 * y consulta itemordershistogram con currency=3 (Euros).
 */
async function fetchHighestBuyOrder(listingUrl) {
  try {
    // Primer intento con sesión, segundo sin sesión por si acaso
    let pageResp = await fetch(listingUrl, { credentials: 'include' }).catch(() => null);
    if (!pageResp || !pageResp.ok) {
      pageResp = await fetch(listingUrl, { credentials: 'omit' }).catch(() => null);
    }
    if (!pageResp || !pageResp.ok) return null;

    const html = await pageResp.text();

    // 3 formas distintas en las que Steam incrusta el item_nameid en el HTML del listado
    const match =
      html.match(/Market_LoadOrderSpread\(\s*(\d+)\s*\)/) ||
      html.match(/ItemActivityTicker\.Start\(\s*(\d+)\s*\)/) ||
      html.match(/item_nameid["']?\s*:\s*["']?(\d+)/i);

    if (!match || !match[1]) {
      console.warn('[SBT] item_nameid not found in:', listingUrl);
      return null;
    }

    const itemNameId = match[1];
    // currency=3 forces Steam to reply in Euros (cents)
    const histogramUrl = 'https://steamcommunity.com/market/itemordershistogram?country=ES&language=spanish&currency=3&item_nameid=' + itemNameId + '&two_factor=0';

    const histResp = await fetch(histogramUrl, { credentials: 'omit' });
    if (!histResp.ok) return null;

    const histJson = await histResp.json();

    // Priority 1: Direct numeric highest_buy_order (in Euro cents)
    if (histJson && histJson.highest_buy_order) {
      const cents = parseInt(histJson.highest_buy_order, 10);
      if (!isNaN(cents) && cents > 0) {
        return (cents / 100).toFixed(2).replace('.', ',') + '\u20AC';
      }
    }

    // Priority 2: Extract from buy_order_summary text if present
    if (histJson && histJson.buy_order_summary) {
      const priceMatch = histJson.buy_order_summary.match(/(\d+[.,]\d+)\s*\u20AC/);
      if (priceMatch) return priceMatch[1].replace('.', ',') + '\u20AC';
    }
  } catch (err) {
    console.warn('[SBT] Error fetching highest_buy_order:', err);
  }
  return null;
}

// ──────────────────────────────────────────────
// ArchiSteamFarm (Local IPC) & STM Finder Logic
// ──────────────────────────────────────────────

async function getAsfConfig() {
  const stored = await browser.storage.local.get("sbt_asf_config");
  return stored.sbt_asf_config || {
    ipcUrl: "",      // e.g. http://127.0.0.1:1242
    ipcPassword: "", // Optional
    botName: "ASF"
  };
}

/**
 * Tests ASF connection using the configured botName
 */
async function handleAsfTestAndStatus() {
  const cfg = await getAsfConfig();
  const botName = cfg.botName || 'ASF';
  return await handleAsfRequest('/Api/Bot/' + encodeURIComponent(botName), 'GET');
}

async function handleAsfRequest(endpoint, method = "GET", bodyObj = null) {
  const cfg = await getAsfConfig();
  if (!cfg.ipcUrl) {
    throw new Error("ASF is not configured. Click ⚙️ ASF to connect.");
  }

  const baseUrl = cfg.ipcUrl.replace(/\/+$/, "");
  const headers = { "Accept": "application/json", "Content-Type": "application/json" };
  if (cfg.ipcPassword) {
    headers["Authentication"] = cfg.ipcPassword;
  }

  const options = { method, headers };
  if (bodyObj) options.body = JSON.stringify(bodyObj);

  const resp = await fetch(baseUrl + endpoint, options);
  if (!resp.ok) {
    throw new Error('HTTP ' + resp.status + ' connecting to ASF IPC');
  }

  const json = await resp.json();
  return { success: json.Success !== false, data: json.Result, message: json.Message };
}

async function handleAsfCommand(commandText) {
  return await handleAsfRequest("/Api/Command", "POST", { Command: commandText });
}

/**
 * Gets official ASF STM bot list and scans which have cards for the target AppID.
 */
async function handleScanStmBotsForApp(targetAppId, maxBotsToScan = 10) {
  if (!targetAppId) throw new Error("Select a game (AppID)");

  // 1. Get official ASF STM bot list (cached in session)
  let botsList = [];
  const cachedBots = await browser.storage.session.get("sbt_asf_stm_bots");
  if (cachedBots.sbt_asf_stm_bots) {
    botsList = cachedBots.sbt_asf_stm_bots;
  } else {
    const resp = await fetch("https://asf.justarchi.net/Api/Listing/Bots");
    if (!resp.ok) throw new Error("Could not retrieve ASF STM bot list");
    // Preserve SteamID as string to avoid 64-bit integer precision loss
    const rawText = await resp.text();
    const safeText = rawText.replace(/"SteamID"\s*:\s*(\d+)/g, '"SteamID":"$1"');
    const json = JSON.parse(safeText);
    // Filtrar bots activos que aceptan intercambios de cromos normales (1:1)
    botsList = (json.Result || []).filter(b => b.MatchableTypes && b.MatchableTypes.includes(2));
    await browser.storage.session.set({ sbt_asf_stm_bots: botsList });
  }

  // 2. Leer índice local de inventarios de bots ya escaneados
  const storedIndex = await browser.storage.local.get("sbt_bot_cards_index");
  const botIndex = storedIndex.sbt_bot_cards_index || { scannedBots: {}, byAppId: {} };

  const matches = [...(botIndex.byAppId[targetAppId] || [])];
  let newlyScanned = 0;
  let rateLimited = false;

  for (const bot of botsList) {
    const steamId = String(bot.SteamID);
    if (!steamId || botIndex.scannedBots[steamId]) continue;
    if (newlyScanned >= maxBotsToScan) break;

    newlyScanned++;
    try {
      const invUrl = 'https://steamcommunity.com/inventory/' + steamId + '/753/6?l=spanish&count=500';
      const invResp = await fetch(invUrl, { credentials: "include" });

      if (invResp.status === 429) {
        // Límite de peticiones de Steam alcanzado temporalmente: paramos y devolvemos lo encontrado
        rateLimited = true;
        break;
      }

      if (invResp.status === 403) {
        // Bot con inventario privado: marcar como escaneado para no reintentar
        botIndex.scannedBots[steamId] = Date.now();
        continue;
      }

      if (invResp.ok) {
        const invData = await invResp.json();
        const descriptions = invData.descriptions || [];

        // Agrupar cromos de este bot por AppID (market_fee_app con fallback a tags)
        const cardsByApp = {};
        for (const desc of descriptions) {
          // Require tradable items only
          if (desc.tradable === 0) continue;

          // Extract AppID from market_fee_app or tags fallback
          const appTag = (desc.tags || []).find(t => /^app_\d+$/.test(t.internal_name));
          const descAppId = desc.market_fee_app || (appTag ? appTag.internal_name.replace('app_', '') : null);
          if (!descAppId) continue;

          const isNormalCard = (desc.tags || []).some(t => t.internal_name === "item_class_2") &&
                               (desc.tags || []).some(t => t.internal_name === "cardborder_0");
          if (!isNormalCard) continue;

          if (!cardsByApp[descAppId]) cardsByApp[descAppId] = [];
          if (!cardsByApp[descAppId].includes(desc.name)) {
            cardsByApp[descAppId].push(desc.name);
          }
        }

        // Guardar todos los juegos encontrados de este bot en el índice local
        const partnerId = (BigInt(steamId) - BigInt("76561197960265728")).toString();
        const tradeUrl = 'https://steamcommunity.com/tradeoffer/new/?partner=' + partnerId + '&token=' + encodeURIComponent(bot.TradeOfferToken || "");

        for (const [app, cardNames] of Object.entries(cardsByApp)) {
          if (!botIndex.byAppId[app]) botIndex.byAppId[app] = [];
          const entry = {
            botName: bot.Nickname || steamId,
            steamId,
            tradeUrl,
            cards: cardNames
          };
          botIndex.byAppId[app].push(entry);
          if (String(app) === String(targetAppId)) {
            matches.push(entry);
          }
        }

        botIndex.scannedBots[steamId] = Date.now();
      }
    } catch (e) { /* continuar con el siguiente bot */ }

    // Pequeña pausa de 2.5s entre bots para respetar el rate limit de Steam
    await new Promise(r => setTimeout(r, 2500));
  }

  await browser.storage.local.set({ sbt_bot_cards_index: botIndex });

  return {
    success: true,
    matches,
    totalScannedBots: Object.keys(botIndex.scannedBots).length,
    totalAvailableBots: botsList.length,
    rateLimited
  };
}

/**
 * Returns the official ASF STM bot list (cached in session).
 * Used by the content script (asf_stm.js) which handles inventory scanning
 * in page context to benefit from first-party cookies.
 */
async function handleGetStmBotsList() {
  let botsList = [];
  const cachedBots = await browser.storage.session.get("sbt_asf_stm_bots");
  if (cachedBots.sbt_asf_stm_bots) {
    botsList = cachedBots.sbt_asf_stm_bots;
  } else {
    const resp = await fetch("https://asf.justarchi.net/Api/Listing/Bots");
    if (!resp.ok) throw new Error("Could not retrieve ASF STM bot list");
    // Preserve SteamID as string to avoid 64-bit integer precision loss
    const rawText = await resp.text();
    const safeText = rawText.replace(/"SteamID"\s*:\s*(\d+)/g, '"SteamID":"$1"');
    const json = JSON.parse(safeText);
    // Filter active bots that accept normal card trades (1:1)
    botsList = (json.Result || []).filter(b => b.MatchableTypes && b.MatchableTypes.includes(2));
    await browser.storage.session.set({ sbt_asf_stm_bots: botsList });
  }
  return { success: true, bots: botsList };
}
