/**
 * Steam Badge Tools — Store Page Content Script (Fanatical + OneDrive ODS Checker)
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
    const existing = document.getElementById('sbt-fanatical-box');
    if (existing) existing.remove();

    const purchaseArea = document.querySelector('#game_area_purchase .game_area_purchase_game_wrapper, #game_area_purchase .game_area_purchase_game, #game_area_purchase');
    if (!purchaseArea) return;

    const banner = el('div', 'sbt-fanatical-box');
    banner.id = 'sbt-fanatical-box';

    // ── IZQUIERDA: Estado Biblioteca .ODS + Botones de sincronización ──
    const left = el('div', 'sbt-fanatical-left');
    left.appendChild(el('span', 'sbt-fanatical-badge', 'SBT STORE'));

    const textGroup = el('div', 'sbt-fanatical-info');

    const odsLine = el('span', 'sbt-fanatical-title');
    if (!ods.loaded) {
      odsLine.textContent = '📚 Biblioteca .ODS no vinculada';
    } else if (ods.owned) {
      odsLine.textContent = `✅ YA LO TIENES EN: ${ods.platforms.join(' · ')}`;
      odsLine.style.color = '#a4d007';
    } else {
      odsLine.textContent = `❌ No está en tu .ODS (${ods.totalGames} juegos)`;
    }
    textGroup.appendChild(odsLine);

    const subRow = el('div', 'sbt-fanatical-sub');
    subRow.appendChild(el('span', '', fanatical ? 'Oferta en Fanatical · ' : 'Sin oferta en Fanatical · '));

    // Botón 1: Enlace de OneDrive
    const linkOneDriveBtn = el('button', 'sbt-ods-sync-btn', ods.hasUrl ? '🔄 Sync OneDrive' : '🔗 Enlace OneDrive');
    linkOneDriveBtn.addEventListener('click', async () => {
      const stored = await browser.storage.local.get('sbt_onedrive_url');
      const url = prompt(
        'Pega el enlace compartido de tu Videojuegos.ods en OneDrive (solo se guarda en tu navegador):',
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
        alert(`No se pudo descargar directo de ese enlace (${res?.error || 'Error'}). Prueba con el botón "📂 Subir .ODS" desde tu carpeta de OneDrive.`);
        linkOneDriveBtn.textContent = '🔗 Enlace OneDrive';
      }
    });
    subRow.appendChild(linkOneDriveBtn);

    subRow.appendChild(el('span', '', ' · '));

    // Botón 2: Subir archivo .ODS local (enviado como Base64 al background para evitar errores de permisos)
    const fileBtn = el('button', 'sbt-ods-sync-btn', '📂 Archivo .ODS');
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

    subRow.appendChild(fileBtn);
    subRow.appendChild(fileInput);
    textGroup.appendChild(subRow);
    left.appendChild(textGroup);

    // ── DERECHA: Precio en Fanatical ──
    const right = el('div', 'sbt-fanatical-right');
    if (fanatical) {
      if (fanatical.isOnSale && fanatical.discountPercent > 0) {
        right.appendChild(el('span', 'sbt-fanatical-discount', `-${fanatical.discountPercent}%`));
      }
      const priceBox = el('div', 'sbt-fanatical-prices');
      if (fanatical.isOnSale && fanatical.discountPercent > 0) {
        priceBox.appendChild(el('span', 'sbt-fanatical-retail', fanatical.retailPrice));
      }
      priceBox.appendChild(el('span', 'sbt-fanatical-current', fanatical.currentPrice));
      right.appendChild(priceBox);

      const linkBtn = el('a', 'sbt-btn sbt-btn-green sbt-fanatical-btn', 'Fanatical ↗');
      linkBtn.href = fanatical.url;
      linkBtn.target = '_blank';
      linkBtn.rel = 'noopener noreferrer';
      right.appendChild(linkBtn);
    }

    banner.appendChild(left);
    banner.appendChild(right);

    if (purchaseArea.id === 'game_area_purchase') {
      purchaseArea.insertBefore(banner, purchaseArea.firstChild);
    } else {
      purchaseArea.parentNode.insertBefore(banner, purchaseArea);
    }
  }
})();