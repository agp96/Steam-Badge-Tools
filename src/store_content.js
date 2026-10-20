/**
 * Steam Badge Tools — Store Page Content Script (Split View: Library .ODS | Fanatical Deals)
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

  const [odsStatus, fanaticalResponse] = await Promise.all([
    browser.runtime.sendMessage({
      action: "SBT_CHECK_ODS_GAME",
      rawTitle
    }).catch(() => ({ loaded: false, owned: false })),
    browser.runtime.sendMessage({
      action: "SBT_GET_FANATICAL_PRICE",
      payload: { appId, cleanTitle }
    }).catch(() => null)
  ]);

  const fanaticalData = (fanaticalResponse && fanaticalResponse.success) ? fanaticalResponse.data : null;

  renderStoreBox(fanaticalData, odsStatus || { loaded: false, owned: false });

  function renderStoreBox(fanatical, ods) {
    const existing = document.getElementById('sbt-store-panel');
    if (existing) existing.remove();

    const purchaseArea = document.querySelector('#game_area_purchase .game_area_purchase_game_wrapper, #game_area_purchase .game_area_purchase_game, #game_area_purchase');
    if (!purchaseArea) return;

    const banner = el('div', 'sbt-store-panel');
    banner.id = 'sbt-store-panel';

    // ── MITAD IZQUIERDA: Biblioteca .ODS ──
    const leftSide = el('div', 'sbt-store-half sbt-store-ods-side');


    const odsStatusLine = el('div', 'sbt-store-ods-status');
    if (!ods.loaded) {
      odsStatusLine.textContent = '📚 Biblioteca .ODS no vinculada';
      odsStatusLine.className += ' sbt-status-not-loaded';
    } else if (ods.owned) {
      odsStatusLine.textContent = `✅ EN TU COLECCIÓN: ${ods.platforms.join(' · ')}`;
      odsStatusLine.className += ' sbt-status-owned';
    } else {
      odsStatusLine.textContent = `❌ No está en tu .ODS (${ods.totalGames} juegos)`;
      odsStatusLine.className += ' sbt-status-not-owned';
    }
    leftSide.appendChild(odsStatusLine);

    // Controles de sincronización del archivo .ODS
    const odsControls = el('div', 'sbt-store-ods-controls');

    const linkOneDriveBtn = el('button', 'sbt-ods-action-btn', ods.hasUrl ? '🔄 Sincronizar OneDrive' : '🔗 Vincular OneDrive');
    linkOneDriveBtn.addEventListener('click', async () => {
      const stored = await browser.storage.local.get('sbt_onedrive_url');
      const url = prompt(
        'Pega el enlace compartido de tu Videojuegos.ods en OneDrive (se guarda únicamente en local):',
        stored.sbt_onedrive_url || ''
      );
      if (!url) return;

      linkOneDriveBtn.textContent = '⏳ Descargando...';
      const res = await browser.runtime.sendMessage({
        action: "SBT_SYNC_ONEDRIVE_URL",
        url
      });

      if (res && res.success) {
        const updatedOds = await browser.runtime.sendMessage({ action: "SBT_CHECK_ODS_GAME", rawTitle });
        renderStoreBox(fanatical, updatedOds);
      } else {
        alert(`No se pudo descargar directamente (${res?.error || 'Error'}). Prueba usando el botón "📂 Subir .ODS".`);
        linkOneDriveBtn.textContent = '🔗 Vincular OneDrive';
      }
    });
    odsControls.appendChild(linkOneDriveBtn);

    const fileBtn = el('button', 'sbt-ods-action-btn', '📂 Subir .ODS');
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.ods';
    fileInput.style.display = 'none';

    fileBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      fileBtn.textContent = '⏳ Leyendo...';

      const reader = new FileReader();
      reader.onload = async () => {
        const base64 = reader.result.split(',')[1];
        const res = await browser.runtime.sendMessage({
          action: "SBT_PARSE_ODS_BASE64",
          base64
        });
        if (res && res.success) {
          const updatedOds = await browser.runtime.sendMessage({ action: "SBT_CHECK_ODS_GAME", rawTitle });
          renderStoreBox(fanatical, updatedOds);
        } else {
          fileBtn.textContent = '⚠️ Error';
          console.error('[SBT-Store] Error parseando ODS:', res?.error);
        }
      };
      reader.readAsDataURL(file);
    });

    odsControls.appendChild(fileBtn);
    odsControls.appendChild(fileInput);
    leftSide.appendChild(odsControls);

    // Divisor vertical
    const divider = el('div', 'sbt-store-divider');

    // ── MITAD DERECHA: Fanatical Deals ──
    const rightSide = el('div', 'sbt-store-half sbt-store-fanatical-side');

    const fanaticalHeader = el('div', 'sbt-store-section-header');
    const fanaticalBrand = el('span', 'sbt-fanatical-brand-tag', 'FANATICAL');
    fanaticalHeader.appendChild(fanaticalBrand);
    rightSide.appendChild(fanaticalHeader);

    const fanaticalContent = el('div', 'sbt-store-fanatical-content');
    if (fanatical) {
      const dealRow = el('div', 'sbt-fanatical-deal-row');

      if (fanatical.isOnSale && fanatical.discountPercent > 0) {
        dealRow.appendChild(el('span', 'sbt-fanatical-discount', `-${fanatical.discountPercent}%`));
      }

      const priceGroup = el('div', 'sbt-fanatical-price-group');
      if (fanatical.isOnSale && fanatical.discountPercent > 0) {
        priceGroup.appendChild(el('span', 'sbt-fanatical-retail', fanatical.retailPrice));
      }
      priceGroup.appendChild(el('span', 'sbt-fanatical-current', fanatical.currentPrice));
      dealRow.appendChild(priceGroup);

      const linkBtn = el('a', 'sbt-btn sbt-btn-green sbt-fanatical-action-btn', 'Ver en Fanatical ↗');
      linkBtn.href = fanatical.url;
      linkBtn.target = '_blank';
      linkBtn.rel = 'noopener noreferrer';
      dealRow.appendChild(linkBtn);

      fanaticalContent.appendChild(dealRow);
    } else {
      const noDeal = el('div', 'sbt-fanatical-no-deal', 'Sin oferta activa en Fanatical');
      fanaticalContent.appendChild(noDeal);
    }
    rightSide.appendChild(fanaticalContent);

    banner.appendChild(leftSide);
    banner.appendChild(divider);
    banner.appendChild(rightSide);

    if (purchaseArea.id === 'game_area_purchase') {
      purchaseArea.insertBefore(banner, purchaseArea.firstChild);
    } else {
      purchaseArea.parentNode.insertBefore(banner, purchaseArea);
    }
  }
})();
