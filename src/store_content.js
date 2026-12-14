/**
 * Steam Badge Tools — Store Page Content Script
 * Diseño Ultra-Compacto en 3 Columnas: Biblioteca (.ODS) | Cromos | Fanatical (1 sola fila)
 */

(async function SBT_StoreMain() {
  'use strict';

  const el = SBT_Utils.el;

  const pathMatch = window.location.pathname.match(/\/app\/(\d+)/);
  const appId = pathMatch ? pathMatch[1] : null;

  const titleEl = document.querySelector('#appHubAppName, .apphub_AppName');
  const rawTitle = titleEl ? titleEl.textContent.trim() : '';

  if (!appId && !rawTitle) return;

  const cleanTitle = rawTitle
    .replace(/[®™©]/g, '')
    .replace(/\s*[-–—:]\s*(Standard|Deluxe|Collector's|Digital Deluxe|GOTY|Game of the Year|Enhanced|Definitive|Complete|Ultimate|Special|Premium|Legacy|Gold|Anniversary|Director's Cut|Remastered)\s*(Edition|Collection)?/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  const pageConfig = SBT_Utils.parseApplicationConfig();
  const storePriceEl = document.querySelector('.game_purchase_price, .discount_final_price');
  const storePriceCurrency = SBT_Utils.inferCurrencyFromText(storePriceEl ? storePriceEl.textContent : '');
  const currency = storePriceCurrency || pageConfig.expectedCurrency || 3;
  const country = pageConfig.country || 'ES';

  const hasTradingCardsInDom = Boolean(
    document.querySelector(
      'a[href*="category2=29"], a[href*="category2%3D29"], #category_block img[src*="ico_cards"], .game_area_details_specs_ctn img[src*="ico_cards"]'
    )
  );
  const isDlcPage = Boolean(document.querySelector('.game_area_dlc_bubble'));

  const [odsStatus, fanaticalResponse, marketResponse] = await Promise.all([
    browser.runtime.sendMessage({
      action: 'SBT_CHECK_ODS_GAME',
      rawTitle
    }).catch(() => ({ loaded: false, owned: false })),

    browser.runtime.sendMessage({
      action: 'SBT_GET_FANATICAL_PRICE',
      payload: { appId, cleanTitle, country, currency }
    }).catch(() => null),

    appId && (hasTradingCardsInDom || !isDlcPage)
      ? browser.runtime.sendMessage({
          action: 'SBT_GET_CARDS_AND_BOOSTER',
          appId,
          hasTradingCardsInDom,
          country,
          currency
        }).catch(() => null)
      : Promise.resolve({ success: true, data: { hasCards: hasTradingCardsInDom, totalCards: 0, boosterPrice: null } })
  ]);

  const fanaticalData = (fanaticalResponse && fanaticalResponse.success) ? fanaticalResponse.data : null;
  const marketData = (marketResponse && marketResponse.success && marketResponse.data)
    ? {
        ...marketResponse.data,
        hasCards: Boolean(marketResponse.data.hasCards || hasTradingCardsInDom)
      }
    : { hasCards: hasTradingCardsInDom, totalCards: 0, boosterPrice: null };

  renderStoreBox(fanaticalData, odsStatus || { loaded: false, owned: false }, marketData);

  function renderStoreBox(fanatical, ods, market) {
    const existing = document.getElementById('sbt-store-panel');
    if (existing) existing.remove();

    const purchaseArea = document.querySelector('#game_area_purchase .game_area_purchase_game_wrapper, #game_area_purchase .game_area_purchase_game, #game_area_purchase');
    if (!purchaseArea) return;

    const panel = el('div', 'sbt-store-panel');
    panel.id = 'sbt-store-panel';

    // ══════════════════════════════════════════════
    // COLUMN 1: .ODS Library (2 compact lines)
    // ══════════════════════════════════════════════
    const colOds = el('div', 'sbt-store-half');

    const odsStatusEl = el('div', 'sbt-store-ods-status');
    if (!ods.loaded) {
      odsStatusEl.classList.add('sbt-status-not-loaded');
      odsStatusEl.textContent = '📚 .ODS not linked';
    } else if (ods.owned) {
      odsStatusEl.classList.add('sbt-status-owned');
      odsStatusEl.textContent = `✅ In: ${ods.platforms.join(' · ')}`;
    } else {
      odsStatusEl.classList.add('sbt-status-not-owned');
      odsStatusEl.textContent = `❌ Not in your .ODS (${ods.totalGames})`;
    }
    colOds.appendChild(odsStatusEl);

    const controlsRow = el('div', 'sbt-store-ods-controls');

    const linkDriveBtn = el('button', 'sbt-ods-action-btn', ods.hasUrl ? '🔄 Sync Drive' : '🔗 Drive');
    linkDriveBtn.addEventListener('click', async () => {
      const stored = await browser.storage.local.get(['sbt_drive_url', 'sbt_onedrive_url']);
      const url = prompt(
        'Paste the shared Drive link to your .ods file:',
        stored.sbt_drive_url || stored.sbt_onedrive_url || ''
      );
      if (!url) return;

      linkDriveBtn.textContent = '⏳...';
      try {
        const res = await browser.runtime.sendMessage({
          action: 'SBT_SYNC_DRIVE_URL',
          url
        });

        if (res && res.success) {
          const updatedOds = await browser.runtime.sendMessage({ action: 'SBT_CHECK_ODS_GAME', rawTitle });
          renderStoreBox(fanatical, updatedOds, market);
          return;
        }
        alert(`Could not download from that link (${res?.error || 'Error'}).`);
      } catch (err) {
        alert(`Could not download from that link (${err?.message || 'Error'}).`);
      }
      linkDriveBtn.textContent = ods.hasUrl ? '🔄 Sync Drive' : '🔗 Drive';
    });
    controlsRow.appendChild(linkDriveBtn);

    const fileBtn = el('button', 'sbt-ods-action-btn', '📂 .ODS File');
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.ods';
    fileInput.style.display = 'none';

    fileBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      fileBtn.textContent = '⏳...';

      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const base64 = String(reader.result || '').split(',')[1] || '';
          const res = await browser.runtime.sendMessage({
            action: 'SBT_PARSE_ODS_BASE64',
            base64
          });
          if (res && res.success) {
            const updatedOds = await browser.runtime.sendMessage({ action: 'SBT_CHECK_ODS_GAME', rawTitle });
            renderStoreBox(fanatical, updatedOds, market);
          } else {
            fileBtn.textContent = '⚠️ Error';
          }
        } catch (err) {
          fileBtn.textContent = '⚠️ Error';
        } finally {
          fileInput.value = '';
        }
      };
      reader.onerror = () => {
        fileBtn.textContent = '⚠️ Error';
        fileInput.value = '';
      };
      reader.readAsDataURL(file);
    });

    controlsRow.appendChild(fileBtn);
    controlsRow.appendChild(fileInput);
    colOds.appendChild(controlsRow);

    // ══════════════════════════════════════════════
    // COLUMN 2: Cards & Booster Pack (2 compact lines)
    // ══════════════════════════════════════════════
    const colCards = el('div', 'sbt-store-half');

    if (market && market.hasCards) {
      const countRow = el('div', 'sbt-store-ods-status sbt-cards-yes');
      countRow.textContent = market.totalCards > 0
        ? `🃏 ${market.totalCards} cards`
        : '🃏 Has cards';
      colCards.appendChild(countRow);

      const boosterRow = el('div', 'sbt-store-cards-info');
      if (market.boosterPrice) {
        boosterRow.appendChild(el('span', '', 'Booster Pack: '));
        const boosterLink = el('a', 'sbt-booster-price-link', market.boosterPrice);
        if (market.boosterMarketUrl) {
          boosterLink.href = market.boosterMarketUrl;
          boosterLink.target = '_blank';
          boosterLink.rel = 'noopener noreferrer';
          boosterLink.title = 'View Booster Pack on Steam Community Market';
        }
        boosterRow.appendChild(boosterLink);
      } else {
        boosterRow.appendChild(el('span', 'sbt-cards-muted', 'Booster Pack: no listings'));
      }
      colCards.appendChild(boosterRow);
    } else {
      const noCardsRow = el('div', 'sbt-store-ods-status sbt-cards-no');
      noCardsRow.textContent = '🚫 No Steam trading cards';
      colCards.appendChild(noCardsRow);
    }

    // ══════════════════════════════════════════════
    // COLUMN 3: Fanatical (1 single horizontal line)
    // ══════════════════════════════════════════════
    const colFanatical = el('div', 'sbt-store-half sbt-store-half-row');

    const leftBrand = el('div', 'sbt-fanatical-inline-left');
    leftBrand.appendChild(el('span', 'sbt-fanatical-brand-tag', 'FANATICAL'));

    if (fanatical) {
      if (fanatical.isOnSale && fanatical.discountPercent > 0) {
        leftBrand.appendChild(el('span', 'sbt-fanatical-discount', `-${fanatical.discountPercent}%`));
      }

      const priceGroup = el('div', 'sbt-fanatical-price-group');
      const tooltipParts = [];
      if (fanatical.lowestPrice) tooltipParts.push(`Historical low on Fanatical: ${fanatical.lowestPrice}`);
      if (fanatical.voucher) tooltipParts.push(`Voucher: ${fanatical.voucher}`);
      if (tooltipParts.length > 0) priceGroup.title = tooltipParts.join(' · ');

      if (fanatical.isOnSale && fanatical.discountPercent > 0) {
        priceGroup.appendChild(el('span', 'sbt-fanatical-retail', fanatical.retailPrice));
      }
      priceGroup.appendChild(el('span', 'sbt-fanatical-current', fanatical.currentPrice));
      leftBrand.appendChild(priceGroup);

      colFanatical.appendChild(leftBrand);

      const linkBtn = el('a', 'sbt-btn sbt-btn-green sbt-fanatical-action-btn', 'View ↗');
      linkBtn.href = fanatical.url;
      linkBtn.target = '_blank';
      linkBtn.rel = 'noopener noreferrer';
      linkBtn.title = fanatical.voucher
        ? `View deal on Fanatical (use code ${fanatical.voucher})`
        : 'View deal on Fanatical';
      colFanatical.appendChild(linkBtn);
    } else {
      leftBrand.appendChild(el('span', 'sbt-fanatical-no-deal', 'Not available'));
      colFanatical.appendChild(leftBrand);
    }

    panel.appendChild(colOds);
    panel.appendChild(el('div', 'sbt-store-divider'));
    panel.appendChild(colCards);
    panel.appendChild(el('div', 'sbt-store-divider'));
    panel.appendChild(colFanatical);

    if (purchaseArea.id === 'game_area_purchase') {
      purchaseArea.insertBefore(panel, purchaseArea.firstChild);
    } else {
      purchaseArea.parentNode.insertBefore(panel, purchaseArea);
    }
  }
})();
