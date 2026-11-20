/**
 * Steam Badge Tools — ASF IPC Connector & STM Card Finder UI
 * Sin datos hardcodeados: toda la configuración se guarda en browser.storage.local
 *
 * Inventory scanning runs here (content script on steamcommunity.com)
 * to benefit from first-party cookies (Firefox Total Cookie Protection).
 * The background script only provides the bot list via SBT_STM_GET_BOTS_LIST.
 */

const SBT_ASF = (() => {
  'use strict';

  // Reference to the <select> element so updateGames can rebuild its options
  let _selectEl = null;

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

    // Button to configure connection to local ASF
    const cfgBtn = el('button', 'sbt-btn sbt-btn-secondary', '⚙️ Connect ASF');
    cfgBtn.addEventListener('click', () => openAsfConfigModal(cfgBtn));
    row.appendChild(cfgBtn);

    // Selector with games from your badges
    const select = el('select', 'sbt-calc-input sbt-asf-select');
    _selectEl = select;
    populateSelect(select, badges);
    row.appendChild(select);

    // Button to search in bot index or scan the next batch of 5 bots
    const scanBtn = el('button', 'sbt-btn sbt-btn-primary', '🤖 Search STM Bots');
    const resultsBox = el('div', 'sbt-dropdown');

    // On select change, instantly show cached results without new requests
    select.addEventListener('change', async () => {
      const appId = select.value;
      if (!appId) {
        resultsBox.textContent = '';
        resultsBox.classList.remove('sbt-open');
        return;
      }
      const storedIndex = await browser.storage.local.get('sbt_bot_cards_index');
      const botIndex = storedIndex.sbt_bot_cards_index || { scannedBots: {}, byAppId: {} };
      const cachedMatches = botIndex.byAppId[appId] || [];
      if (cachedMatches.length > 0) {
        renderBotMatches(resultsBox, {
          success: true,
          matches: cachedMatches,
          totalScannedBots: Object.keys(botIndex.scannedBots).length,
          totalAvailableBots: 0, // unknown until scan
          rateLimited: false,
          fromCache: true
        });
      } else {
        resultsBox.textContent = '';
        resultsBox.classList.remove('sbt-open');
      }
    });

    scanBtn.addEventListener('click', async () => {
      const appId = select.value;
      if (!appId) {
        alert('Please select a game from the dropdown first.');
        return;
      }

      scanBtn.disabled = true;
      scanBtn.textContent = '⏳ Searching (scanning bot batch)...';

      const res = await scanStmBotsForApp(appId, 5);

      scanBtn.disabled = false;
      scanBtn.textContent = '🤖 Search / Scan +5 Bots';

      renderBotMatches(resultsBox, res);
    });
    row.appendChild(scanBtn);

    container.appendChild(row);
    container.appendChild(resultsBox);

    // Comprobar estado inicial de conexión con ASF
    updateAsfButtonState(cfgBtn);

    return container;
  }

  /**
   * Populates the <select> with games from badges array
   */
  function populateSelect(select, badges) {
    // Preserve current selection if possible
    const previousValue = select.value;

    // Clear existing options
    while (select.firstChild) select.removeChild(select.firstChild);

    const defaultOpt = el('option', '', '🔍 Select game to search cards in Bots...');
    defaultOpt.value = '';
    select.appendChild(defaultOpt);

    // Sort badges alphabetically for quick selection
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

    // Restore previous selection if it still exists
    if (previousValue && select.querySelector('option[value="' + previousValue + '"]')) {
      select.value = previousValue;
    }
  }

  /**
   * Updates the <select> game list without destroying the ASF container.
   * Called by SBT_UI.updatePanel when allBadges changes.
   */
  function updateGames(badges) {
    if (_selectEl) {
      populateSelect(_selectEl, badges);
    }
  }

  /**
   * Scans STM bot inventories from the content script context (first-party cookies).
   * Requests the bot list from the background script, then fetches inventories directly.
   */
  async function scanStmBotsForApp(targetAppId, maxBotsToScan) {
    if (!targetAppId) return { success: false, error: 'Select a game (AppID)' };

    // 1. Get bot list from background script
    let botsList = [];
    try {
      // Try the new SBT_STM_GET_BOTS_LIST first
      const listRes = await browser.runtime.sendMessage({ action: 'SBT_STM_GET_BOTS_LIST' });
      if (listRes && listRes.success && listRes.bots) {
        botsList = listRes.bots;
      } else {
        // Fallback to the old SBT_STM_SCAN_BOTS_FOR_APP in background
        const res = await browser.runtime.sendMessage({
          action: 'SBT_STM_SCAN_BOTS_FOR_APP',
          appId: targetAppId,
          maxBots: maxBotsToScan
        });
        return res;
      }
    } catch (e) {
      return { success: false, error: 'Error fetching bot list: ' + e.message };
    }

    // 2. Read local index of already-scanned bot inventories
    const storedIndex = await browser.storage.local.get('sbt_bot_cards_index');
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
        const invResp = await fetch(invUrl, { credentials: 'include' });

        if (invResp.status === 429) {
          rateLimited = true;
          break;
        }

        if (invResp.status === 403) {
          botIndex.scannedBots[steamId] = Date.now();
          continue;
        }

        if (invResp.ok) {
          const invData = await invResp.json();
          const descriptions = invData.descriptions || [];

          const cardsByApp = {};
          for (const desc of descriptions) {
            if (desc.tradable === 0) continue;

            const appTag = (desc.tags || []).find(t => /^app_\d+$/.test(t.internal_name));
            const descAppId = desc.market_fee_app || (appTag ? appTag.internal_name.replace('app_', '') : null);
            if (!descAppId) continue;

            const isNormalCard = (desc.tags || []).some(t => t.internal_name === 'item_class_2') &&
                                 (desc.tags || []).some(t => t.internal_name === 'cardborder_0');
            if (!isNormalCard) continue;

            if (!cardsByApp[descAppId]) cardsByApp[descAppId] = [];
            if (!cardsByApp[descAppId].includes(desc.name)) {
              cardsByApp[descAppId].push(desc.name);
            }
          }

          const partnerId = (BigInt(steamId) - BigInt('76561197960265728')).toString();
          const tradeUrl = 'https://steamcommunity.com/tradeoffer/new/?partner=' + partnerId + '&token=' + encodeURIComponent(bot.TradeOfferToken || '');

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

  async function updateAsfButtonState(btn) {
    const stored = await browser.storage.local.get('sbt_asf_config');
    if (!stored.sbt_asf_config || !stored.sbt_asf_config.ipcUrl) {
      btn.textContent = '⚙️ Connect ASF';
      btn.classList.remove('sbt-btn-active');
      return;
    }
    const res = await browser.runtime.sendMessage({ action: "SBT_ASF_TEST_AND_STATUS" });
    if (res && res.success) {
      btn.textContent = '🟢 ASF Connected';
      btn.classList.add('sbt-btn-active');
    } else {
      btn.textContent = '🔴 ASF Offline (Config)';
      btn.classList.remove('sbt-btn-active');
    }
  }

  function renderBotMatches(container, res) {
    container.textContent = '';
    container.classList.add('sbt-open');

    const list = el('ul', 'sbt-dropdown-list');

    if (!res || !res.success) {
      list.appendChild(el('li', '', `⚠️ Error: ${res?.error || 'Failed to query bots'}`));
      container.appendChild(list);
      return;
    }

    if (res.rateLimited) {
      const rateLi = el('li', 'sbt-drop-info');
      rateLi.style.color = '#ff6b6b';
      rateLi.textContent = '⚠️ Steam rate limit reached. Please wait a few minutes before scanning more bots.';
      list.appendChild(rateLi);
    }

    const cacheNote = res.fromCache ? ' (cached results)' : '';
    const headerLi = el('li', 'sbt-drop-info',
      `Bots indexed in your private cache: ${res.totalScannedBots}${res.totalAvailableBots ? ' / ' + res.totalAvailableBots : ''}.${cacheNote} (Click again to index +5 more bots)`);
    list.appendChild(headerLi);

    if (!res.matches || res.matches.length === 0) {
      list.appendChild(el('li', '', 'None of the bots indexed so far have cards for this game. Click "Scan +5 Bots" to continue searching.'));
    } else {
      res.matches.forEach(m => {
        const li = el('li', '');
        li.appendChild(el('span', 'sbt-drop-name', `🤖 ${m.botName}: `));
        li.appendChild(el('span', 'sbt-drop-info', `${m.cards.join(', ')} — `));

        const link = el('a', 'sbt-booster-price-link', 'Send 1:1 Trade Offer ↗');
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
    if (document.querySelector('.sbt-asf-modal')) return;

    const stored = await browser.storage.local.get(['sbt_asf_config', 'sbt_bot_cards_index']);
    const cfg = stored.sbt_asf_config || { ipcUrl: 'http://127.0.0.1:1242', ipcPassword: '', botName: 'ASF' };

    const overlay = el('div', 'sbt-modal-overlay sbt-visible sbt-asf-modal');
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.remove();
    });

    const modal = el('div', 'sbt-modal');

    modal.appendChild(el('div', 'sbt-modal-title', '⚙️ Configure ArchiSteamFarm (Local)'));
    modal.appendChild(el('div', 'sbt-modal-text', 'Data is stored exclusively in your browser\'s local storage.'));

    const urlLabel = el('div', 'sbt-calc-label', 'ASF IPC URL:');
    const urlInput = el('input', 'sbt-calc-input');
    urlInput.style.width = '100%';
    urlInput.style.marginBottom = '8px';
    urlInput.placeholder = 'http://127.0.0.1:1242';
    urlInput.value = cfg.ipcUrl || '';

    const passLabel = el('div', 'sbt-calc-label', 'IPC Password (optional):');
    const passInput = el('input', 'sbt-calc-input');
    passInput.type = 'password';
    passInput.style.width = '100%';
    passInput.style.marginBottom = '8px';
    passInput.placeholder = 'Leave empty if not using IPCPassword';
    passInput.value = cfg.ipcPassword || '';

    const botLabel = el('div', 'sbt-calc-label', 'ASF Bot Name:');
    const botInput = el('input', 'sbt-calc-input');
    botInput.style.width = '100%';
    botInput.style.marginBottom = '12px';
    botInput.placeholder = 'ASF';
    botInput.value = cfg.botName || 'ASF';

    const clearCacheBtn = el('button', 'sbt-btn sbt-btn-cancel', '🗑️ Clear STM Bot Cache');
    clearCacheBtn.style.marginBottom = '12px';
    clearCacheBtn.addEventListener('click', async () => {
      await browser.storage.local.remove('sbt_bot_cards_index');
      clearCacheBtn.textContent = '✓ Bot cache cleared';
    });

    const actions = el('div', 'sbt-modal-actions');
    const cancelBtn = el('button', 'sbt-btn sbt-btn-cancel', 'Cancel');
    cancelBtn.addEventListener('click', () => overlay.remove());

    const saveBtn = el('button', 'sbt-btn sbt-btn-craft', 'Save & Test');
    saveBtn.addEventListener('click', async () => {
      await browser.storage.local.set({
        sbt_asf_config: {
          ipcUrl: urlInput.value.trim(),
          ipcPassword: passInput.value.trim(),
          botName: botInput.value.trim() || 'ASF'
        }
      });
      await updateAsfButtonState(statusBtn);
      overlay.remove();
    });

    actions.append(cancelBtn, saveBtn);
    modal.append(urlLabel, urlInput, passLabel, passInput, botLabel, botInput, clearCacheBtn, actions);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
  }

  return {
    buildAsfRow,
    updateGames
  };
})();
