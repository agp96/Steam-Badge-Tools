/**
 * Steam Badge Tools — Store Page Content Script (Fanatical Integration)
 */

(async function SBT_StoreMain() {
  'use strict';

  console.log('[SBT-Store] Initializing Fanatical price checker...');

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // 1. Extract AppID from URL (/app/12345/Game_Name/)
  const pathMatch = window.location.pathname.match(/\/app\/(\d+)/);
  const appId = pathMatch ? pathMatch[1] : null;

  // 2. Extract and clean game title
  const titleEl = document.querySelector('#appHubAppName, .apphub_AppName');
  const rawTitle = titleEl ? titleEl.textContent.trim() : '';

  if (!appId && !rawTitle) {
    console.warn('[SBT-Store] Could not find AppID or game title on this page.');
    return;
  }

  const cleanTitle = rawTitle
    .replace(/[®™©]/g, '')
    .replace(/\s*-\s*(Standard|Deluxe|Collector's|Digital Deluxe|GOTY|Game of the Year)\s*Edition/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  console.log(`[SBT-Store] Checking Fanatical for AppID: ${appId} | Title: "${cleanTitle}"`);

  // 3. Request Fanatical price from background script
  try {
    const response = await browser.runtime.sendMessage({
      action: "SBT_GET_FANATICAL_PRICE",
      payload: { appId, cleanTitle }
    });

    console.log('[SBT-Store] Background response:', response);

    if (response && response.success && response.data) {
      renderFanaticalBanner(response.data);
    } else {
      console.log(`[SBT-Store] No active deal on Fanatical (${response?.error || 'No data'}).`);
    }
  } catch (err) {
    console.error('[SBT-Store] Error communicating with background.js:', err);
  }

  // 4. Inject Banner above purchase area
  function renderFanaticalBanner(data) {
    if (document.getElementById('sbt-fanatical-box')) return;

    const purchaseArea = document.querySelector('#game_area_purchase .game_area_purchase_game_wrapper, #game_area_purchase .game_area_purchase_game, #game_area_purchase');
    if (!purchaseArea) {
      console.warn('[SBT-Store] Purchase container (#game_area_purchase) not found in DOM.');
      return;
    }

    const banner = el('div', 'sbt-fanatical-box');
    banner.id = 'sbt-fanatical-box';

    // Left section
    const left = el('div', 'sbt-fanatical-left');
    left.appendChild(el('span', 'sbt-fanatical-badge', 'FANATICAL'));

    const textGroup = el('div', 'sbt-fanatical-info');
    textGroup.appendChild(el('span', 'sbt-fanatical-title', 'Available on Fanatical'));
    textGroup.appendChild(el('span', 'sbt-fanatical-sub', 'Official Steam Key · Steam Badge Tools'));
    left.appendChild(textGroup);

    // Right section
    const right = el('div', 'sbt-fanatical-right');

    if (data.isOnSale && data.discountPercent > 0) {
      right.appendChild(el('span', 'sbt-fanatical-discount', `-${data.discountPercent}%`));
    }

    const priceBox = el('div', 'sbt-fanatical-prices');
    if (data.isOnSale && data.discountPercent > 0) {
      priceBox.appendChild(el('span', 'sbt-fanatical-retail', `€${data.retailPrice} EUR`));
    }
    priceBox.appendChild(el('span', 'sbt-fanatical-current', `€${data.currentPrice} EUR`));
    right.appendChild(priceBox);

    const linkBtn = el('a', 'sbt-btn sbt-btn-green sbt-fanatical-btn', 'View Deal ↗');
    linkBtn.href = data.url;
    linkBtn.target = '_blank';
    linkBtn.rel = 'noopener noreferrer';
    right.appendChild(linkBtn);

    banner.appendChild(left);
    banner.appendChild(right);

    if (purchaseArea.id === 'game_area_purchase') {
      purchaseArea.insertBefore(banner, purchaseArea.firstChild);
    } else {
      purchaseArea.parentNode.insertBefore(banner, purchaseArea);
    }

    console.log(`[SBT-Store] Banner injected! Fanatical price: €${data.currentPrice} EUR`);
  }
})();