/**
 * Steam Badge Tools — UI Renderer (Minimalist)
 * 
 * Compact panel above the badges list. No per-badge-row modifications.
 * All info in a single, dense layout without redundancy.
 */

const SBT_UI = (() => {
  'use strict';

  let _panelEl = null;
  let _modalOverlay = null;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // ──────────────────────────────────────────────
  // Main Panel
  // ──────────────────────────────────────────────

  function renderPanel(data, callbacks) {
    if (_panelEl) _panelEl.remove();

    const panel = el('div', 'sbt-panel');
    panel.id = 'sbt-main-panel';

    // --- Header (clickable to collapse) ---
    const header = el('div', 'sbt-header');
    const headerLeft = el('div', 'sbt-header-left');
    headerLeft.appendChild(el('span', 'sbt-header-title', '🛠️ Steam Badge Tools'));
    if (data.readyToCraft > 0) {
      headerLeft.appendChild(el('span', 'sbt-header-badge', `${data.readyToCraft} ready`));
    }
    header.appendChild(headerLeft);
    header.appendChild(el('span', 'sbt-collapse-icon', '▼'));
    header.addEventListener('click', () => {
      panel.classList.toggle('sbt-collapsed');
      savePanelState(panel.classList.contains('sbt-collapsed'));
    });
    panel.appendChild(header);

    // --- Body ---
    const body = el('div', 'sbt-body');

    // Row 1: Key stats in a compact inline layout
    body.appendChild(buildStatsRow(data));

    // Row 2: Level goal calculator (inline)
    body.appendChild(buildLevelCalc(data));

    // Row 3: Craft button + progress
    body.appendChild(buildCraftRow(data, callbacks));

    panel.appendChild(body);

    // Insert into page
    const anchor = document.querySelector('.badges_sheet, .profile_customization_area, .maincontent');
    if (anchor) {
      anchor.parentNode.insertBefore(panel, anchor);
    } else {
      const main = document.querySelector('.responsive_page_template_content, .pagecontent');
      if (main) main.insertBefore(panel, main.firstChild);
    }

    _panelEl = panel;
    restorePanelState(panel);
  }

  // ──────────────────────────────────────────────
  // Stats Row — single compact line with all key numbers
  // ──────────────────────────────────────────────

  function buildStatsRow(data) {
    const row = el('div', 'sbt-stats-row');

    // Level: current → after craft
    const levelStat = el('div', 'sbt-stat');
    const levelLabel = el('span', 'sbt-stat-key', 'Level ');
    const levelVal = el('span', 'sbt-stat-val', `${data.currentLevel}`);
    levelStat.appendChild(levelLabel);
    levelStat.appendChild(levelVal);
    if (data.readyToCraft > 0 && data.levelsGained > 0) {
      const arrow = el('span', 'sbt-stat-arrow', ` → ${data.levelAfterCraft}`);
      levelStat.appendChild(arrow);
      const gain = el('span', 'sbt-stat-gain', ` (+${data.levelsGained})`);
      levelStat.appendChild(gain);
    }
    row.appendChild(levelStat);

    addDot(row);

    // Badges ready
    const readyStat = el('div', 'sbt-stat');
    readyStat.appendChild(el('span', 'sbt-stat-val', `${data.readyToCraft}`));
    readyStat.appendChild(el('span', 'sbt-stat-key', ' badges ready'));
    if (data.readyToCraftList.length > 0) {
      const toggle = el('button', 'sbt-inline-toggle', '▾');
      toggle.title = 'Show games';
      const list = buildDropdown(data.readyToCraftList);
      readyStat.appendChild(toggle);
      readyStat.appendChild(list);
      toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = list.classList.toggle('sbt-open');
        toggle.textContent = open ? '▴' : '▾';
      });
    }
    row.appendChild(readyStat);

    addDot(row);

    // Booster eligible
    const boosterStat = el('div', 'sbt-stat');
    boosterStat.appendChild(el('span', 'sbt-stat-val', `${data.boosterEligible}`));
    boosterStat.appendChild(el('span', 'sbt-stat-key', ' booster eligible'));
    const bonusTag = el('span', 'sbt-stat-tag', `+${data.dropBonus.bonusPercent}% drop rate`);
    boosterStat.appendChild(bonusTag);
    if (data.boosterEligibleList.length > 0) {
      const toggle = el('button', 'sbt-inline-toggle', '▾');
      toggle.title = 'Show games';
      const list = buildDropdown(data.boosterEligibleList);
      boosterStat.appendChild(toggle);
      boosterStat.appendChild(list);
      toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = list.classList.toggle('sbt-open');
        toggle.textContent = open ? '▴' : '▾';
      });
    }
    row.appendChild(boosterStat);

    // XP mini bar (subtle, under the stats row)
    if (data.xpProgress.progress > 0) {
      const xpBar = el('div', 'sbt-xp-mini');
      const fill = el('div', 'sbt-xp-mini-fill');
      fill.style.width = `${Math.min(data.xpProgress.progress * 100, 100)}%`;
      xpBar.appendChild(fill);

      const xpLabel = el('span', 'sbt-xp-mini-label',
        `${data.xpProgress.currentXP} / ${data.xpProgress.neededXP} XP to next level`);
      
      const xpRow = el('div', 'sbt-xp-row');
      xpRow.appendChild(xpBar);
      xpRow.appendChild(xpLabel);
      row.appendChild(xpRow);
    }

    return row;
  }

  function addDot(parent) {
    parent.appendChild(el('span', 'sbt-dot', '·'));
  }

  function buildDropdown(items) {
    const container = el('div', 'sbt-dropdown');
    const list = el('ul', 'sbt-dropdown-list');
    items.forEach(item => {
      list.appendChild(el('li', '', typeof item === 'string' ? item : item.gameName));
    });
    container.appendChild(list);
    return container;
  }

  // ──────────────────────────────────────────────
  // Level Goal Calculator — single inline row
  // ──────────────────────────────────────────────

  function buildLevelCalc(data) {
    const row = el('div', 'sbt-calc-row');

    row.appendChild(el('span', 'sbt-calc-label', '🎯 Target level'));

    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'sbt-calc-input';
    input.id = 'sbt-level-goal-input';
    input.min = data.currentLevel + 1;
    input.placeholder = `${data.currentLevel + 10}`;
    row.appendChild(input);

    const result = el('span', 'sbt-calc-result');
    result.id = 'sbt-level-goal-result';
    row.appendChild(result);

    let timer;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const target = parseInt(input.value, 10);
        if (isNaN(target) || target <= data.currentLevel) {
          result.textContent = (!isNaN(target) && target <= data.currentLevel)
            ? 'Already there!' : '';
          return;
        }
        const calc = SBT_Calculator.badgesNeededForLevel(data.currentLevel, data.xpProgress.currentXP, target);
        const bonus = SBT_Booster.compareBonusAtLevel(data.currentLevel, target);
        let text = `→ ${calc.badgesNeeded} badges (${calc.xpNeeded.toLocaleString()} XP)`;
        if (bonus.improvement > 0) {
          text += ` · Booster +${bonus.currentBonus}% → +${bonus.targetBonus}%`;
        }
        result.textContent = text;
      }, 250);
    });

    return row;
  }

  // ──────────────────────────────────────────────
  // Craft Row — button + inline progress
  // ──────────────────────────────────────────────

  function buildCraftRow(data, callbacks) {
    const row = el('div', 'sbt-craft-row');

    // Craft All button
    const btn = el('button', 'sbt-btn sbt-btn-craft', `⚒️ Craft All (${data.readyToCraft})`);
    btn.id = 'sbt-craft-all-btn';
    btn.disabled = data.readyToCraft === 0;
    btn.addEventListener('click', () => {
      showConfirmModal(
        'Craft All Badges',
        `Craft ${data.readyToCraft} badge(s)? (1.5s delay between each)`,
        () => { if (callbacks.onCraftAll) callbacks.onCraftAll(); }
      );
    });
    row.appendChild(btn);

    // Progress area (hidden until crafting starts)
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

    const stopBtn = el('button', 'sbt-btn sbt-btn-stop', '✕');
    stopBtn.id = 'sbt-craft-abort-btn';
    stopBtn.title = 'Stop crafting';
    stopBtn.addEventListener('click', () => SBT_Crafter.abortCrafting());
    progress.appendChild(stopBtn);

    row.appendChild(progress);

    // Log (collapsed, shown during/after crafting)
    const log = el('div', 'sbt-craft-log');
    log.id = 'sbt-craft-progress-log';
    row.appendChild(log);

    return row;
  }

  // ──────────────────────────────────────────────
  // Craft Progress Updates
  // ──────────────────────────────────────────────

  function updateCraftProgress(current, total, gameName, result) {
    const progressEl = document.getElementById('sbt-craft-progress');
    if (progressEl) progressEl.classList.add('sbt-active');

    const fillEl = document.getElementById('sbt-craft-progress-fill');
    if (fillEl) fillEl.style.width = `${(current / total) * 100}%`;

    const statusEl = document.getElementById('sbt-craft-status');
    if (statusEl) statusEl.textContent = `${current}/${total}`;

    const logEl = document.getElementById('sbt-craft-progress-log');
    if (logEl) {
      logEl.classList.add('sbt-active');
      const icon = result.success ? '✓' : '✗';
      const cls = result.success ? 'sbt-log-ok' : 'sbt-log-fail';
      const entry = el('div', cls, `${icon} ${gameName}`);
      logEl.insertBefore(entry, logEl.firstChild);
    }

    const craftBtn = document.getElementById('sbt-craft-all-btn');
    if (craftBtn) craftBtn.disabled = true;
  }

  function showCraftComplete(results) {
    const statusEl = document.getElementById('sbt-craft-status');
    if (statusEl) statusEl.textContent = `Done: ✓${results.succeeded} ✗${results.failed}`;

    const stopBtn = document.getElementById('sbt-craft-abort-btn');
    if (stopBtn) stopBtn.style.display = 'none';
  }

  // ──────────────────────────────────────────────
  // Confirmation Modal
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
      _modalOverlay.classList.remove('sbt-visible');
      setTimeout(() => { if (_modalOverlay) _modalOverlay.remove(); }, 200);
    }
  }

  // ──────────────────────────────────────────────
  // Panel State Persistence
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
    updateCraftProgress,
    showCraftComplete
  };
})();
