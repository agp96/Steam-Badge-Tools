/**
 * Steam Badge Tools - Inventory UI Components
 *
 * Manages the inventory toolbar and the mass selling modal.
 * Prevents premature selling while selected items are still loading market prices.
 */

const SBT_InventoryUI = (() => {
  'use strict';

  const el = SBT_Utils.el;
  let _toolbarEl = null;
  let _modalEl = null;

  function renderToolbar(container, state, callbacks) {
    if (_toolbarEl) _toolbarEl.remove();

    const bar = el('div', 'sbt-inv-toolbar');
    _toolbarEl = bar;

    const actions = el('div', 'sbt-inv-toolbar-actions');

    const btnToggle = el(
      'button',
      'sbt-btn ' + (state.isSelectMode ? 'sbt-btn-active' : ''),
      state.isSelectMode ? 'Quick Sell Mode (Active)' : 'Quick Sell / Select Mode'
    );
    btnToggle.addEventListener('click', (e) => {
      e.preventDefault();
      if (callbacks.onToggleSelectMode) callbacks.onToggleSelectMode();
    });
    actions.appendChild(btnToggle);

    const btnSelectAll = el('button', 'sbt-btn', 'Select Visible Marketable');
    btnSelectAll.addEventListener('click', (e) => {
      e.preventDefault();
      if (callbacks.onSelectAllMarketable) callbacks.onSelectAllMarketable();
    });
    actions.appendChild(btnSelectAll);

    const btnDeselect = el('button', 'sbt-btn sbt-btn-secondary', 'Deselect All');
    btnDeselect.addEventListener('click', (e) => {
      e.preventDefault();
      if (callbacks.onDeselectAll) callbacks.onDeselectAll();
    });
    actions.appendChild(btnDeselect);

    const count = state.selectedCount || 0;
    const btnPrepare = el(
      'button',
      'sbt-btn sbt-btn-primary ' + (count === 0 ? 'sbt-btn-disabled' : ''),
      'Prepare Sale (' + count + ' items)'
    );
    btnPrepare.disabled = count === 0;
    btnPrepare.addEventListener('click', (e) => {
      e.preventDefault();
      if (!btnPrepare.disabled && callbacks.onOpenModal) callbacks.onOpenModal();
    });
    actions.appendChild(btnPrepare);

    bar.appendChild(actions);

    if (container.firstChild) {
      container.insertBefore(bar, container.firstChild);
    } else {
      container.appendChild(bar);
    }

    return bar;
  }

  function updateToolbarCount(count) {
    if (!_toolbarEl) return;
    const prepareBtn = _toolbarEl.querySelector('.sbt-btn-primary');
    if (prepareBtn) {
      prepareBtn.textContent = 'Prepare Sale (' + count + ' items)';
      prepareBtn.disabled = count === 0;
      if (count === 0) {
        prepareBtn.classList.add('sbt-btn-disabled');
      } else {
        prepareBtn.classList.remove('sbt-btn-disabled');
      }
    }
  }

  function showSellModal(selectedItems, walletInfo, callbacks) {
    closeModal();

    const walletCurrency = (walletInfo && walletInfo.wallet_currency)
      || (walletInfo && walletInfo.wallet_country ? SBT_Utils.inferCurrencyFromCountry(walletInfo.wallet_country) : 3);
    const currencySymbol = SBT_Fees.getCurrencySymbol(walletCurrency);
    const defaultMinPrice = SBT_Fees.getMinBuyerPriceCents(null, walletInfo);

    function resolveEffectiveMarketCents(lowestCents, medianCents) {
      if (lowestCents > 0) return lowestCents;
      if (medianCents > 0) return medianCents;
      return 0;
    }

    function setRowSelection(state, included) {
      state.included = included;
      if (state.elements.chk) state.elements.chk.checked = included;
      if (state.elements.row) {
        state.elements.row.classList.toggle('sbt-row-excluded', !included);
      }
    }

    const overlay = el('div', 'sbt-modal-overlay sbt-visible');
    _modalEl = overlay;

    const modal = el('div', 'sbt-modal sbt-sell-modal');
    overlay.appendChild(modal);

    const header = el('div', 'sbt-modal-header');
    const headerTitle = el('div', 'sbt-modal-title', 'Prepare Inventory Mass Sale');
    const closeBtn = el('button', 'sbt-modal-close', 'X');
    closeBtn.addEventListener('click', () => {
      if (SBT_InventorySeller.isSelling()) {
        SBT_InventorySeller.abort();
      }
      closeModal();
      if (callbacks.onClose) callbacks.onClose();
    });
    header.appendChild(headerTitle);
    header.appendChild(closeBtn);
    modal.appendChild(header);

    const adjustBar = el('div', 'sbt-modal-adjust-bar');
    adjustBar.appendChild(el('span', 'sbt-adjust-label', 'Quick Adjust:'));

    const btnMatchPrice = el('button', 'sbt-btn sbt-btn-sm', 'Match Market Price');
    const btnQuickSell = el('button', 'sbt-btn sbt-btn-sm', 'Quick Undercut (-0.01)');
    const filterSeparator = el('span', 'sbt-adjust-separator', '|');
    const btnSelectOnlyMin = el(
      'button',
      'sbt-btn sbt-btn-sm',
      'Select only ' + SBT_Fees.formatCentsToCurrency(defaultMinPrice, currencySymbol)
    );
    const loadingStatusEl = el('span', 'sbt-adjust-label sbt-sell-loading-note', '');

    adjustBar.appendChild(btnMatchPrice);
    adjustBar.appendChild(btnQuickSell);
    adjustBar.appendChild(filterSeparator);
    adjustBar.appendChild(btnSelectOnlyMin);
    adjustBar.appendChild(loadingStatusEl);
    modal.appendChild(adjustBar);

    const progressContainer = el('div', 'sbt-progress-container sbt-hidden');
    const progressBar = el('div', 'sbt-progress-bar');
    const progressFill = el('div', 'sbt-progress-fill');
    progressBar.appendChild(progressFill);
    const progressText = el('div', 'sbt-progress-text', 'Ready to start...');
    progressContainer.appendChild(progressBar);
    progressContainer.appendChild(progressText);
    modal.appendChild(progressContainer);

    const tableContainer = el('div', 'sbt-modal-table-wrap');
    const table = el('table', 'sbt-modal-table');
    tableContainer.appendChild(table);

    const thead = el('thead');
    const headerRow = el('tr');

    const thCheck = el('th');
    thCheck.style.width = '32px';
    const masterChk = document.createElement('input');
    masterChk.type = 'checkbox';
    masterChk.id = 'sbt-select-all-modal';
    masterChk.checked = true;
    thCheck.appendChild(masterChk);
    headerRow.appendChild(thCheck);

    const thIcon = el('th', '', 'Item');
    thIcon.style.width = '48px';
    headerRow.appendChild(thIcon);
    headerRow.appendChild(el('th', '', 'Name'));

    const thMarket = el('th');
    thMarket.id = 'sbt-sort-market-price';
    thMarket.style.width = '140px';
    thMarket.style.cursor = 'pointer';
    thMarket.style.userSelect = 'none';
    thMarket.title = 'Click to sort by Market Price';
    thMarket.appendChild(document.createTextNode('Market Price '));
    const arrowSpan = el('span', 'sbt-sort-arrow', '\u21C5');
    thMarket.appendChild(arrowSpan);
    headerRow.appendChild(thMarket);

    const thBuyer = el('th', '', 'Buyer Pays');
    thBuyer.style.width = '120px';
    headerRow.appendChild(thBuyer);

    const thReceive = el('th', '', 'You Receive');
    thReceive.style.width = '110px';
    headerRow.appendChild(thReceive);

    const thStatus = el('th', '', 'Status');
    thStatus.style.width = '140px';
    headerRow.appendChild(thStatus);

    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = el('tbody');
    table.appendChild(tbody);
    modal.appendChild(tableContainer);

    let saleStarted = false;
    let saleDone = false;

    const rowStates = selectedItems.map((item) => {
      const cached = (typeof SBT_PriceFetcher !== 'undefined' && SBT_PriceFetcher.getCachedPrice)
        ? SBT_PriceFetcher.getCachedPrice(item.appid, item.market_hash_name)
        : null;

      const minBuyerCents = SBT_Fees.getMinBuyerPriceCents(item.publisher_fee, walletInfo);
      const lowestCents = cached?.lowestPriceCents || 0;
      const medianCents = cached?.medianPriceCents || 0;
      const initialBuyerPrice = cached
        ? Math.max(minBuyerCents, resolveEffectiveMarketCents(lowestCents, medianCents) || minBuyerCents)
        : 0;

      const feeInit = initialBuyerPrice > 0
        ? SBT_Fees.calculateFeeFromBuyerPrice(initialBuyerPrice, item.publisher_fee, walletInfo)
        : { receivedAmount: 0 };

      return {
        item,
        included: true,
        minBuyerCents,
        buyerPriceCents: initialBuyerPrice,
        priceReceiveCents: feeInit.receivedAmount,
        marketLowestCents: lowestCents,
        marketMedianCents: medianCents,
        priceLoaded: Boolean(cached),
        statusText: 'Pending',
        _userEdited: false,
        elements: {}
      };
    });

    rowStates.forEach((state) => {
      const tr = el('tr', 'sbt-item-row');
      state.elements.row = tr;

      const tdCheck = el('td');
      const chk = el('input');
      chk.type = 'checkbox';
      chk.checked = true;
      chk.addEventListener('change', () => {
        setRowSelection(state, chk.checked);
        updateSummary();
      });
      state.elements.chk = chk;
      tdCheck.appendChild(chk);
      tr.appendChild(tdCheck);

      const tdIcon = el('td');
      if (state.item.icon_url) {
        const img = el('img', 'sbt-item-thumb');
        img.src = state.item.icon_url;
        img.alt = state.item.name;
        tdIcon.appendChild(img);
      }
      tr.appendChild(tdIcon);

      const tdName = el('td', 'sbt-item-name-cell');
      const displayName = state.item.amount > 1
        ? state.item.name + ' (x' + state.item.amount + ', sells 1)'
        : state.item.name;
      const nameSpan = el('span', 'sbt-item-name', displayName);
      nameSpan.title = displayName;
      tdName.appendChild(nameSpan);
      tr.appendChild(tdName);

      let initialMarketText = 'Loading...';
      const initialEffective = resolveEffectiveMarketCents(state.marketLowestCents, state.marketMedianCents);

      if (state.priceLoaded && initialEffective > 0) {
        initialMarketText = SBT_Fees.formatCentsToCurrency(initialEffective, currencySymbol);
      }
      const tdMarket = el('td', 'sbt-market-cell', initialMarketText);
      state.elements.marketCell = tdMarket;
      tr.appendChild(tdMarket);

      const tdBuyer = el('td');
      const buyerInput = el('input', 'sbt-input-price');
      buyerInput.type = 'text';
      if (state.priceLoaded && state.buyerPriceCents > 0) {
        buyerInput.value = SBT_Fees.formatCentsToCurrency(state.buyerPriceCents, currencySymbol);
      } else {
        buyerInput.value = '';
        buyerInput.placeholder = 'Loading...';
      }
      buyerInput.addEventListener('change', () => {
        state._userEdited = true;
        state.priceLoaded = true;
        const parsedCents = SBT_Fees.parseSteamPriceToCents(buyerInput.value);
        const validCents = Math.max(state.minBuyerCents, parsedCents);
        state.buyerPriceCents = validCents;
        buyerInput.value = SBT_Fees.formatCentsToCurrency(validCents, currencySymbol);

        const feeRes = SBT_Fees.calculateFeeFromBuyerPrice(validCents, state.item.publisher_fee, walletInfo);
        state.priceReceiveCents = feeRes.receivedAmount;
        state.elements.netCell.textContent = SBT_Fees.formatCentsToCurrency(state.priceReceiveCents, currencySymbol);
        updateSummary();
      });
      state.elements.buyerInput = buyerInput;
      tdBuyer.appendChild(buyerInput);
      tr.appendChild(tdBuyer);

      const tdNet = el(
        'td',
        'sbt-net-cell',
        state.priceLoaded ? SBT_Fees.formatCentsToCurrency(state.priceReceiveCents, currencySymbol) : '...'
      );
      state.elements.netCell = tdNet;
      tr.appendChild(tdNet);

      const tdStatus = el('td', 'sbt-status-cell', state.statusText);
      state.elements.statusCell = tdStatus;
      tr.appendChild(tdStatus);

      tbody.appendChild(tr);
    });

    masterChk.addEventListener('change', () => {
      const val = masterChk.checked;
      rowStates.forEach((s) => setRowSelection(s, val));
      updateSummary();
    });

    const footer = el('div', 'sbt-modal-footer');
    const summary = el('div', 'sbt-modal-summary');
    const sumCount = el('span', 'sbt-summary-item', 'Total items: 0');
    const sumGross = el('span', 'sbt-summary-item', 'Total Buyer: 0.00');
    const sumNet = el('span', 'sbt-summary-item sbt-summary-highlight', 'Net Profit: 0.00');
    summary.appendChild(sumCount);
    summary.appendChild(sumGross);
    summary.appendChild(sumNet);
    footer.appendChild(summary);

    const actionButtons = el('div', 'sbt-modal-actions');
    const btnCancel = el('button', 'sbt-btn sbt-btn-secondary', 'Cancel');
    btnCancel.addEventListener('click', () => {
      if (SBT_InventorySeller.isSelling()) {
        SBT_InventorySeller.abort();
      }
      closeModal();
      if (callbacks.onClose) callbacks.onClose();
    });

    const btnConfirm = el('button', 'sbt-btn sbt-btn-green', 'Confirm and Sell Selected');
    btnConfirm.addEventListener('click', () => {
      if (saleDone) {
        closeModal();
        if (callbacks.onClose) callbacks.onClose();
        return;
      }

      const activeRows = rowStates.filter((s) => s.included);
      if (activeRows.length === 0) {
        alert('Please select at least one item to sell.');
        return;
      }

      if (activeRows.some((s) => !s.priceLoaded || s.buyerPriceCents < s.minBuyerCents)) {
        alert('Wait for included items to finish loading prices (or uncheck loading rows).');
        return;
      }

      saleStarted = true;
      btnConfirm.disabled = true;
      btnMatchPrice.disabled = true;
      btnQuickSell.disabled = true;
      btnSelectOnlyMin.disabled = true;
      masterChk.disabled = true;
      rowStates.forEach((s) => {
        s.elements.chk.disabled = true;
        s.elements.buyerInput.disabled = true;
      });
      progressContainer.classList.remove('sbt-hidden');

      if (callbacks.onConfirmSale) {
        callbacks.onConfirmSale(activeRows, {
          onProgress: (current, total, item, res, rowState) => {
            const pct = Math.round((current / total) * 100);
            progressFill.style.width = pct + '%';
            progressText.textContent = 'Selling ' + current + '/' + total + '... (' + pct + '%)';
            if (rowState && rowState.elements && rowState.elements.statusCell) {
              rowState.elements.statusCell.textContent = res.status;
              rowState.elements.statusCell.className = res.success
                ? 'sbt-status-cell sbt-status-success'
                : 'sbt-status-cell sbt-status-error';
            }
          },
          onComplete: (batchRes) => {
            progressFill.style.width = '100%';
            progressText.textContent = 'Done: ' + batchRes.succeeded + ' listed, ' + batchRes.failed + ' errors.';
            btnConfirm.textContent = 'Close';
            btnConfirm.disabled = false;
            saleDone = true;
          }
        });
      }
    });

    actionButtons.appendChild(btnCancel);
    actionButtons.appendChild(btnConfirm);
    footer.appendChild(actionButtons);
    modal.appendChild(footer);

    document.body.appendChild(overlay);

    function syncMasterCheckbox() {
      const includedCount = rowStates.filter((s) => s.included).length;
      masterChk.checked = rowStates.length > 0 && includedCount === rowStates.length;
      masterChk.indeterminate = includedCount > 0 && includedCount < rowStates.length;
    }

    function updateSummary() {
      syncMasterCheckbox();
      const active = rowStates.filter((s) => s.included);
      let grossCents = 0;
      let netCents = 0;

      active.forEach((s) => {
        if (s.buyerPriceCents > 0) {
          grossCents += s.buyerPriceCents;
          netCents += s.priceReceiveCents;
        }
      });

      const loadedCount = rowStates.filter((s) => s.priceLoaded).length;
      const pendingIncluded = active.filter((s) => !s.priceLoaded || s.buyerPriceCents < s.minBuyerCents).length;

      sumCount.textContent = 'Total items: ' + active.length;
      sumGross.textContent = 'Total Buyer: ' + SBT_Fees.formatCentsToCurrency(grossCents, currencySymbol);
      sumNet.textContent = 'Net Profit: ' + SBT_Fees.formatCentsToCurrency(netCents, currencySymbol);

      if (loadedCount < rowStates.length) {
        loadingStatusEl.textContent = 'Fetching prices (' + loadedCount + '/' + rowStates.length + ')...';
      } else {
        loadingStatusEl.textContent = '';
      }

      if (!saleStarted) {
        btnConfirm.disabled = active.length === 0 || pendingIncluded > 0;
        btnConfirm.textContent = pendingIncluded > 0
          ? 'Waiting for prices (' + (active.length - pendingIncluded) + '/' + active.length + ')...'
          : 'Confirm and Sell Selected';
      }
    }

    function getEffectiveMarketPrice(s) {
      return resolveEffectiveMarketCents(s.marketLowestCents, s.marketMedianCents) || s.buyerPriceCents;
    }

    btnSelectOnlyMin.addEventListener('click', () => {
      rowStates.forEach((s) => {
        const effective = getEffectiveMarketPrice(s);
        const isMin = s.priceLoaded && (effective === s.minBuyerCents || s.buyerPriceCents === s.minBuyerCents);
        setRowSelection(s, isMin);
      });
      updateSummary();
    });

    let sortDirection = 0;
    if (thMarket) {
      thMarket.addEventListener('click', () => {
        if (sortDirection === 0 || sortDirection === -1) {
          sortDirection = 1;
          arrowSpan.textContent = '\u25B2';
        } else {
          sortDirection = -1;
          arrowSpan.textContent = '\u25BC';
        }

        rowStates.sort((a, b) => (getEffectiveMarketPrice(a) - getEffectiveMarketPrice(b)) * sortDirection);
        rowStates.forEach((s) => {
          if (s.elements.row) tbody.appendChild(s.elements.row);
        });
      });
    }

    function applyGlobalPriceAdjustment(priceGetter) {
      rowStates.forEach((s) => {
        if (!s.included || !s.priceLoaded) return;
        const targetCents = priceGetter(s);
        if (targetCents && targetCents >= s.minBuyerCents) {
          s._userEdited = true;
          s.buyerPriceCents = targetCents;
          s.elements.buyerInput.value = SBT_Fees.formatCentsToCurrency(targetCents, currencySymbol);
          const feeRes = SBT_Fees.calculateFeeFromBuyerPrice(targetCents, s.item.publisher_fee, walletInfo);
          s.priceReceiveCents = feeRes.receivedAmount;
          s.elements.netCell.textContent = SBT_Fees.formatCentsToCurrency(s.priceReceiveCents, currencySymbol);
        }
      });
      updateSummary();
    }

    btnMatchPrice.addEventListener('click', () => {
      applyGlobalPriceAdjustment((s) => s.marketLowestCents || s.marketMedianCents || s.minBuyerCents);
    });

    btnQuickSell.addEventListener('click', () => {
      applyGlobalPriceAdjustment((s) => {
        const base = s.marketLowestCents || s.marketMedianCents || (s.minBuyerCents + 1);
        return Math.max(s.minBuyerCents, base - 1);
      });
    });

    updateSummary();

    return {
      rowStates,
      updateSummary,
      setRowPriceData: (appid, marketHashName, priceData) => {
        if (saleStarted) return;

        rowStates.forEach((s) => {
          if (String(s.item.appid) === String(appid) && s.item.market_hash_name === marketHashName) {
            const isValidLookup = priceData.status === 'ok' || priceData.status === 'no_listings';
            const lowest = isValidLookup ? (priceData.lowestPriceCents || 0) : 0;
            const median = isValidLookup ? (priceData.medianPriceCents || 0) : 0;
            const effective = resolveEffectiveMarketCents(lowest, median);

            s.marketLowestCents = lowest;
            s.marketMedianCents = median;

            let marketText;
            if (priceData.status === 'rate_limited') {
              marketText = 'Rate limit (Steam)';
            } else if (priceData.status === 'aborted') {
              marketText = 'Canceled';
            } else if (!isValidLookup) {
              marketText = 'Unavailable';
            } else if (effective > 0) {
              marketText = SBT_Fees.formatCentsToCurrency(effective, currencySymbol);
            } else {
              marketText = 'No active listings';
            }

            s.elements.marketCell.textContent = marketText;

            if (isValidLookup) {
              s.priceLoaded = true;
              if (!s._userEdited) {
                const defaultPrice = effective >= s.minBuyerCents ? effective : s.minBuyerCents;
                s.buyerPriceCents = defaultPrice;
                s.elements.buyerInput.value = SBT_Fees.formatCentsToCurrency(s.buyerPriceCents, currencySymbol);
                const feeRes = SBT_Fees.calculateFeeFromBuyerPrice(s.buyerPriceCents, s.item.publisher_fee, walletInfo);
                s.priceReceiveCents = feeRes.receivedAmount;
                s.elements.netCell.textContent = SBT_Fees.formatCentsToCurrency(s.priceReceiveCents, currencySymbol);
              }
            } else if (!s._userEdited) {
              s.priceLoaded = false;
              s.elements.buyerInput.placeholder = 'Enter price';
            }
          }
        });
        updateSummary();
      }
    };
  }

  function closeModal() {
    if (_modalEl) {
      _modalEl.remove();
      _modalEl = null;
    }
  }

  return {
    renderToolbar,
    updateToolbarCount,
    showSellModal,
    closeModal
  };
})();
