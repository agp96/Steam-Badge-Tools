/**
 * Steam Badge Tools - Inventory Bridge (MAIN world)
 * 
 * Runs in the page context (MAIN world) to access Steam globals:
 * g_ActiveInventory, g_rgWalletInfo, g_sessionID, g_strCountryCode, g_strLanguage.
 * Extracts clean item models from both g_ActiveInventory and DOM itemHolder.rgItem
 * to support both old and new Steam inventory engines.
 */

(function SBT_InventoryBridge() {
  'use strict';

  function extractCleanItem(rawAsset, rawDesc, defaultAppId, defaultContextId) {
    if (!rawAsset) return null;
    const desc = rawDesc || {};

    const assetid = String(rawAsset.assetid || rawAsset.id || '');
    if (!assetid) return null;

    const appid = String(rawAsset.appid || defaultAppId || '');
    const contextid = String(rawAsset.contextid || defaultContextId || '');
    const amount = parseInt(rawAsset.amount || 1, 10);
    const marketable = desc.marketable === 1 || desc.marketable === true;
    const iconUrl = desc.icon_url
      ? ('https://community.cloudflare.steamstatic.com/economy/image/' + desc.icon_url + '/96fx96f')
      : '';

    let publisherFee = null;
    if (desc.market_fee !== undefined && desc.market_fee !== null) {
      publisherFee = parseFloat(desc.market_fee);
    }

    return {
      assetid,
      appid,
      contextid,
      amount,
      name: desc.name || desc.market_name || '',
      market_hash_name: desc.market_hash_name || desc.market_name || desc.name || '',
      marketable,
      icon_url: iconUrl,
      publisher_fee: Number.isNaN(publisherFee) ? null : publisherFee
    };
  }

  function getCleanPageData() {
    const inv = window.g_ActiveInventory;
    const wallet = (typeof window.g_rgWalletInfo !== 'undefined' && window.g_rgWalletInfo) ? window.g_rgWalletInfo : {};
    const itemMap = new Map();

    const invAppId = String(inv && inv.m_appid ? inv.m_appid : '');
    const invContextId = String(inv && inv.m_contextid ? inv.m_contextid : '');

    // 1. Extract from g_ActiveInventory if available
    if (inv && inv.m_rgAssets) {
      const descriptions = inv.m_rgDescriptions || {};
      for (const key in inv.m_rgAssets) {
        if (!Object.prototype.hasOwnProperty.call(inv.m_rgAssets, key)) continue;
        const asset = inv.m_rgAssets[key];
        if (!asset) continue;

        const classid = asset.classid;
        const instanceid = asset.instanceid || '0';
        const descKey = String(classid) + '_' + String(instanceid);
        const desc = descriptions[descKey] || descriptions[classid] || {};

        const clean = extractCleanItem(asset, desc, invAppId, invContextId);
        if (clean) {
          itemMap.set(clean.assetid, clean);
        }
      }
    }

    // 2. Scan DOM itemHolders for holder.rgItem (Steam stores full item data directly on DOM nodes)
    const holders = document.querySelectorAll('.itemHolder');
    for (let i = 0; i < holders.length; i++) {
      const holder = holders[i];
      const rgItem = holder.rgItem;
      if (rgItem) {
        const desc = rgItem.description || rgItem;
        const clean = extractCleanItem(rgItem, desc, rgItem.appid || invAppId, rgItem.contextid || invContextId);
        if (clean) {
          itemMap.set(clean.assetid, clean);
        }
      }
    }

    const cleanItems = Array.from(itemMap.values());

    return {
      sessionId: window.g_sessionID || null,
      country: window.g_strCountryCode || (wallet && wallet.wallet_country) || 'ES',
      language: window.g_strLanguage || 'english',
      walletInfo: {
        wallet_fee: wallet.wallet_fee !== undefined ? wallet.wallet_fee : true,
        wallet_fee_percent: parseFloat(wallet.wallet_fee_percent ?? 0.05),
        wallet_fee_minimum: parseInt(wallet.wallet_fee_minimum ?? 1, 10),
        wallet_fee_base: parseInt(wallet.wallet_fee_base ?? 0, 10),
        wallet_publisher_fee_percent_default: parseFloat(
          wallet.wallet_publisher_fee_percent_default ?? 0.10
        ),
        wallet_currency: wallet.wallet_currency || 0,
        wallet_country: wallet.wallet_country || window.g_strCountryCode || ''
      },
      activeInventory: inv ? {
        appid: invAppId,
        contextid: invContextId,
        steamid: String(inv.m_steamid || ''),
        totalItems: cleanItems.length,
        fullyLoaded: !!inv.m_bFullyLoaded
      } : null,
      items: cleanItems
    };
  }

  window.addEventListener('SBT_REQUEST_INVENTORY_DATA', () => {
    try {
      const data = getCleanPageData();
      const serialized = JSON.stringify(data);
      window.dispatchEvent(new CustomEvent('SBT_RECEIVE_INVENTORY_DATA', {
        detail: serialized
      }));
    } catch (err) {
      console.error('[SBT] Error exporting inventory data from bridge:', err);
      window.dispatchEvent(new CustomEvent('SBT_RECEIVE_INVENTORY_DATA', {
        detail: JSON.stringify({ error: err.message, items: [] })
      }));
    }
  });
})();
