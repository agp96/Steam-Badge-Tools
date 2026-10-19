/**
 * Steam Badge Tools — Background Service (Fanatical Price Checker)
 * 
 * Fetches game deals from CheapShark API (Store ID 15 = Fanatical)
 * avoiding CORS restrictions on the Steam Store content script.
 */

const FANATICAL_STORE_ID = "15";

browser.runtime.onMessage.addListener((message) => {
  if (message && message.action === "SBT_GET_FANATICAL_PRICE") {
    return handleFanaticalPriceRequest(message.payload).catch((error) => {
      console.error("[SBT] Error fetching Fanatical price:", error);
      return { success: false, error: error.message };
    });
  }
});

async function handleFanaticalPriceRequest({ appId, cleanTitle }) {
  const cacheKey = `sbt_fanatical_${appId || cleanTitle.toLowerCase()}`;

  // 1. Check session cache
  try {
    if (browser.storage && browser.storage.session) {
      const cached = await browser.storage.session.get(cacheKey);
      if (cached[cacheKey] !== undefined) {
        return { success: true, data: cached[cacheKey] };
      }
    }
  } catch (e) {
    console.warn("[SBT] Session storage read failed:", e);
  }

  let result = null;

  // 2. Primary strategy: Exact lookup by Steam AppID
  if (appId) {
    try {
      result = await fetchPriceBySteamAppId(appId);
    } catch (err) {
      console.warn("[SBT] Lookup by AppID failed, trying title fallback:", err);
    }
  }

  // 3. Secondary strategy: Fallback lookup by normalized title
  if (!result && cleanTitle) {
    try {
      result = await fetchPriceByTitle(cleanTitle, appId);
    } catch (err) {
      console.warn("[SBT] Lookup by title failed:", err);
    }
  }

  // Cache result (even if null, to avoid hammering the API on reloads)
  try {
    if (browser.storage && browser.storage.session) {
      await browser.storage.session.set({ [cacheKey]: result });
    }
  } catch (e) { /* ignore */ }

  if (result) {
    return { success: true, data: result };
  }

  return { success: false, error: "Not available on Fanatical" };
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

  const normalizedTarget = normalizeTitle(title);
  const matched = games.find((g) => {
    if (originalAppId && g.steamAppID === String(originalAppId)) return true;
    return normalizeTitle(g.external) === normalizedTarget;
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

  const retailPrice = parseFloat(fanaticalDeal.retailPrice || "0");
  const price = parseFloat(fanaticalDeal.price || "0");
  const savings = Math.round(parseFloat(fanaticalDeal.savings || "0"));

  return {
    gameName: details.info?.title || "",
    currentPrice: price.toFixed(2),
    retailPrice: retailPrice.toFixed(2),
    discountPercent: savings,
    isOnSale: savings > 0,
    url: `https://www.cheapshark.com/redirect?dealID=${encodeURIComponent(fanaticalDeal.dealID)}`
  };
}

function normalizeTitle(str) {
  return (str || "")
    .toLowerCase()
    .replace(/[®™©:]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}