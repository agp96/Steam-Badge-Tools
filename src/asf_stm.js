/**
 * Steam Badge Tools — ASF IPC Connector & STM Card Finder UI
 *
 * Inventory scanning runs here (content script on steamcommunity.com)
 * to benefit from first-party cookies (Firefox Total Cookie Protection).
 * Uses a 24h TTL per scanned bot, deduplicates bot entries, and paginates large bot inventories.
 */

const SBT_ASF = (() => {
  'use strict';

  const el = SBT_Utils.el;
  const BOT_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
  const BOT_REQUEST_DELAY_MS = 2500;
  const MAX_INVENTORY_PAGES_PER_BOT = 5;

  let _selectEl = null;
  let _resultsBoxEl = null;

  function buildAsfRow(badges) {
    const container = el('div', 'sbt-asf-container');
    const row = el('div', 'sbt-calc-row');

    const cfgBtn = el('button', 'sbt-btn sbt-btn-secondary', '⚙️ Connect ASF');
    cfgBtn.addEventListener('click', () => openAsfConfigModal(cfgBtn));
    row.appendChild(cfgBtn);

    const select = el('select', 'sbt-calc-input sbt-asf-select');
    _selectEl = select;
    populateSelect(select, badges);
    row.appendChild(select);

    const scanBtn = el('button', 'sbt-btn sbt-btn-primary', '🤖 Search / Scan +5 Bots');
    const resultsBox = el('div', 'sbt-dropdown');
    _resultsBoxEl = resultsBox;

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
          totalAvailableBots: 0,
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

    updateAsfButtonState(cfgBtn);

    return container;
  }

  function populateSelect(select, badges) {
    const previousValue = select.value;
    while (select.firstChild) select.removeChild(select.firstChild);

    const defaultOpt = el('option', '', '🔍 Select game to search cards in Bots...');
    defaultOpt.value = '';
    select.appendChild(defaultOpt);

    const uniqueGames = [];
    const seen = new Set();
    (badges || []).forEach((b) => {
      if (b.appId && b.gameName && !seen.has(b.appId)) {
        seen.add(b.appId);
        uniqueGames.push(b);
      }
    });
    uniqueGames.sort((a, b) => a.gameName.localeCompare(b.gameName));

    uniqueGames.forEach((b) => {
      const opt = el('option', '', `${b.gameName} (${b.cardsCollected}/${b.cardsTotal})`);
      opt.value = String(b.appId);
      select.appendChild(opt);
    });

    if (previousValue && Array.from(select.options).some((opt) => opt.value === previousValue)) {
      select.value = previousValue;
    }
  }

  function updateGames(badges) {
    if (_selectEl) {
      populateSelect(_selectEl, badges);
    }
  }

  function removeBotFromIndex(botIndex, steamId) {
    for (const [app, list] of Object.entries(botIndex.byAppId)) {
      const filtered = (list || []).filter((entry) => String(entry.steamId) !== String(steamId));
      if (filtered.length > 0) {
        botIndex.byAppId[app] = filtered;
      } else {
        delete botIndex.byAppId[app];
      }
    }
  }

  async function fetchBotCardInventory(steamId) {
    const cardsByApp = {};
    let startAssetId = null;
    let page = 0;

    while (page < MAX_INVENTORY_PAGES_PER_BOT) {
      page++;
      let invUrl = 'https://steamcommunity.com/inventory/' + steamId + '/753/6?l=english&count=500';
      if (startAssetId) {
        invUrl += '&start_assetid=' + encodeURIComponent(startAssetId);
      }

      const invResp = await fetch(invUrl, { credentials: 'include' });
      if (invResp.status === 429) {
        return { status: 'rate_limited', cardsByApp };
      }
      if (invResp.status === 403) {
        return { status: 'private', cardsByApp };
      }
      if (!invResp.ok) {
        return { status: 'error', cardsByApp };
      }

      const invData = await invResp.json().catch(() => null);
      if (!invData) {
        return { status: 'error', cardsByApp };
      }

      const descriptions = invData.descriptions || [];
      for (const desc of descriptions) {
        if (desc.tradable === 0) continue;

        const appTag = (desc.tags || []).find((t) => /^app_\d+$/.test(t.internal_name));
        const descAppId = desc.market_fee_app || (appTag ? appTag.internal_name.replace('app_', '') : null);
        if (!descAppId) continue;

        const isNormalCard = (desc.tags || []).some((t) => t.internal_name === 'item_class_2')
          && (desc.tags || []).some((t) => t.internal_name === 'cardborder_0');
        if (!isNormalCard) continue;

        if (!cardsByApp[descAppId]) cardsByApp[descAppId] = [];
        if (!cardsByApp[descAppId].includes(desc.name)) {
          cardsByApp[descAppId].push(desc.name);
        }
      }

      if (!invData.more_items || !invData.last_assetid) {
        break;
      }
      startAssetId = invData.last_assetid;
      await SBT_Utils.delay(500);
    }

    return { status: 'ok', cardsByApp };
  }

  async function scanStmBotsForApp(targetAppId, maxBotsToScan) {
    if (!targetAppId) return { success: false, error: 'Select a game (AppID)' };

    let botsList = [];
    try {
      const listRes = await browser.runtime.sendMessage({ action: 'SBT_STM_GET_BOTS_LIST' });
      if (!listRes || !listRes.success || !listRes.bots) {
        return { success: false, error: (listRes && listRes.error) || 'Failed to retrieve STM bot list' };
      }
      botsList = listRes.bots;
    } catch (e) {
      return { success: false, error: 'Error fetching bot list: ' + e.message };
    }

    const storedIndex = await browser.storage.local.get('sbt_bot_cards_index');
    const botIndex = storedIndex.sbt_bot_cards_index || { scannedBots: {}, byAppId: {} };
    const now = Date.now();

    const botsToScan = [];
    for (const bot of botsList) {
      const steamId = String(bot.SteamID || '');
      const scannedAt = botIndex.scannedBots[steamId] || 0;
      if (!/^\d+$/.test(steamId) || (scannedAt > 0 && now - scannedAt < BOT_CACHE_TTL_MS)) {
        continue;
      }
      botsToScan.push(bot);
      if (botsToScan.length >= maxBotsToScan) break;
    }

    let rateLimited = false;

    for (let i = 0; i < botsToScan.length; i++) {
      const bot = botsToScan[i];
      const steamId = String(bot.SteamID);

      try {
        const invResult = await fetchBotCardInventory(steamId);

        if (invResult.status === 'rate_limited') {
          rateLimited = true;
          break;
        }

        if (invResult.status === 'private') {
          removeBotFromIndex(botIndex, steamId);
          botIndex.scannedBots[steamId] = Date.now();
          continue;
        }

        if (invResult.status === 'ok') {
          removeBotFromIndex(botIndex, steamId);

          const partnerId = (BigInt(steamId) - BigInt('76561197960265728')).toString();
          const tradeUrl = 'https://steamcommunity.com/tradeoffer/new/?partner=' + partnerId + '&token=' + encodeURIComponent(bot.TradeOfferToken || '');

          for (const [app, cardNames] of Object.entries(invResult.cardsByApp)) {
            if (!botIndex.byAppId[app]) botIndex.byAppId[app] = [];
            botIndex.byAppId[app].push({
              botName: bot.Nickname || steamId,
              steamId,
              tradeUrl,
              cards: cardNames
            });
          }

          botIndex.scannedBots[steamId] = Date.now();
        }
      } catch (e) { /* continue with next bot */ }

      if (i < botsToScan.length - 1) {
        await SBT_Utils.delay(BOT_REQUEST_DELAY_MS);
      }
    }

    await browser.storage.local.set({ sbt_bot_cards_index: botIndex });

    const matches = [...(botIndex.byAppId[targetAppId] || [])];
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
      btn.title = 'Configure local ArchiSteamFarm IPC connection';
      btn.classList.remove('sbt-btn-active');
      return;
    }
    const res = await browser.runtime.sendMessage({ action: 'SBT_ASF_TEST_AND_STATUS' });
    if (res && res.success) {
      btn.textContent = '🟢 ASF Connected';
      btn.title = 'Connected to ASF IPC';
      btn.classList.add('sbt-btn-active');
    } else {
      btn.textContent = '🔴 ASF Offline (Config)';
      btn.title = (res && res.error) ? ('ASF error: ' + res.error) : 'Could not connect to ASF IPC';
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
      res.matches.forEach((m) => {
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

  function createModalField(labelText, type, placeholder, value, marginBottom = '8px') {
    const label = el('div', 'sbt-calc-label', labelText);
    const input = el('input', 'sbt-calc-input');
    if (type) input.type = type;
    input.style.width = '100%';
    input.style.marginBottom = marginBottom;
    input.placeholder = placeholder;
    input.value = value;
    return { label, input };
  }

  async function openAsfConfigModal(statusBtn) {
    if (document.querySelector('.sbt-asf-modal')) return;

    const stored = await browser.storage.local.get(['sbt_asf_config']);
    const cfg = stored.sbt_asf_config || { ipcUrl: 'http://127.0.0.1:1242', ipcPassword: '', botName: 'ASF' };

    const overlay = el('div', 'sbt-modal-overlay sbt-visible sbt-asf-modal');
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.remove();
    });

    const modal = el('div', 'sbt-modal');

    modal.appendChild(el('div', 'sbt-modal-title', '⚙️ Configure ArchiSteamFarm (Local)'));
    modal.appendChild(el('div', 'sbt-modal-text', 'Data is stored exclusively in your browser\'s local storage.'));

    const urlField = createModalField('ASF IPC URL:', '', 'http://127.0.0.1:1242', cfg.ipcUrl || '');
    const passField = createModalField('IPC Password (optional):', 'password', 'Leave empty if not using IPCPassword', cfg.ipcPassword || '');
    const botField = createModalField('ASF Bot Name:', '', 'ASF', cfg.botName || 'ASF', '12px');

    const clearCacheBtn = el('button', 'sbt-btn sbt-btn-cancel', '🗑️ Clear STM Bot Cache');
    clearCacheBtn.style.marginBottom = '12px';
    clearCacheBtn.addEventListener('click', async () => {
      await browser.storage.local.remove('sbt_bot_cards_index');
      clearCacheBtn.textContent = '✓ Bot cache cleared';
      if (_resultsBoxEl) {
        _resultsBoxEl.textContent = '';
        _resultsBoxEl.classList.remove('sbt-open');
      }
    });

    const actions = el('div', 'sbt-modal-actions');
    const cancelBtn = el('button', 'sbt-btn sbt-btn-cancel', 'Cancel');
    cancelBtn.addEventListener('click', () => overlay.remove());

    const saveBtn = el('button', 'sbt-btn sbt-btn-craft', 'Save & Test');
    saveBtn.addEventListener('click', async () => {
      await browser.storage.local.set({
        sbt_asf_config: {
          ipcUrl: urlField.input.value.trim(),
          ipcPassword: passField.input.value.trim(),
          botName: botField.input.value.trim() || 'ASF'
        }
      });
      await updateAsfButtonState(statusBtn);
      overlay.remove();
    });

    actions.append(cancelBtn, saveBtn);
    modal.append(
      urlField.label, urlField.input,
      passField.label, passField.input,
      botField.label, botField.input,
      clearCacheBtn, actions
    );
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
  }

  return {
    buildAsfRow,
    updateGames
  };
})();
