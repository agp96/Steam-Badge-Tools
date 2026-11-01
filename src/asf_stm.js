/**
 * Steam Badge Tools — ASF IPC Connector & STM Card Finder UI
 * Sin datos hardcodeados: toda la configuración se guarda en browser.storage.local
 */

const SBT_ASF = (() => {
  'use strict';

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  /**
   * Construye la fila de ASF & Buscador de Cromos en Bots para el panel de insignias
   */
  function buildAsfRow(badges) {
    const container = el('div', 'sbt-asf-container');
    const row = el('div', 'sbt-calc-row');

    // Botón para configurar conexión con ASF local
    const cfgBtn = el('button', 'sbt-btn sbt-btn-secondary', '⚙️ Conectar ASF');
    cfgBtn.addEventListener('click', () => openAsfConfigModal(cfgBtn));
    row.appendChild(cfgBtn);

    // Selector con los juegos de tus insignias que aún no están al nivel 5 o tienen cromos
    const select = el('select', 'sbt-calc-input sbt-asf-select');
    const defaultOpt = el('option', '', '🔍 Seleccionar juego para buscar cromos en Bots...');
    defaultOpt.value = '';
    select.appendChild(defaultOpt);

    // Ordenar insignias alfabéticamente para elegir rápido
    const uniqueGames = [];
    const seen = new Set();
    (badges || []).forEach(b => {
      if (b.appId && b.gameName && !seen.has(b.appId)) {
        seen.add(b.appId);
        uniqueGames.push(b);
      }
    });
    uniqueGames.sort((a, b) => a.gameName.localeCompare(b.gameName));

    uniqueGames.forEach(b => {
      const opt = el('option', '', `${b.gameName} (${b.cardsCollected}/${b.cardsTotal})`);
      opt.value = b.appId;
      select.appendChild(opt);
    });
    row.appendChild(select);

    // Botón para buscar en el índice de bots o escanear el siguiente lote de 5 bots
    const scanBtn = el('button', 'sbt-btn sbt-btn-primary', '🤖 Buscar en Bots STM');
    const resultsBox = el('div', 'sbt-dropdown');

    scanBtn.addEventListener('click', async () => {
      const appId = select.value;
      if (!appId) {
        alert('Selecciona primero un juego del desplegable.');
        return;
      }

      scanBtn.disabled = true;
      scanBtn.textContent = '⏳ Buscando (escaneando lote de bots)...';

      const res = await browser.runtime.sendMessage({
        action: "SBT_STM_SCAN_BOTS_FOR_APP",
        appId,
        maxBots: 5 // Escanea de 5 en 5 bots nuevos para evitar bloqueo 429 de Steam
      });

      scanBtn.disabled = false;
      scanBtn.textContent = '🤖 Buscar / Escanear +5 Bots';

      renderBotMatches(resultsBox, res);
    });
    row.appendChild(scanBtn);

    container.appendChild(row);
    container.appendChild(resultsBox);

    // Comprobar estado inicial de conexión con ASF
    updateAsfButtonState(cfgBtn);

    return container;
  }

  async function updateAsfButtonState(btn) {
    const stored = await browser.storage.local.get('sbt_asf_config');
    if (!stored.sbt_asf_config || !stored.sbt_asf_config.ipcUrl) {
      btn.textContent = '⚙️ Conectar ASF';
      return;
    }
    const res = await browser.runtime.sendMessage({ action: "SBT_ASF_TEST_AND_STATUS" });
    if (res && res.success) {
      btn.textContent = '🟢 ASF Conectado';
      btn.classList.add('sbt-btn-active');
    } else {
      btn.textContent = '🔴 ASF Offline (Config)';
    }
  }

  function renderBotMatches(container, res) {
    container.textContent = '';
    container.classList.add('sbt-open');

    const list = el('ul', 'sbt-dropdown-list');

    if (!res || !res.success) {
      list.appendChild(el('li', '', `⚠️ Error: ${res?.error || 'Fallo al consultar bots'}`));
      container.appendChild(list);
      return;
    }

    const headerLi = el('li', 'sbt-drop-info',
      `Bots indexados en tu caché privada: ${res.totalScannedBots} / ${res.totalAvailableBots}. (Pulsa de nuevo para indexar +5 bots más)`);
    list.appendChild(headerLi);

    if (!res.matches || res.matches.length === 0) {
      list.appendChild(el('li', '', 'Ninguno de los bots indexados hasta ahora tiene cromos de este juego. Pulsa "Escanear +5 Bots" para seguir buscando.'));
    } else {
      res.matches.forEach(m => {
        const li = el('li', '');
        li.appendChild(el('span', 'sbt-drop-name', `🤖 ${m.botName}: `));
        li.appendChild(el('span', 'sbt-drop-info', `${m.cards.join(', ')} — `));

        const link = el('a', 'sbt-booster-price-link', 'Enviar Oferta 1:1 ↗');
        link.href = m.tradeUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        li.appendChild(link);
        list.appendChild(li);
      });
    }

    container.appendChild(list);
  }

  async function openAsfConfigModal(statusBtn) {
    const stored = await browser.storage.local.get(['sbt_asf_config', 'sbt_bot_cards_index']);
    const cfg = stored.sbt_asf_config || { ipcUrl: 'http://127.0.0.1:1242', ipcPassword: '', botName: 'ASF' };

    const overlay = el('div', 'sbt-modal-overlay sbt-visible');
    const modal = el('div', 'sbt-modal');

    modal.appendChild(el('div', 'sbt-modal-title', '⚙️ Configurar ArchiSteamFarm (Local)'));
    modal.appendChild(el('div', 'sbt-modal-text', 'Los datos se guardan únicamente en el almacenamiento local de tu navegador.'));

    const urlLabel = el('div', 'sbt-calc-label', 'URL IPC de ASF:');
    const urlInput = el('input', 'sbt-calc-input');
    urlInput.style.width = '100%';
    urlInput.style.marginBottom = '8px';
    urlInput.placeholder = 'http://127.0.0.1:1242';
    urlInput.value = cfg.ipcUrl;

    const passLabel = el('div', 'sbt-calc-label', 'Contraseña IPC (opcional):');
    const passInput = el('input', 'sbt-calc-input');
    passInput.type = 'password';
    passInput.style.width = '100%';
    passInput.style.marginBottom = '12px';
    passInput.placeholder = 'Dejar vacío si no usas IPCPassword';
    passInput.value = cfg.ipcPassword;

    const clearCacheBtn = el('button', 'sbt-btn sbt-btn-cancel', '🗑️ Limpiar caché de Bots STM');
    clearCacheBtn.style.marginBottom = '12px';
    clearCacheBtn.addEventListener('click', async () => {
      await browser.storage.local.remove('sbt_bot_cards_index');
      clearCacheBtn.textContent = '✓ Caché de bots vaciada';
    });

    const actions = el('div', 'sbt-modal-actions');
    const cancelBtn = el('button', 'sbt-btn sbt-btn-cancel', 'Cancelar');
    cancelBtn.addEventListener('click', () => overlay.remove());

    const saveBtn = el('button', 'sbt-btn sbt-btn-craft', 'Guardar y Probar');
    saveBtn.addEventListener('click', async () => {
      await browser.storage.local.set({
        sbt_asf_config: {
          ipcUrl: urlInput.value.trim(),
          ipcPassword: passInput.value.trim(),
          botName: 'ASF'
        }
      });
      await updateAsfButtonState(statusBtn);
      overlay.remove();
    });

    actions.append(cancelBtn, saveBtn);
    modal.append(urlLabel, urlInput, passLabel, passInput, clearCacheBtn, actions);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
  }

  return {
    buildAsfRow
  };
})();