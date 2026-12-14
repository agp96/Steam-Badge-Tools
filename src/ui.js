/**
 * Steam Badge Tools — UI Renderer (Minimalist)
 * 
 * Compact panel above the badges list. No per-badge-row modifications.
 * Dropdowns are inline (not absolute) to stay within the panel bounds.
 * Supports in-place updates to preserve user input state.
 */

const SBT_UI = (() => {
  'use strict';

  const el = SBT_Utils.el;
  let _panelEl = null;
  let _modalOverlay = null;
  let _currentData = null;
  let _currentCallbacks = null;

  // ──────────────────────────────────────────────
  // Main Panel
  // ──────────────────────────────────────────────

  function renderHeaderStats(headerLeft, data) {
    while (headerLeft.children.length > 1) {
      headerLeft.removeChild(headerLeft.lastChild);
    }
    if (data.totalGames > 0) {
      headerLeft.appendChild(el('span', 'sbt-header-sep', '|'));
      headerLeft.appendChild(el('span', 'sbt-header-stat', data.totalGames + ' games'));
    }
    if (data.totalCraftedBadges > 0) {
      headerLeft.appendChild(el('span', 'sbt-header-sep', '|'));
      headerLeft.appendChild(el('span', 'sbt-header-stat', data.totalCraftedBadges + ' crafted'));
    }
    if (data.readyToCraft > 0) {
      headerLeft.appendChild(el('span', 'sbt-header-sep', '|'));
      headerLeft.appendChild(el('span', 'sbt-header-badge', data.readyToCraft + ' ready'));
    }
  }

  function restoreOpenDropdownState(oldStats, newStats, dropdownClass, toggleClass) {
    if (!oldStats || !oldStats.querySelector('.' + dropdownClass)?.classList.contains('sbt-open')) {
      return;
    }
    const d = newStats.querySelector('.' + dropdownClass);
    const t = newStats.querySelector('.' + toggleClass);
    if (d) d.classList.add('sbt-open');
    if (t) t.textContent = '\u25B4';
  }

  function attachStatDropdown(statEl, toggleClass, dropdownClass, items) {
    const toggle = el('button', 'sbt-inline-toggle ' + toggleClass, '\u25BE');
    statEl.appendChild(toggle);
    const dropdown = buildInlineDropdown(items);
    dropdown.classList.add(dropdownClass);
    toggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = dropdown.classList.toggle('sbt-open');
      toggle.textContent = open ? '\u25B4' : '\u25BE';
    });
    return dropdown;
  }

  function renderPanel(data, callbacks) {
    if (_panelEl) _panelEl.remove();

    _currentData = data;
    _currentCallbacks = callbacks;

    const panel = el('div', 'sbt-panel');
    panel.id = 'sbt-main-panel';

    // Header
    const header = el('div', 'sbt-header');
    const headerLeft = el('div', 'sbt-header-left');
    headerLeft.appendChild(el('span', 'sbt-header-title', 'Steam Badge Tools'));
    renderHeaderStats(headerLeft, data);
    header.appendChild(headerLeft);
    header.appendChild(el('span', 'sbt-collapse-icon', '\u25BC'));
    header.addEventListener('click', () => {
      panel.classList.toggle('sbt-collapsed');
      savePanelState(panel.classList.contains('sbt-collapsed'));
    });
    panel.appendChild(header);

    // Body
    const body = el('div', 'sbt-body');
    body.appendChild(buildStatsRow(data));
    body.appendChild(buildLevelCalc(data));
    body.appendChild(buildCraftRow(data, callbacks));
    if (typeof SBT_ASF !== 'undefined') {
      body.appendChild(SBT_ASF.buildAsfRow(data.allBadges || []));
    }
    panel.appendChild(body);

    // Insert right above .profile_xp_block
    const xpBlock = document.querySelector('.profile_xp_block');
    if (xpBlock) {
      xpBlock.parentNode.insertBefore(panel, xpBlock);
    } else {
      const fallback = document.querySelector('.badges_sheet, .profile_customization_area, .maincontent');
      if (fallback) fallback.insertBefore(panel, fallback.firstChild);
    }

    _panelEl = panel;
    restorePanelState(panel);
  }

  /**
   * Updates the panel in-place without destroying it.
   * Preserves user input (target level input), dropdown states, and collapse state.
   * Falls back to full renderPanel if panel doesn't exist.
   */
  function updatePanel(data, callbacks) {
    _currentData = data;
    _currentCallbacks = callbacks;

    if (!_panelEl || !_panelEl.parentNode) {
      renderPanel(data, callbacks);
      return;
    }

    // Update header stats
    const headerLeft = _panelEl.querySelector('.sbt-header-left');
    if (headerLeft) {
      renderHeaderStats(headerLeft, data);
    }

    // Update stats row — rebuild the stats container but preserve the body
    const body = _panelEl.querySelector('.sbt-body');
    if (body) {
      // Save target level input value
      const goalInput = _panelEl.querySelector('#sbt-level-goal-input');
      const savedGoalValue = goalInput ? goalInput.value : '';

      // Rebuild stats container while preserving open dropdown state
      const oldStats = body.querySelector('.sbt-stats-container');
      const newStats = buildStatsRow(data);
      restoreOpenDropdownState(oldStats, newStats, 'sbt-dropdown-ready', 'sbt-toggle-ready');
      restoreOpenDropdownState(oldStats, newStats, 'sbt-dropdown-booster', 'sbt-toggle-booster');
      if (oldStats) {
        body.replaceChild(newStats, oldStats);
      }

      // Restore target level input value and refresh goal calculation
      const newGoalInput = _panelEl.querySelector('#sbt-level-goal-input');
      if (newGoalInput) {
        newGoalInput.min = data.currentLevel + 1;
        newGoalInput.placeholder = '' + (data.currentLevel + 10);
        if (savedGoalValue) {
          newGoalInput.value = savedGoalValue;
        }
        if (typeof newGoalInput._recalculateGoal === 'function') {
          newGoalInput._recalculateGoal();
        }
      }

      // Update craft button count
      const craftBtn = _panelEl.querySelector('#sbt-craft-all-btn');
      if (craftBtn) {
        craftBtn.textContent = '\u2692\uFE0F Craft All (' + data.readyToCraft + ')';
        craftBtn.disabled = data.readyToCraft === 0;
      }

      // Update ASF game selector if badges were loaded
      if (typeof SBT_ASF !== 'undefined' && SBT_ASF.updateGames && data.allBadges && data.allBadges.length > 0) {
        SBT_ASF.updateGames(data.allBadges);
      }
    }
  }

  // ──────────────────────────────────────────────
  // Stats Row
  // ──────────────────────────────────────────────

  function buildStatsRow(data) {
    const container = el('div', 'sbt-stats-container');

    const row = el('div', 'sbt-stats-row');

    // XP stat
    const xpStat = el('div', 'sbt-stat');
    xpStat.appendChild(el('span', 'sbt-stat-val', '' + data.totalXP.toLocaleString()));
    xpStat.appendChild(el('span', 'sbt-stat-key', ' XP (Level ' + data.currentLevel + ')'));
    if (data.readyToCraft > 0 && data.levelsGained > 0) {
      xpStat.appendChild(el('span', 'sbt-stat-arrow', ' \u2192 Lvl ' + data.levelAfterCraft));
      xpStat.appendChild(el('span', 'sbt-stat-gain', ' (+' + data.levelsGained + ')'));
    }
    row.appendChild(xpStat);

    addDot(row);

    // Badges ready
    const readyStat = el('div', 'sbt-stat');
    const badgeCountText = data.loadingBadges ? '\u2026' : '' + data.readyToCraft;
    readyStat.appendChild(el('span', 'sbt-stat-val', badgeCountText));
    readyStat.appendChild(el('span', 'sbt-stat-key', data.loadingBadges ? ' loading pages\u2026' : ' badges ready'));
    if (data.readyToCraftList.length > 0) {
      readyStat._dropdown = attachStatDropdown(readyStat, 'sbt-toggle-ready', 'sbt-dropdown-ready', data.readyToCraftList);
    }
    row.appendChild(readyStat);

    addDot(row);

    // Booster eligible
    const boosterStat = el('div', 'sbt-stat');
    const boosterCount = data.isOwnProfile === false
      ? '\u2014'
      : (data.boosterEligible !== null ? data.boosterEligible : '\u2026');
    boosterStat.appendChild(el('span', 'sbt-stat-val', '' + boosterCount));
    boosterStat.appendChild(el('span', 'sbt-stat-key', ' booster eligible'));
    boosterStat.appendChild(el('span', 'sbt-stat-tag', '+' + data.dropBonus.bonusPercent + '% drop rate'));
    if (data.isOwnProfile !== false && data.boosterEligibleList.length > 0) {
      boosterStat._dropdown = attachStatDropdown(boosterStat, 'sbt-toggle-booster', 'sbt-dropdown-booster', data.boosterEligibleList);
    }
    row.appendChild(boosterStat);

    // XP mini bar
    if (data.totalXP > 0) {
      const progress = SBT_Calculator.levelProgress(data.totalXP);
      const xpRow = el('div', 'sbt-xp-row');
      const bar = el('div', 'sbt-xp-mini');
      const fill = el('div', 'sbt-xp-mini-fill');
      fill.style.width = Math.min(progress.progress * 100, 100) + '%';
      bar.appendChild(fill);
      xpRow.appendChild(bar);
      xpRow.appendChild(el('span', 'sbt-xp-mini-label',
        progress.currentXP + ' / ' + progress.neededXP + ' XP to next level'));
      row.appendChild(xpRow);
    }

    // Assemble
    if (!container.contains(row)) container.appendChild(row);

    if (readyStat._dropdown) container.appendChild(readyStat._dropdown);
    if (boosterStat._dropdown) container.appendChild(boosterStat._dropdown);

    return container;
  }

  function addDot(parent) {
    parent.appendChild(el('span', 'sbt-dot', '\u00B7'));
  }

  /**
   * Builds an inline dropdown list with sort controls.
   */
  function buildInlineDropdown(items) {
    const container = el('div', 'sbt-dropdown');

    const isSortable = items.length > 0 && typeof items[0] !== 'string';
    const isBadgeReady = isSortable && !!items[0].badgeCount;

    if (isSortable) {
      const sortBar = el('div', 'sbt-sort-bar');
      let currentSort = 'name';
      let ascending = true;

      const btnName = el('button', 'sbt-sort-btn sbt-sort-active', 'Name \u2191');
      const btnLevel = el('button', 'sbt-sort-btn', 'Level');
      const btnCards = isBadgeReady ? null : el('button', 'sbt-sort-btn', 'Cards');
      const allBtns = [btnName, btnLevel];
      if (btnCards) allBtns.push(btnCards);

      function setActive(activeBtn, label, asc) {
        allBtns.forEach(b => b.classList.remove('sbt-sort-active'));
        activeBtn.classList.add('sbt-sort-active');
        activeBtn.textContent = label + ' ' + (asc ? '\u2191' : '\u2193');
        if (activeBtn !== btnName) btnName.textContent = 'Name';
        if (activeBtn !== btnLevel) btnLevel.textContent = 'Level';
        if (btnCards && activeBtn !== btnCards) btnCards.textContent = 'Cards';
      }

      function sortAndRender(sortKey) {
        if (currentSort === sortKey) {
          ascending = !ascending;
        } else {
          currentSort = sortKey;
          ascending = sortKey === 'name';
        }

        const sorted = [...items].sort((a, b) => {
          let cmp = 0;
          if (sortKey === 'cards') {
            cmp = (a.cardsCollected || 0) - (b.cardsCollected || 0);
          } else if (sortKey === 'level') {
            cmp = (a.badgeLevel || 0) - (b.badgeLevel || 0);
          } else {
            cmp = (a.gameName || '').localeCompare(b.gameName || '');
          }
          return ascending ? cmp : -cmp;
        });

        renderList(sorted);
        if (sortKey === 'name') setActive(btnName, 'Name', ascending);
        else if (sortKey === 'level') setActive(btnLevel, 'Level', ascending);
        else if (sortKey === 'cards' && btnCards) setActive(btnCards, 'Cards', ascending);
      }

      btnName.addEventListener('click', (e) => { e.stopPropagation(); sortAndRender('name'); });
      btnLevel.addEventListener('click', (e) => { e.stopPropagation(); sortAndRender('level'); });
      if (btnCards) btnCards.addEventListener('click', (e) => { e.stopPropagation(); sortAndRender('cards'); });

      sortBar.appendChild(btnName);
      sortBar.appendChild(btnLevel);
      if (btnCards) sortBar.appendChild(btnCards);
      container.appendChild(sortBar);
    }

    const list = el('ul', 'sbt-dropdown-list');
    container.appendChild(list);

    function renderList(sortedItems) {
      // Clear list safely (no innerHTML)
      while (list.firstChild) {
        list.removeChild(list.firstChild);
      }
      sortedItems.forEach(item => {
        const li = document.createElement('li');
        if (typeof item === 'string') {
          li.textContent = item;
        } else if (item.gameName) {
          li.appendChild(el('span', 'sbt-drop-name', item.gameName));
          if (item.badgeCount) {
            let info = ' \u2014 ' + item.badgeCount + ' badge' + (item.badgeCount > 1 ? 's' : '') + ' ready';
            info += ' \u00B7 Lvl ' + item.badgeLevel + ' \u2192 Lvl ' + (item.nextLevel || item.badgeLevel + 1);
            li.appendChild(el('span', 'sbt-drop-info', info));
          } else {
            let info = ' \u2014 Lvl ' + item.badgeLevel;
            if (item.cardsTotal > 0) {
              info += ' \u00B7 ' + (item.cardsCollected || 0) + '/' + item.cardsTotal + ' cards';
            } else {
              info += ' \u00B7 ' + (item.cardsCollected || 0) + ' cards';
            }
            li.appendChild(el('span', 'sbt-drop-info', info));
          }
        }
        list.appendChild(li);
      });
    }

    renderList(items);
    return container;
  }

  // ──────────────────────────────────────────────
  // Level Goal Calculator
  // ──────────────────────────────────────────────

  function buildLevelCalc(data) {
    const row = el('div', 'sbt-calc-row');

    row.appendChild(el('span', 'sbt-calc-label', '\uD83C\uDFAF Target level'));

    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'sbt-calc-input';
    input.id = 'sbt-level-goal-input';
    input.min = data.currentLevel + 1;
    input.max = 99999;
    input.placeholder = '' + (data.currentLevel + 10);
    row.appendChild(input);

    const result = el('span', 'sbt-calc-result');
    result.id = 'sbt-level-goal-result';
    row.appendChild(result);

    function recalculateGoal() {
      const liveData = _currentData || data;
      const target = parseInt(input.value, 10);
      if (isNaN(target) || target <= liveData.currentLevel) {
        result.textContent = (!isNaN(target) && target <= liveData.currentLevel)
          ? 'Already there!' : '';
        return;
      }
      if (target > 99999) {
        result.textContent = 'Max target: 99999';
        return;
      }
      const calc = SBT_Calculator.badgesNeededFromTotalXP(liveData.totalXP, target);
      const bonus = SBT_Booster.compareBonusAtLevel(liveData.currentLevel, target);
      let text = '\u2192 ' + calc.badgesNeeded + ' badges (' + calc.xpNeeded.toLocaleString() + ' XP)';
      if (bonus.improvement > 0) {
        text += ' \u00B7 Booster +' + bonus.currentBonus + '% \u2192 +' + bonus.targetBonus + '%';
      }
      result.textContent = text;
    }
    input._recalculateGoal = recalculateGoal;

    let timer;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(recalculateGoal, 250);
    });

    return row;
  }

  // ──────────────────────────────────────────────
  // Craft Row
  // ──────────────────────────────────────────────

  function buildCraftRow(data, callbacks) {
    const row = el('div', 'sbt-craft-row');
    if (data.isOwnProfile === false) {
      row.style.display = 'none';
    }

    const btn = el('button', 'sbt-btn sbt-btn-craft', '\u2692\uFE0F Craft All (' + data.readyToCraft + ')');
    btn.id = 'sbt-craft-all-btn';
    btn.disabled = data.readyToCraft === 0;
    btn.addEventListener('click', () => {
      showConfirmModal(
        'Craft All Badges',
        'Craft ' + (_currentData ? _currentData.readyToCraft : data.readyToCraft) + ' badge(s)? (1.5s delay between each)',
        () => { if (_currentCallbacks && _currentCallbacks.onCraftAll) _currentCallbacks.onCraftAll(); }
      );
    });
    row.appendChild(btn);

    // Progress (hidden until crafting)
    const progress = el('div', 'sbt-craft-inline-progress');
    progress.id = 'sbt-craft-progress';
    const bar = el('div', 'sbt-craft-bar');
    const fill = el('div', 'sbt-craft-bar-fill');
    fill.id = 'sbt-craft-progress-fill';
    bar.appendChild(fill);
    progress.appendChild(bar);
    const status = el('span', 'sbt-craft-status');
    status.id = 'sbt-craft-status';
    progress.appendChild(status);
    const stopBtn = el('button', 'sbt-btn sbt-btn-stop', '\u2715');
    stopBtn.id = 'sbt-craft-abort-btn';
    stopBtn.title = 'Stop crafting';
    stopBtn.addEventListener('click', () => SBT_Crafter.abortCrafting());
    progress.appendChild(stopBtn);
    row.appendChild(progress);

    const log = el('div', 'sbt-craft-log');
    log.id = 'sbt-craft-progress-log';
    row.appendChild(log);

    return row;
  }

  // ──────────────────────────────────────────────
  // Craft Progress
  // ──────────────────────────────────────────────

  function updateCraftProgress(current, total, gameName, result) {
    const progressEl = document.getElementById('sbt-craft-progress');
    if (progressEl) progressEl.classList.add('sbt-active');

    const fillEl = document.getElementById('sbt-craft-progress-fill');
    if (fillEl) fillEl.style.width = ((current / total) * 100) + '%';

    const statusEl = document.getElementById('sbt-craft-status');
    if (statusEl) statusEl.textContent = current + '/' + total;

    const logEl = document.getElementById('sbt-craft-progress-log');
    if (logEl) {
      logEl.classList.add('sbt-active');
      const icon = result.success ? '\u2713' : '\u2717';
      const cls = result.success ? 'sbt-log-ok' : 'sbt-log-fail';
      const entry = el('div', cls, icon + ' ' + gameName);
      logEl.insertBefore(entry, logEl.firstChild);
    }

    const craftBtn = document.getElementById('sbt-craft-all-btn');
    if (craftBtn) craftBtn.disabled = true;
  }

  function showCraftComplete(results) {
    const statusEl = document.getElementById('sbt-craft-status');
    if (statusEl) statusEl.textContent = 'Done: \u2713' + results.succeeded + ' \u2717' + results.failed;

    const stopBtn = document.getElementById('sbt-craft-abort-btn');
    if (stopBtn) stopBtn.style.display = 'none';
  }

  // ──────────────────────────────────────────────
  // Modal
  // ──────────────────────────────────────────────

  function showConfirmModal(title, message, onConfirm) {
    if (_modalOverlay) _modalOverlay.remove();

    _modalOverlay = el('div', 'sbt-modal-overlay');
    const modal = el('div', 'sbt-modal');
    modal.appendChild(el('div', 'sbt-modal-title', title));
    modal.appendChild(el('div', 'sbt-modal-text', message));

    const actions = el('div', 'sbt-modal-actions');
    const cancelBtn = el('button', 'sbt-btn sbt-btn-cancel', 'Cancel');
    cancelBtn.addEventListener('click', () => closeModal());
    const confirmBtn = el('button', 'sbt-btn sbt-btn-craft', 'Confirm');
    confirmBtn.addEventListener('click', () => { closeModal(); onConfirm(); });
    actions.appendChild(cancelBtn);
    actions.appendChild(confirmBtn);
    modal.appendChild(actions);
    _modalOverlay.appendChild(modal);

    _modalOverlay.addEventListener('click', (e) => {
      if (e.target === _modalOverlay) closeModal();
    });

    document.body.appendChild(_modalOverlay);
    requestAnimationFrame(() => _modalOverlay.classList.add('sbt-visible'));
  }

  function closeModal() {
    if (_modalOverlay) {
      const overlayToRemove = _modalOverlay;
      _modalOverlay = null;
      overlayToRemove.classList.remove('sbt-visible');
      setTimeout(() => overlayToRemove.remove(), 200);
    }
  }

  // ──────────────────────────────────────────────
  // Panel State
  // ──────────────────────────────────────────────

  function savePanelState(collapsed) {
    try {
      if (typeof browser !== 'undefined' && browser.storage) {
        browser.storage.local.set({ sbtPanelCollapsed: collapsed });
      } else {
        localStorage.setItem('sbtPanelCollapsed', JSON.stringify(collapsed));
      }
    } catch (e) { /* ignore */ }
  }

  async function restorePanelState(panelEl) {
    try {
      let collapsed = false;
      if (typeof browser !== 'undefined' && browser.storage) {
        const result = await browser.storage.local.get('sbtPanelCollapsed');
        collapsed = result.sbtPanelCollapsed === true;
      } else {
        collapsed = JSON.parse(localStorage.getItem('sbtPanelCollapsed') || 'false');
      }
      if (collapsed) panelEl.classList.add('sbt-collapsed');
    } catch (e) { /* ignore */ }
  }

  return {
    renderPanel,
    updatePanel,
    updateCraftProgress,
    showCraftComplete
  };
})();
