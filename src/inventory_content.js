/**
 * Steam Badge Tools - Inventory Content Script
 * 
 * Orchestrates inventory inspection, selection mode, shift-click range selection,
 * bridge communication, and launching the mass sell flow.
 * Queries prices ONLY on-demand when the user opens the "Prepare Sale" modal.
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

  let _itemDictByAssetId = new Map();
  let _selectedAssetIds = new Set();
  let _isSelectMode = false;
  let _lastClickedHolder = null;

  // -------------------------------------------------------------------------
  // Bridge Communication
  // -------------------------------------------------------------------------

  function requestBridgeData() {
    return new Promise((resolve) => {
      const handler = (evt) => {
        window.removeEventListener('SBT_RECEIVE_INVENTORY_DATA', handler);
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

      setTimeout(() => {
        window.removeEventListener('SBT_RECEIVE_INVENTORY_DATA', handler);
        resolve(_bridgeData);
      }, 2000);
    });
  }

  async function syncInventoryData() {
    const data = await requestBridgeData();
    if (data && data.items) {
      _bridgeData = data;
      _itemDictByAssetId.clear();
      data.items.forEach(item => {
        _itemDictByAssetId.set(String(item.assetid), item);
      });
    }
  }

  // -------------------------------------------------------------------------
  // DOM Inspection & Item Extraction
  // -------------------------------------------------------------------------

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
    // Note: target.rgItem is NOT available in the isolated (content script) world
    // due to Firefox Xray vision. Item data is obtained via the bridge instead.
    return null;
  }

  function getAllVisibleItemHolders() {
    const activeInvDiv = document.querySelector('.inventory_ctn:not([style*="display: none"])') || document.querySelector('#inventories');
    if (!activeInvDiv) return [];
    return Array.from(activeInvDiv.querySelectorAll('.itemHolder')).filter(h => {
      return h.offsetParent !== null && h.querySelector('.item');
    });
  }

  // -------------------------------------------------------------------------
  // Selection Handlers (with Shift+Click)
  // -------------------------------------------------------------------------

  function toggleItemSelection(holder, forceState = null) {
    const info = extractAssetInfoFromElement(holder);
    if (!info) return;

    const isSelected = _selectedAssetIds.has(info.assetid);
    const targetState = forceState !== null ? forceState : !isSelected;

    if (targetState) {
      _selectedAssetIds.add(info.assetid);
      holder.classList.add('sbt-item-selected');
    } else {
      _selectedAssetIds.delete(info.assetid);
      holder.classList.remove('sbt-item-selected');
    }

    SBT_InventoryUI.updateToolbarCount(_selectedAssetIds.size);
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
        const shouldSelect = !_selectedAssetIds.has(extractAssetInfoFromElement(holder)?.assetid);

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
      holders.forEach(holder => {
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
    _selectedAssetIds.clear();
    document.querySelectorAll('.sbt-item-selected').forEach(el => {
      el.classList.remove('sbt-item-selected');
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

  // -------------------------------------------------------------------------
  // Modal & Mass Selling Flow
  // -------------------------------------------------------------------------

  async function handleOpenModal() {
    await syncInventoryData();
    if (_selectedAssetIds.size === 0) return;

    // Filter: only include marketable items
    const selectedList = [];
    _selectedAssetIds.forEach(assetid => {
      const item = _itemDictByAssetId.get(assetid);
      if (item) {
        if (item.marketable === false || item.marketable === 0) return; // Skip non-marketable
        selectedList.push({ ...item });
      }
    });

    if (selectedList.length === 0) {
      alert('None of the selected items are marketable.');
      return;
    }

    // Local abort flag scoped to this modal instance (avoids race condition on rapid close/reopen)
    let modalAborted = false;

    const modalController = SBT_InventoryUI.showSellModal(
      selectedList,
      _bridgeData.walletInfo,
      {
        onClose: () => {
          // Abort any ongoing price fetches for this modal instance
          modalAborted = true;
          SBT_PriceFetcher.abortFetching();
        },
        onConfirmSale: (activeRows, callbacks) => {
          executeMassSale(activeRows, callbacks);
        }
      }
    );

    const uniqueNames = new Set(selectedList.map(i => i.market_hash_name).filter(Boolean));
    const currency = _bridgeData.walletInfo?.wallet_currency || 3;
    const country = _bridgeData.country || 'ES';

    // Query prices sequentially with strict rate-limiting (8s per unique item)
    (async () => {
      for (const marketHashName of uniqueNames) {
        // Check if modal was closed / fetch was aborted
        if (modalAborted) break;

        const sampleItem = selectedList.find(i => i.market_hash_name === marketHashName);
        const appid = sampleItem?.appid || _bridgeData.activeInventory?.appid || '753';
        const priceData = await SBT_PriceFetcher.fetchPrice(appid, marketHashName, currency, country);

        if (modalAborted) break;

        if (priceData && modalController) {
          modalController.setRowPriceData(marketHashName, priceData);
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

    const itemsToSell = activeRows.map(r => ({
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
          _selectedAssetIds.delete(item.assetid);
          const holder = document.querySelector('#item' + item.appid + '_' + item.contextid + '_' + item.assetid)?.closest('.itemHolder');
          if (holder) {
            holder.classList.remove('sbt-item-selected');
          }
        }
      }
    );

    SBT_InventoryUI.updateToolbarCount(_selectedAssetIds.size);
    callbacks.onComplete(batchRes);
  }

  // -------------------------------------------------------------------------
  // Initialization & Event Listeners
  // -------------------------------------------------------------------------

  function initToolbar() {
    const parent = document.querySelector('#inventory_pagecontrols') ||
                   document.querySelector('#inventories') ||
                   document.querySelector('.inventory_page_right');
    if (!parent) return;

    SBT_InventoryUI.renderToolbar(parent, {
      isSelectMode: _isSelectMode,
      selectedCount: _selectedAssetIds.size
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
