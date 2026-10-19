/**
 * Steam Badge Tools — Background Service (Fanatical EUR + OneDrive ODS Sync)
 */

const FANATICAL_STORE_ID = "15";
const DEFAULT_USD_TO_EUR = 0.92;
const ODS_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000; // Auto-sincronizar OneDrive cada 6 horas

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
  if (!cleanUrl) throw new Error("URL vacía");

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
    const apiUrl = `https://api.onedrive.com/v1.0/shares/u!${b64}/root/content`;
    const apiResp = await fetch(apiUrl);
    if (apiResp.ok) {
      const buf = await apiResp.arrayBuffer();
      if (isZipBuffer(buf)) return buf;
    }
  } catch (e) { /* continuar */ }

  // Método 3: Fetch directo siguiendo redirecciones
  const resp = await fetch(directUrl);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

  const buffer = await resp.arrayBuffer();
  if (isZipBuffer(buffer)) return buffer;

  throw new Error("OneDrive bloqueó la descarga directa. En OneDrive web, haz clic derecho en el archivo -> 'Insertar' (Embed) y pega la URL que sale dentro de src=\"...\"");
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
      const syncRes = await handleSyncOneDriveUrl(oneDriveUrl);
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
      platforms: match.platforms, // Ahora devuelve todas las plataformas unificadas (ej: ['Epic Games', 'GOG'])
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
      const rate = data?.rates?.EUR;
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
  const cacheKey = `sbt_fanatical_eur_${appId || cleanTitle.toLowerCase()}`;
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

  try {
    if (browser.storage && browser.storage.session) {
      await browser.storage.session.set({ [cacheKey]: result });
    }
  } catch (e) {}

  return result
    ? { success: true, data: result }
    : { success: false, error: "Not available on Fanatical" };
}

async function fetchPriceBySteamAppId(appId) {
  const url = `https://www.cheapshark.com/api/1.0/games?steamAppID=${encodeURIComponent(appId)}`;
  const resp = await fetch(url);
  if (!resp.ok) return null;
  const games = await resp.json();
  if (!Array.isArray(games) || games.length === 0) return null;
  return await fetchDealDetails(games[0].gameID);
}

async function fetchPriceByTitle(title, originalAppId) {
  const url = `https://www.cheapshark.com/api/1.0/games?title=${encodeURIComponent(title)}&limit=5`;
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
  const url = `https://www.cheapshark.com/api/1.0/games?id=${encodeURIComponent(gameID)}`;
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
    gameName: details.info?.title || "",
    currentPrice: `${currentEur}€`,
    retailPrice: `${retailEur}€`,
    discountPercent: savings,
    isOnSale: savings > 0,
    url: `https://www.cheapshark.com/redirect?dealID=${encodeURIComponent(fanaticalDeal.dealID)}`
  };
}