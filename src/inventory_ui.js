/**
 * Steam Badge Tools - Inventory UI Components (English)
 * 
 * Manages the inventory toolbar and the mass selling modal.
 */

const SBT_InventoryUI = (() => {
  'use strict';

  let _toolbarEl = null;
  let _modalEl = null;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  // Toolbar
  function renderToolbar(container, state, callbacks) {
    if (_toolbarEl) _toolbarEl.remove();

    const bar = el('div', 'sbt-inv-toolbar');
    _toolbarEl = bar;

    // Actions container
    const actions = el('div', 'sbt-inv-toolbar-actions');

    // Button: Toggle selection mode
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

    // Button: Select all marketable visible
    const btnSelectAll = el('button', 'sbt-btn', 'Select Visible Marketable');
    btnSelectAll.addEventListener('click', (e) => {
      e.preventDefault();
      if (callbacks.onSelectAllMarketable) callbacks.onSelectAllMarketable();
    });
    actions.appendChild(btnSelectAll);

    // Button: Deselect all
    const btnDeselect = el('button', 'sbt-btn sbt-btn-secondary', 'Deselect All');
    btnDeselect.addEventListener('click', (e) => {
      e.preventDefault();
      if (callbacks.onDeselectAll) callbacks.onDeselectAll();
    });
    actions.appendChild(btnDeselect);

    // Button: Prepare sale (opens modal)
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

  // Sell Modal
  function showSellModal(selectedItems, walletInfo, callbacks) {
    closeModal();

    // Derive currency symbol from wallet info
    const currencySymbol = SBT_Fees.getCurrencySymbol(
      walletInfo && walletInfo.wallet_currency ? walletInfo.wallet_currency : 3
    );

    const overlay = el('div', 'sbt-modal-overlay sbt-visible');
    _modalEl = overlay;

    const modal = el('div', 'sbt-modal sbt-sell-modal');
    overlay.appendChild(modal);

    // Modal Header
    const header = el('div', 'sbt-modal-header');
    const headerTitle = el('div', 'sbt-modal-title', 'Prepare Inventory Mass Sale');
    const closeBtn = el('button', 'sbt-modal-close', 'X');
    closeBtn.addEventListener('click', () => {
      closeModal();
      if (callbacks.onClose) callbacks.onClose();
    });
    header.appendChild(headerTitle);
    header.appendChild(closeBtn);
    modal.appendChild(header);

    // Quick Adjust Bar
    const adjustBar = el('div', 'sbt-modal-adjust-bar');
    const adjustLabel = el('span', 'sbt-adjust-label', 'Quick Adjust:');
    adjustBar.appendChild(adjustLabel);

    const btnMatchPrice = el('button', 'sbt-btn sbt-btn-sm', 'Match Market Price');
    const btnQuickSell = el('button', 'sbt-btn sbt-btn-sm', 'Quick Undercut (-0.01)');

    adjustBar.appendChild(btnMatchPrice);
    adjustBar.appendChild(btnQuickSell);

    // Separator and Filter button: Select only items whose market price is 0,03 €
    const filterSeparator = el('span', 'sbt-adjust-separator', '|');
    const btnSelectOnly003 = el('button', 'sbt-btn sbt-btn-sm', 'Select only 0,03 ' + currencySymbol);
    adjustBar.appendChild(filterSeparator);
    adjustBar.appendChild(btnSelectOnly003);

    modal.appendChild(adjustBar);

    // Progress Bar Area
    const progressContainer = el('div', 'sbt-progress-container sbt-hidden');
    const progressBar = el('div', 'sbt-progress-bar');
    const progressFill = el('div', 'sbt-progress-fill');
    progressBar.appendChild(progressFill);
    const progressText = el('div', 'sbt-progress-text', 'Ready to start...');
    progressContainer.appendChild(progressBar);
    progressContainer.appendChild(progressText);
    modal.appendChild(progressContainer);

    // Items Table Container
    const tableContainer = el('div', 'sbt-modal-table-wrap');
    const table = el('table', 'sbt-modal-table');
    tableContainer.appendChild(table);

    // Table Header — built with safe DOM (no innerHTML)
    const thead = el('thead');
    const headerRow = el('tr');

    // Column: Checkbox
    const thCheck = el('th');
    thCheck.style.width = '32px';
    const masterChk = document.createElement('input');
    masterChk.type = 'checkbox';
    masterChk.id = 'sbt-select-all-modal';
    masterChk.checked = true;
    thCheck.appendChild(masterChk);
    headerRow.appendChild(thCheck);

    // Column: Item icon
    const thIcon = el('th', '', 'Item');
    thIcon.style.width = '48px';
    headerRow.appendChild(thIcon);

    // Column: Name
    headerRow.appendChild(el('th', '', 'Name'));

    // Column: Market Price (sortable)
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

    // Column: Buyer Pays
    const thBuyer = el('th', '', 'Buyer Pays');
    thBuyer.style.width = '120px';
    headerRow.appendChild(thBuyer);

    // Column: You Receive
    const thReceive = el('th', '', 'You Receive');
    thReceive.style.width = '110px';
    headerRow.appendChild(thReceive);

    // Column: Status
    const thStatus = el('th', '', 'Status');
    thStatus.style.width = '140px';
    headerRow.appendChild(thStatus);

    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = el('tbody');
    table.appendChild(tbody);
    modal.appendChild(tableContainer);

    // Sale state flags
    let saleDone = false;

    // Model state per row
    const rowStates = selectedItems.map(item => {
      const cached = (typeof SBT_PriceFetcher !== 'undefined' && SBT_PriceFetcher.getCachedPrice)
        ? SBT_PriceFetcher.getCachedPrice(item.appid, item.market_hash_name)
        : null;

      const lowestCents = cached?.lowestPriceCents || 0;
      const medianCents = cached?.medianPriceCents || 0;
      // Default price to median price (fallback to lowest or minimum 3 cents)
      const initialBuyerPrice = (medianCents > 0)
        ? medianCents
        : (lowestCents > 0 ? lowestCents : 3);

      const feeInit = SBT_Fees.calculateFeeFromBuyerPrice(initialBuyerPrice, item.publisher_fee, walletInfo);
      return {
        item,
        included: true,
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
        state.included = chk.checked;
        if (state.included) {
          tr.classList.remove('sbt-row-excluded');
        } else {
          tr.classList.add('sbt-row-excluded');
        }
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
      const nameSpan = el('span', 'sbt-item-name', state.item.name);
      tdName.appendChild(nameSpan);
      tr.appendChild(tdName);

      let initialMarketText = 'Loading...';
      const initialMedian = (state.marketMedianCents > 0)
        ? state.marketMedianCents
        : (state.marketLowestCents > 0 ? state.marketLowestCents : 0);

      if (state.priceLoaded && initialMedian > 0) {
        initialMarketText = SBT_Fees.formatCentsToCurrency(initialMedian, currencySymbol);
      }
      const tdMarket = el('td', 'sbt-market-cell', initialMarketText);
      state.elements.marketCell = tdMarket;
      tr.appendChild(tdMarket);

      const tdBuyer = el('td');
      const buyerInput = el('input', 'sbt-input-price');
      buyerInput.type = 'text';
      buyerInput.value = SBT_Fees.formatCentsToCurrency(state.buyerPriceCents, currencySymbol);
      buyerInput.addEventListener('change', () => {
        state._userEdited = true;
        const parsedCents = SBT_Fees.parseSteamPriceToCents(buyerInput.value);
        const validCents = Math.max(3, parsedCents);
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

      const tdNet = el('td', 'sbt-net-cell', SBT_Fees.formatCentsToCurrency(state.priceReceiveCents, currencySymbol));
      state.elements.netCell = tdNet;
      tr.appendChild(tdNet);

      const tdStatus = el('td', 'sbt-status-cell', state.statusText);
      state.elements.statusCell = tdStatus;
      tr.appendChild(tdStatus);

      tbody.appendChild(tr);
    });

    masterChk.addEventListener('change', () => {
      const val = masterChk.checked;
      rowStates.forEach(s => {
        s.included = val;
        s.elements.chk.checked = val;
        if (val) {
          s.elements.row.classList.remove('sbt-row-excluded');
        } else {
          s.elements.row.classList.add('sbt-row-excluded');
        }
      });
      updateSummary();
    });

    // Summary Footer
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
      // If sale is done, clicking closes the modal
      if (saleDone) {
        closeModal();
        if (callbacks.onClose) callbacks.onClose();
        return;
      }

      const activeRows = rowStates.filter(s => s.included);
      if (activeRows.length === 0) {
        alert('Please select at least one item to sell.');
        return;
      }

      // Disable all interactive controls during sale
      btnConfirm.disabled = true;
      btnMatchPrice.disabled = true;
      btnQuickSell.disabled = true;
      btnSelectOnly003.disabled = true;
      masterChk.disabled = true;
      rowStates.forEach(s => {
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
              if (res.success) {
                rowState.elements.statusCell.className = 'sbt-status-cell sbt-status-success';
              } else {
                rowState.elements.statusCell.className = 'sbt-status-cell sbt-status-error';
              }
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

    function updateSummary() {
      const active = rowStates.filter(s => s.included);
      let grossCents = 0;
      let netCents = 0;

      active.forEach(s => {
        grossCents += s.buyerPriceCents;
        netCents += s.priceReceiveCents;
      });

      sumCount.textContent = 'Total items: ' + active.length;
      sumGross.textContent = 'Total Buyer: ' + SBT_Fees.formatCentsToCurrency(grossCents, currencySymbol);
      sumNet.textContent = 'Net Profit: ' + SBT_Fees.formatCentsToCurrency(netCents, currencySymbol);
    }

    // Helper: get effective market price (median-first, then lowest, then buyerPrice)
    function getEffectiveMarketPrice(s) {
      if (s.marketMedianCents > 0) return s.marketMedianCents;
      if (s.marketLowestCents > 0) return s.marketLowestCents;
      return s.buyerPriceCents;
    }

    // Filter button: Select only items with 0,03 (3 cents)
    btnSelectOnly003.addEventListener('click', () => {
      rowStates.forEach(s => {
        const effective = getEffectiveMarketPrice(s);
        const is003 = (effective === 3 || s.buyerPriceCents === 3);
        s.included = is003;
        if (s.elements.chk) s.elements.chk.checked = is003;
        if (s.elements.row) {
          if (is003) {
            s.elements.row.classList.remove('sbt-row-excluded');
          } else {
            s.elements.row.classList.add('sbt-row-excluded');
          }
        }
      });
      updateSummary();
    });

    // Sorting by Market Price (unified: median-first)
    let sortDirection = 0; // 0: none, 1: asc, -1: desc

    if (thMarket) {
      thMarket.addEventListener('click', () => {
        if (sortDirection === 0 || sortDirection === -1) {
          sortDirection = 1; // Ascending
          arrowSpan.textContent = '\u25B2';
        } else {
          sortDirection = -1; // Descending
          arrowSpan.textContent = '\u25BC';
        }

        rowStates.sort((a, b) => {
          const priceA = getEffectiveMarketPrice(a);
          const priceB = getEffectiveMarketPrice(b);
          return (priceA - priceB) * sortDirection;
        });

        // Re-append rows in sorted order
        rowStates.forEach(s => {
          if (s.elements.row) {
            tbody.appendChild(s.elements.row);
          }
        });
      });
    }

    function applyGlobalPriceAdjustment(priceGetter) {
      rowStates.forEach(s => {
        if (!s.included) return;
        const targetCents = priceGetter(s);
        if (targetCents && targetCents >= 3) {
          s.buyerPriceCents = targetCents;
          s.elements.buyerInput.value = SBT_Fees.formatCentsToCurrency(targetCents, currencySymbol);
          const feeRes = SBT_Fees.calculateFeeFromBuyerPrice(targetCents, s.item.publisher_fee, walletInfo);
          s.priceReceiveCents = feeRes.receivedAmount;
          s.elements.netCell.textContent = SBT_Fees.formatCentsToCurrency(s.priceReceiveCents, currencySymbol);
        }
      });
      updateSummary();
    }

    // Match Market Price: median-first
    btnMatchPrice.addEventListener('click', () => {
      applyGlobalPriceAdjustment(s => s.marketMedianCents || s.marketLowestCents || 3);
    });

    // Quick Undercut: median-first minus 1
    btnQuickSell.addEventListener('click', () => {
      applyGlobalPriceAdjustment(s => {
        const base = s.marketMedianCents || s.marketLowestCents || 4;
        return Math.max(3, base - 1);
      });
    });

    updateSummary();

    return {
      rowStates,
      updateSummary,
      setRowPriceData: (marketHashName, priceData) => {
        rowStates.forEach(s => {
          if (s.item.market_hash_name === marketHashName) {
            s.marketLowestCents = priceData.lowestPriceCents;
            s.marketMedianCents = priceData.medianPriceCents;
            s.priceLoaded = true;

            let marketText = '-';
            const effectiveMedian = (priceData.medianPriceCents > 0)
              ? priceData.medianPriceCents
              : (priceData.lowestPriceCents > 0 ? priceData.lowestPriceCents : 0);

            if (priceData.status === 'rate_limited') {
              marketText = 'Rate limit (Steam)';
            } else if (effectiveMedian > 0) {
              marketText = SBT_Fees.formatCentsToCurrency(effectiveMedian, currencySymbol);
            } else {
              marketText = 'No active listings';
            }

            s.elements.marketCell.textContent = marketText;

            // Skip updating buyer price if user has manually edited it
            if (!s._userEdited) {
              const defaultPrice = (priceData.medianPriceCents > 0)
                ? priceData.medianPriceCents
                : (priceData.lowestPriceCents > 0 ? priceData.lowestPriceCents : 0);

              if (defaultPrice >= 3) {
                s.buyerPriceCents = defaultPrice;
                s.elements.buyerInput.value = SBT_Fees.formatCentsToCurrency(s.buyerPriceCents, currencySymbol);
                const feeRes = SBT_Fees.calculateFeeFromBuyerPrice(s.buyerPriceCents, s.item.publisher_fee, walletInfo);
                s.priceReceiveCents = feeRes.receivedAmount;
                s.elements.netCell.textContent = SBT_Fees.formatCentsToCurrency(s.priceReceiveCents, currencySymbol);
              }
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
