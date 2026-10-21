/**
 * Steam Badge Tools — Store Page Content Script
 * Diseño Ultra-Compacto en 3 Columnas: Biblioteca (.ODS) | Cromos | Fanatical (1 sola fila)
 */

(async function SBT_StoreMain() {
  'use strict';

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  const pathMatch = window.location.pathname.match(/\/app\/(\d+)/);
  const appId = pathMatch ? pathMatch[1] : null;

  const titleEl = document.querySelector('#appHubAppName, .apphub_AppName');
  const rawTitle = titleEl ? titleEl.textContent.trim() : '';

  if (!appId && !rawTitle) return;

  const cleanTitle = rawTitle
    .replace(/[®™©]/g, '')
    .replace(/\s*-\s*(Standard|Deluxe|Collector's|Digital Deluxe|GOTY|Game of the Year)\s*Edition/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  const hasTradingCardsInDom = !!document.querySelector('a[href*="category2=29"]');

  const [odsStatus, fanaticalResponse, marketResponse] = await Promise.all([
    browser.runtime.sendMessage({
      action: "SBT_CHECK_ODS_GAME",
      rawTitle
    }).catch(() => ({ loaded: false, owned: false })),

    browser.runtime.sendMessage({
      action: "SBT_GET_FANATICAL_PRICE",
      payload: { appId, cleanTitle }
    }).catch(() => null),

    hasTradingCardsInDom && appId
      ? browser.runtime.sendMessage({
          action: "SBT_GET_CARDS_AND_BOOSTER",
          appId
        }).catch(() => null)
      : Promise.resolve({ success: true, data: { hasCards: false, totalCards: 0, boosterPrice: null } })
  ]);

  const fanaticalData = (fanaticalResponse && fanaticalResponse.success) ? fanaticalResponse.data : null;
  const marketData = (marketResponse && marketResponse.success && marketResponse.data)
    ? marketResponse.data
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
    // COLUMNA 1: Biblioteca .ODS (2 líneas compactas)
    // ══════════════════════════════════════════════
    const colOds = el('div', 'sbt-store-half');

    const odsStatusEl = el('div', 'sbt-store-ods-status');
    if (!ods.loaded) {
      odsStatusEl.classList.add('sbt-status-not-loaded');
      odsStatusEl.textContent = '📚 .ODS no vinculado';
    } else if (ods.owned) {
      odsStatusEl.classList.add('sbt-status-owned');
      odsStatusEl.textContent = `✅ En: ${ods.platforms.join(' · ')}`;
    } else {
      odsStatusEl.classList.add('sbt-status-not-owned');
      odsStatusEl.textContent = `❌ No está en tu .ODS (${ods.totalGames})`;
    }
    colOds.appendChild(odsStatusEl);

    const controlsRow = el('div', 'sbt-store-ods-controls');

    const linkOneDriveBtn = el('button', 'sbt-ods-action-btn', ods.hasUrl ? '🔄 Sync OneDrive' : '🔗 OneDrive');
    linkOneDriveBtn.addEventListener('click', async () => {
      const stored = await browser.storage.local.get('sbt_onedrive_url');
      const url = prompt(
        'Pega el enlace compartido de tu Videojuegos.ods en OneDrive:',
        stored.sbt_onedrive_url || ''
      );
      if (!url) return;

      linkOneDriveBtn.textContent = '⏳...';
      const res = await browser.runtime.sendMessage({
        action: "SBT_SYNC_ONEDRIVE_URL",
        url
      });

      if (res && res.success) {
        const updatedOds = await browser.runtime.sendMessage({ action: "SBT_CHECK_ODS_GAME", rawTitle });
        renderStoreBox(fanatical, updatedOds, market);
      } else {
        alert(`No se pudo descargar de ese enlace (${res?.error || 'Error'}).`);
        linkOneDriveBtn.textContent = '🔗 OneDrive';
      }
    });
    controlsRow.appendChild(linkOneDriveBtn);

    const fileBtn = el('button', 'sbt-ods-action-btn', '📂 Archivo .ODS');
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
        const base64 = reader.result.split(',')[1];
        const res = await browser.runtime.sendMessage({
          action: "SBT_PARSE_ODS_BASE64",
          base64
        });
        if (res && res.success) {
          const updatedOds = await browser.runtime.sendMessage({ action: "SBT_CHECK_ODS_GAME", rawTitle });
          renderStoreBox(fanatical, updatedOds, market);
        } else {
          fileBtn.textContent = '⚠️ Error';
        }
      };
      reader.readAsDataURL(file);
    });

    controlsRow.appendChild(fileBtn);
    controlsRow.appendChild(fileInput);
    colOds.appendChild(controlsRow);

    // ══════════════════════════════════════════════
    // COLUMNA 2: Cromos y Pack de refuerzo (2 líneas compactas)
    // ══════════════════════════════════════════════
    const colCards = el('div', 'sbt-store-half');

    if (market && market.hasCards) {
      const countRow = el('div', 'sbt-store-ods-status sbt-cards-yes');
      countRow.textContent = market.totalCards > 0
        ? `🃏 ${market.totalCards} cromos`
        : '🃏 Tiene cromos';
      colCards.appendChild(countRow);

      const boosterRow = el('div', 'sbt-store-cards-info');
      if (market.boosterPrice) {
        boosterRow.appendChild(el('span', '', 'Pack de refuerzo: '));
        const boosterLink = el('a', 'sbt-booster-price-link', market.boosterPrice);
        if (market.boosterMarketUrl) {
          boosterLink.href = market.boosterMarketUrl;
          boosterLink.target = '_blank';
          boosterLink.rel = 'noopener noreferrer';
          boosterLink.title = 'Ver Pack de refuerzo en el Mercado de Steam';
        }
        boosterRow.appendChild(boosterLink);
      } else {
        boosterRow.appendChild(el('span', 'sbt-cards-muted', 'Pack de refuerzo: sin ofertas'));
      }
      colCards.appendChild(boosterRow);
    } else {
      const noCardsRow = el('div', 'sbt-store-ods-status sbt-cards-no');
      noCardsRow.textContent = '🚫 Sin cromos de Steam';
      colCards.appendChild(noCardsRow);
    }

    // ══════════════════════════════════════════════
    // COLUMNA 3: Fanatical (Todo en 1 sola línea horizontal)
    // ══════════════════════════════════════════════
    const colFanatical = el('div', 'sbt-store-half sbt-store-half-row');

    const leftBrand = el('div', 'sbt-fanatical-inline-left');
    leftBrand.appendChild(el('span', 'sbt-fanatical-brand-tag', 'FANATICAL'));

    if (fanatical) {
      if (fanatical.isOnSale && fanatical.discountPercent > 0) {
        leftBrand.appendChild(el('span', 'sbt-fanatical-discount', `-${fanatical.discountPercent}%`));
      }

      const priceGroup = el('div', 'sbt-fanatical-price-group');
      if (fanatical.isOnSale && fanatical.discountPercent > 0) {
        priceGroup.appendChild(el('span', 'sbt-fanatical-retail', fanatical.retailPrice));
      }
      priceGroup.appendChild(el('span', 'sbt-fanatical-current', fanatical.currentPrice));
      leftBrand.appendChild(priceGroup);

      colFanatical.appendChild(leftBrand);

      const linkBtn = el('a', 'sbt-btn sbt-btn-green sbt-fanatical-action-btn', 'Ver ↗');
      linkBtn.href = fanatical.url;
      linkBtn.target = '_blank';
      linkBtn.rel = 'noopener noreferrer';
      linkBtn.title = 'Ver oferta en Fanatical';
      colFanatical.appendChild(linkBtn);
    } else {
      leftBrand.appendChild(el('span', 'sbt-fanatical-no-deal', 'No disponible'));
      colFanatical.appendChild(leftBrand);
    }

    // Ensamblar las 3 columnas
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