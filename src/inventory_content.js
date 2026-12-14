/**
 * Steam Badge Tools - Inventory Content Script
 *
 * Orchestrates inventory inspection, selection mode, shift-click range selection,
 * bridge communication, and launching the mass sell flow.
 * Tracks selected item snapshots across inventory tabs and keys prices by (appid, market_hash_name).
 */

(function SBT_InventoryContent() {
  'use strict';

  let _bridgeData = {
    sessionId: null,
    country: 'ES',
    language: 'spanish',
    walletInfo: { wallet_currency: 3 },
    activeInventory: null,
    items: []
  };

  const _itemDictByAssetId = new Map();
  const _selectedItemsMap = new Map(); // assetid -> item snapshot
  let _isSelectMode = false;
  let _lastClickedHolder = null;

  function requestBridgeData() {
    return new Promise((resolve) => {
      let timerId = null;
      const handler = (evt) => {
        window.removeEventListener('SBT_RECEIVE_INVENTORY_DATA', handler);
        if (timerId !== null) clearTimeout(timerId);
        let data = evt.detail;
        if (typeof data === 'string') {
          try {
            data = JSON.parse(data);
          } catch (e) {
            data = {};
          }
        }
        resolve(data || {});
      };
      window.addEventListener('SBT_RECEIVE_INVENTORY_DATA', handler);
      window.dispatchEvent(new CustomEvent('SBT_REQUEST_INVENTORY_DATA'));

      timerId = setTimeout(() => {
        window.removeEventListener('SBT_RECEIVE_INVENTORY_DATA', handler);
        resolve(_bridgeData);
      }, 2000);
    });
  }

  async function syncInventoryData() {
    const data = await requestBridgeData();
    if (data && Array.isArray(data.items)) {
      _bridgeData = data;
      data.items.forEach((item) => {
        _itemDictByAssetId.set(String(item.assetid), item);
        if (_selectedItemsMap.has(String(item.assetid))) {
          _selectedItemsMap.set(String(item.assetid), item);
        }
      });
    }
  }

  function extractAssetInfoFromElement(elem) {
    if (!elem) return null;
    let target = elem;
    if (!target.classList.contains('item')) {
      target = elem.querySelector('.item') || elem;
    }

    const idAttr = target.id || '';
    const m = idAttr.match(/(?:item)?([0-9]+)_([0-9]+)_([0-9]+)/);
    if (m) {
      return { appid: m[1], contextid: m[2], assetid: m[3] };
    }
    return null;
  }

  function getAllVisibleItemHolders() {
    const activeInvDiv = document.querySelector('.inventory_ctn:not([style*="display: none"])') || document.querySelector('#inventories');
    if (!activeInvDiv) return [];
    return Array.from(activeInvDiv.querySelectorAll('.itemHolder')).filter((h) => {
      return h.offsetParent !== null && h.querySelector('.item');
    });
  }

  function toggleItemSelection(holder, forceState = null) {
    const info = extractAssetInfoFromElement(holder);
    if (!info) return;

    const isSelected = _selectedItemsMap.has(info.assetid);
    const targetState = forceState !== null ? forceState : !isSelected;

    if (targetState) {
      const existingItem = _itemDictByAssetId.get(info.assetid);
      const itemSnapshot = existingItem || {
        assetid: info.assetid,
        appid: info.appid,
        contextid: info.contextid,
        amount: 1,
        name: 'Item ' + info.assetid,
        market_hash_name: '',
        marketable: true
      };
      _selectedItemsMap.set(info.assetid, itemSnapshot);
      holder.classList.add('sbt-item-selected');
      if (!existingItem) {
        syncInventoryData();
      }
    } else {
      _selectedItemsMap.delete(info.assetid);
      holder.classList.remove('sbt-item-selected');
    }

    SBT_InventoryUI.updateToolbarCount(_selectedItemsMap.size);
  }

  function handleInventoryClickCapture(e) {
    if (!_isSelectMode) return;
    const holder = e.target.closest('.itemHolder');
    if (!holder) return;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const allHolders = getAllVisibleItemHolders();
    const currentIndex = allHolders.indexOf(holder);

    if (e.shiftKey && _lastClickedHolder && currentIndex !== -1) {
      const lastIndex = allHolders.indexOf(_lastClickedHolder);
      if (lastIndex !== -1) {
        const start = Math.min(currentIndex, lastIndex);
        const end = Math.max(currentIndex, lastIndex);
        const clickedId = extractAssetInfoFromElement(holder)?.assetid;
        const shouldSelect = !clickedId || !_selectedItemsMap.has(clickedId);

        for (let i = start; i <= end; i++) {
          toggleItemSelection(allHolders[i], shouldSelect);
        }
        _lastClickedHolder = holder;
        return;
      }
    }

    toggleItemSelection(holder);
    _lastClickedHolder = holder;
  }

  function handleSelectAllMarketable() {
    syncInventoryData().then(() => {
      const holders = getAllVisibleItemHolders();
      holders.forEach((holder) => {
        const info = extractAssetInfoFromElement(holder);
        if (!info) return;
        const item = _itemDictByAssetId.get(info.assetid);
        if (item && item.marketable) {
          toggleItemSelection(holder, true);
        }
      });
    });
  }

  function handleDeselectAll() {
    _selectedItemsMap.clear();
    document.querySelectorAll('.sbt-item-selected').forEach((node) => {
      node.classList.remove('sbt-item-selected');
    });
    SBT_InventoryUI.updateToolbarCount(0);
  }

  function handleToggleSelectMode() {
    _isSelectMode = !_isSelectMode;
    const invContainer = document.querySelector('#inventories');
    if (invContainer) {
      if (_isSelectMode) {
        invContainer.classList.add('sbt-selection-mode-active');
      } else {
        invContainer.classList.remove('sbt-selection-mode-active');
      }
    }
    initToolbar();
  }

  async function handleOpenModal() {
    await syncInventoryData();
    if (_selectedItemsMap.size === 0) return;

    const selectedList = [];
    _selectedItemsMap.forEach((storedItem, assetid) => {
      const item = _itemDictByAssetId.get(assetid) || storedItem;
      if (!item || item.marketable === false || item.marketable === 0 || !item.market_hash_name) {
        return;
      }
      selectedList.push({ ...item });
    });

    if (selectedList.length === 0) {
      alert('None of the selected items are marketable.');
      return;
    }

    let modalAborted = false;

    const modalController = SBT_InventoryUI.showSellModal(
      selectedList,
      _bridgeData.walletInfo,
      {
        onClose: () => {
          modalAborted = true;
          SBT_PriceFetcher.abortFetching();
        },
        onConfirmSale: (activeRows, callbacks) => {
          modalAborted = true;
          SBT_PriceFetcher.abortFetching();
          executeMassSale(activeRows, callbacks);
        }
      }
    );

    const uniqueTargets = new Map();
    for (const item of selectedList) {
      const appid = String(item.appid || _bridgeData.activeInventory?.appid || '753');
      const key = appid + '_' + item.market_hash_name;
      if (!uniqueTargets.has(key)) {
        uniqueTargets.set(key, { appid, marketHashName: item.market_hash_name });
      }
    }

    const country = _bridgeData.country || _bridgeData.walletInfo?.wallet_country || 'ES';
    const currency = _bridgeData.walletInfo?.wallet_currency || SBT_Utils.inferCurrencyFromCountry(country);
    const language = _bridgeData.language || 'english';
    const targets = Array.from(uniqueTargets.values());

    (async () => {
      for (let i = 0; i < targets.length; i++) {
        if (modalAborted) break;
        const target = targets[i];

        const priceData = await SBT_PriceFetcher.fetchPrice(
          target.appid,
          target.marketHashName,
          currency,
          country,
          language
        );

        if (modalAborted) break;

        if (priceData && modalController) {
          modalController.setRowPriceData(target.appid, target.marketHashName, priceData);
        }

        if (priceData && priceData.status === 'rate_limited') {
          modalAborted = true;
          SBT_PriceFetcher.abortFetching();
          for (let j = i + 1; j < targets.length; j++) {
            const rem = targets[j];
            if (modalController) {
              modalController.setRowPriceData(rem.appid, rem.marketHashName, {
                status: 'rate_limited',
                lowestPriceCents: 0,
                medianPriceCents: 0
              });
            }
          }
          break;
        }
      }
    })();
  }

  async function executeMassSale(activeRows, callbacks) {
    const sessionId = _bridgeData.sessionId;
    if (!sessionId) {
      alert('Could not find a valid Steam Session ID.');
      return;
    }

    const itemsToSell = activeRows.map((r) => ({
      ...r.item,
      priceReceiveCents: r.priceReceiveCents,
      _rowState: r
    }));

    const batchRes = await SBT_InventorySeller.sellBatch(
      itemsToSell,
      sessionId,
      (current, total, item, res) => {
        callbacks.onProgress(current, total, item, res, item._rowState);
        if (res.success) {
          _selectedItemsMap.delete(String(item.assetid));
          const holder = document.querySelector('#item' + item.appid + '_' + item.contextid + '_' + item.assetid)?.closest('.itemHolder');
          if (holder) {
            holder.classList.remove('sbt-item-selected');
          }
        }
      }
    );

    SBT_InventoryUI.updateToolbarCount(_selectedItemsMap.size);
    callbacks.onComplete(batchRes);
  }

  function initToolbar() {
    const parent = document.querySelector('#inventory_pagecontrols') ||
                   document.querySelector('#inventories') ||
                   document.querySelector('.inventory_page_right');
    if (!parent) return;

    SBT_InventoryUI.renderToolbar(parent, {
      isSelectMode: _isSelectMode,
      selectedCount: _selectedItemsMap.size
    }, {
      onToggleSelectMode: handleToggleSelectMode,
      onSelectAllMarketable: handleSelectAllMarketable,
      onDeselectAll: handleDeselectAll,
      onOpenModal: handleOpenModal
    });
  }

  function setupCaptureListener() {
    const invWrapper = document.querySelector('#inventories') || document.body;
    invWrapper.addEventListener('click', handleInventoryClickCapture, true);
  }

  function init() {
    setupCaptureListener();
    initToolbar();
    syncInventoryData();

    const observer = new MutationObserver(() => {
      if (!document.querySelector('.sbt-inv-toolbar')) {
        initToolbar();
      }
      syncInventoryData();
    });

    const targetNode = document.querySelector('#inventories') || document.body;
    observer.observe(targetNode, { childList: true, subtree: false });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
