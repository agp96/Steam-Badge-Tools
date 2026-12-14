/**
 * Steam Badge Tools — Badge Page Parser
 * 
 * Extracts badge data, user level, XP progress, and booster eligibility.
 * 
 * Booster eligibility is fetched from the booster creator page
 * (/tradingcards/boostercreator/) which contains the definitive list
 * via the CBoosterCreatorPage.Init() JS call.
 */

const SBT_Parser = (() => {
  'use strict';

  const BADGE_FETCH_CONCURRENCY = 3;

  /**
   * Extracts appId from a badge row using multiple link patterns.
   * @param {HTMLElement} row
   * @returns {number|null}
   */
  function extractAppId(row) {
    const patterns = [
      /\/gamecards\/(\d+)/,
      /\/badges\/(\d+)/,
      /\/app\/(\d+)/
    ];

    const links = row.querySelectorAll('a[href]');
    for (const link of links) {
      const href = link.getAttribute('href') || link.href || '';
      for (const pattern of patterns) {
        const m = href.match(pattern);
        if (m) return parseInt(m[1], 10);
      }
    }

    const appIdAttr = row.getAttribute('data-appid') || row.dataset?.appid;
    if (appIdAttr) return parseInt(appIdAttr, 10);

    return null;
  }

  /**
   * Parses a single .badge_row element into a structured badge object.
   * @param {HTMLElement} row
   * @returns {object|null}
   */
  function parseBadgeRow(row) {
    try {
      const badge = {
        element: row,
        gameName: '',
        appId: null,
        badgeLevel: 0,
        series: 1,
        cardsCollected: 0,
        cardsTotal: 0,
        dropsRemaining: 0,
        isReadyToCraft: false,
        isFoil: false,
        craftUrl: null
      };

      // Game name
      const titleEl = row.querySelector('.badge_title');
      if (titleEl) {
        const clone = titleEl.cloneNode(true);
        clone.querySelectorAll('.badge_view_details, .badge_title_stats').forEach(el => el.remove());
        badge.gameName = clone.textContent.trim();
      }

      // App ID
      badge.appId = extractAppId(row);

      // Foil detection (English + Spanish)
      const rowText = row.textContent || '';
      const rowTextLower = rowText.toLowerCase();
      if (row.querySelector('a[href*="border=1"]')
          || rowTextLower.includes('foil badge')
          || rowTextLower.includes('insignia reflectante')
          || rowTextLower.includes('reflectante')) {
        badge.isFoil = true;
      }

      // Badge level — search multiple locations
      const levelSelectors = [
        '.badge_info_description',
        '.badge_info_title',
        '.badge_info',
        '.badge_content'
      ];
      for (const sel of levelSelectors) {
        const infoEl = row.querySelector(sel);
        if (infoEl) {
          const infoText = infoEl.textContent || '';
          const levelMatch = infoText.match(/(?:Level|Nivel)\s+(\d+)/i);
          if (levelMatch) {
            badge.badgeLevel = parseInt(levelMatch[1], 10);
            break;
          }
        }
      }

      // Fallback: search entire row text for "Level X"
      if (badge.badgeLevel === 0) {
        const fallbackMatch = rowText.match(/(?:Level|Nivel)\s+(\d+)/i);
        if (fallbackMatch) {
          badge.badgeLevel = parseInt(fallbackMatch[1], 10);
        }
      }

      // Cards collected — search multiple selectors and formats
      const cardSelectors = [
        '.progress_info_bold', '.badge_info_description', '.badge_progress_info',
        '.badge_card_set_text', '.badge_info', '.badge_title_stats', '.badge_title'
      ];
      for (const sel of cardSelectors) {
        const cardEls = row.querySelectorAll(sel);
        for (const cardEl of cardEls) {
          const cardText = cardEl.textContent || '';
          // Match "X de Y" (Spanish) or "X of Y" (English)
          const cardsMatch = cardText.match(/(\d+)\s+(?:de|of)\s+(\d+)/i);
          if (cardsMatch) {
            badge.cardsCollected = parseInt(cardsMatch[1], 10);
            badge.cardsTotal = parseInt(cardsMatch[2], 10);
            break;
          }
        }
        if (badge.cardsTotal > 0) break;
      }

      // Fallback 1: "X de Y" in full row text (require "cromos/cards" nearby)
      if (badge.cardsTotal === 0) {
        const fallbackCards = rowText.match(/(\d+)\s+(?:de|of)\s+(\d+)\s*(?:cromos|cartas|cards)/i);
        if (fallbackCards) {
          badge.cardsCollected = parseInt(fallbackCards[1], 10);
          badge.cardsTotal = parseInt(fallbackCards[2], 10);
        }
      }

      // Fallback 2: Completed badge — "todos los X cromos" / "all X cards collected"
      if (badge.cardsTotal === 0) {
        const completedES = rowText.match(/todos\s+los\s+(\d+)\s+(?:cromos|cartas)/i);
        const completedEN = rowText.match(/all\s+(\d+)\s+cards?\s+collected/i);
        const completed = completedES || completedEN;
        if (completed) {
          badge.cardsTotal = parseInt(completed[1], 10);
          badge.cardsCollected = badge.cardsTotal;
        }
      }

      // Fallback 3: badge_title_stats often has "X cards"
      if (badge.cardsTotal === 0) {
        const statsEl = row.querySelector('.badge_title_stats_card');
        if (statsEl) {
          const statsText = statsEl.textContent || '';
          const totalMatch = statsText.match(/(\d+)\s*(?:cromos|cartas|cards)/i);
          if (totalMatch) {
            badge.cardsTotal = parseInt(totalMatch[1], 10);
          }
        }
      }

      // Drops remaining (English + Spanish)
      const dropsMatch = rowText.match(/(\d+)\s+(?:card\s+drops?\s+remaining|entregas?\s+de\s+cromos?\s+restantes?)/i);
      if (dropsMatch) badge.dropsRemaining = parseInt(dropsMatch[1], 10);

      // Ready to craft — ONLY if Steam shows the craft button
      const craftBtn = row.querySelector('.badge_craft_button, .badge_craft_button a');
      if (craftBtn) {
        // Trust the presence of Steam's craft button (event/sale badges may exceed level 5)
        badge.isReadyToCraft = true;
        const innerLink = craftBtn.querySelector ? craftBtn.querySelector('a') : null;
        badge.craftUrl = craftBtn.getAttribute('href') || (innerLink && innerLink.getAttribute('href')) || craftBtn.href || null;
        if (badge.craftUrl) {
          const seriesMatch = badge.craftUrl.match(/[?&]series=(\d+)/i);
          if (seriesMatch) badge.series = parseInt(seriesMatch[1], 10) || 1;
        }
      }
      // Note: We intentionally do NOT force isReadyToCraft based on card counts alone.
      // If Steam doesn't show the craft button, the badge is not craftable
      // (e.g., max level reached, event badge, community badge, etc.)

      return badge;
    } catch (err) {
      console.warn('[SBT] Failed to parse badge row:', err);
      return null;
    }
  }

  /**
   * Parses all badge rows on the current page.
   * @returns {object[]}
   */
  function parseAllBadges() {
    const rows = document.querySelectorAll('.badge_row');
    const badges = [];
    rows.forEach(row => {
      const parsed = parseBadgeRow(row);
      if (parsed && parsed.gameName) badges.push(parsed);
    });
    return badges;
  }

  /**
   * Extracts the current user Steam level from the page.
   * @returns {number}
   */
  function parseUserLevel() {
    const selectors = [
      '.friendPlayerLevelNum',
      '.profile_header_badgeinfo_badge_area .friendPlayerLevelNum',
      '.persona_level .friendPlayerLevelNum'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) {
        const level = parseInt(el.textContent.trim(), 10);
        if (!isNaN(level)) return level;
      }
    }

    const badgeArea = document.querySelector('.profile_header_badgeinfo');
    if (badgeArea) {
      const match = badgeArea.textContent.match(/(?:Level|Nivel)\s+(\d+)/i);
      if (match) return parseInt(match[1], 10);
    }

    return 0;
  }

  /**
   * Extracts the user's TOTAL accumulated XP from the page.
   * @returns {number} Total XP (0 if not found)
   */
  function parseTotalXP() {
    const xpBlock = document.querySelector('.profile_xp_block_xp');
    if (xpBlock) {
      const rawText = xpBlock.textContent.trim();
      // Keep ONLY digits — strip letters, separators, spaces, everything
      const digitsOnly = rawText.replace(/\D/g, '');
      const xp = parseInt(digitsOnly, 10);
      if (!isNaN(xp) && xp > 0) return xp;
    }

    // Fallback: try to compute from level + progress
    const level = parseUserLevel();
    if (level > 0) {
      const xpProgress = parseXPProgress();
      const total = SBT_Calculator.totalXPForLevel(level) + xpProgress.currentXP;
      return total;
    }

    return 0;
  }

  /**
   * Extracts current XP progress within the current level.
   * Supports English and Spanish formats.
   * @returns {{ currentXP: number, neededXP: number, progress: number }}
   */
  function parseXPProgress() {
    const result = { currentXP: 0, neededXP: 100, progress: 0 };
    const level = parseUserLevel();

    const xpBlock = document.querySelector('.profile_xp_block');
    const xpText = (xpBlock && xpBlock.textContent) || document.body.textContent || '';

    // Strategy 1a: English "XXX XP remaining to reach Level YYY"
    const remainingMatchEN = xpText.match(/(\d[\d,]*)\s*XP\s+remaining\s+to\s+reach\s+Level\s+(\d+)/i);
    if (remainingMatchEN) {
      const xpRemaining = parseInt(remainingMatchEN[1].replace(/,/g, ''), 10);
      const costOfCurrentLevel = SBT_Calculator.getXPForLevel(level + 1);
      result.neededXP = costOfCurrentLevel;
      result.currentXP = costOfCurrentLevel - xpRemaining;
      if (result.currentXP < 0) result.currentXP = 0;
      result.progress = result.neededXP > 0 ? result.currentXP / result.neededXP : 0;
      return result;
    }

    // Strategy 1b: Spanish "XXX XP restantes para alcanzar el nivel YYY"
    // Note: Spanish uses . as thousands separator (e.g. "51.210 XP")
    const remainingMatchES = xpText.match(/([\d.]+)\s*XP\s+restantes?\s+para\s+alcanzar\s+e?l?\s*nivel\s+(\d+)/i);
    if (remainingMatchES) {
      const xpRemaining = parseInt(remainingMatchES[1].replace(/\./g, ''), 10);
      const costOfCurrentLevel = SBT_Calculator.getXPForLevel(level + 1);
      result.neededXP = costOfCurrentLevel;
      result.currentXP = costOfCurrentLevel - xpRemaining;
      if (result.currentXP < 0) result.currentXP = 0;
      result.progress = result.neededXP > 0 ? result.currentXP / result.neededXP : 0;
      return result;
    }

    // Strategy 2: Look for "X / Y XP" or "X of Y XP" format
    const xpTextEls = document.querySelectorAll('.badge_xp_to_level, .profile_xp_block_mid, .badge_info_xp');
    for (const el of xpTextEls) {
      const text = el.textContent || '';
      const xpMatch = text.match(/([\d.,]+)\s*(?:\/|of)\s*([\d.,]+)\s*XP/i);
      if (xpMatch) {
        result.currentXP = parseInt(xpMatch[1].replace(/[.,]/g, ''), 10);
        result.neededXP = parseInt(xpMatch[2].replace(/[.,]/g, ''), 10);
        result.progress = result.neededXP > 0 ? result.currentXP / result.neededXP : 0;
        return result;
      }
    }

    // Strategy 3: Progress bar width
    const progressBar = document.querySelector('.badge_progress_bar .inner, .xp_progress_bar .inner');
    if (progressBar) {
      const style = progressBar.getAttribute('style') || '';
      const widthMatch = style.match(/width:\s*([\d.]+)%/);
      if (widthMatch) {
        result.progress = parseFloat(widthMatch[1]) / 100;
        const costOfCurrentLevel = SBT_Calculator.getXPForLevel(level + 1);
        result.neededXP = costOfCurrentLevel;
        result.currentXP = Math.round(costOfCurrentLevel * result.progress);
        return result;
      }
    }

    // Strategy 4: If we have the level but no XP info, use 0 progress
    if (level > 0) {
      result.neededXP = SBT_Calculator.getXPForLevel(level + 1);
    }

    return result;
  }

  /**
   * Fetches the booster eligibility list from Steam's dedicated endpoint.
   * @returns {Promise<{ count: number, games: Array<{appId: number, name: string}> }>}
   */
  async function fetchBoosterEligibleGames() {
    try {
      const response = await fetch('https://steamcommunity.com/my/ajaxgetboostereligibility/', {
        credentials: 'include'
      });

      if (!response.ok) {
        return { count: 0, games: [] };
      }

      const html = await response.text();
      const games = [];

      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');

      const itemSelectors = [
        '.booster_game_selector_app',
        '.booster_eligibility_game',
        '.booster_game_list_item',
        '.eligible_app',
        '[data-appid]'
      ];

      let items = null;
      for (const sel of itemSelectors) {
        items = doc.querySelectorAll(sel);
        if (items.length > 0) break;
      }

      if (items && items.length > 0) {
        for (const item of items) {
          const appId = parseInt(
            item.getAttribute('data-appid') || 
            item.dataset?.appid || 
            '', 10
          );
          const nameEl = item.querySelector('.booster_eligibility_game_name, .game_name, a');
          const name = nameEl 
            ? nameEl.textContent.trim() 
            : (item.textContent.trim().substring(0, 80) || ('App ' + appId));

          if (appId > 0) {
            games.push({ appId, name });
          } else if (name && name.length > 0) {
            const link = item.querySelector('a[href]');
            if (link) {
              const href = link.getAttribute('href') || link.href || '';
              const m = href.match(/\/(?:app|gamecards)\/(\d+)/);
              if (m) games.push({ appId: parseInt(m[1], 10), name });
            } else {
              games.push({ appId: 0, name });
            }
          }
        }
      }

      // Strategy 2: Try links
      if (games.length === 0) {
        const links = doc.querySelectorAll('a[href*="/app/"], a[href*="/gamecards/"]');
        const seen = new Set();
        for (const link of links) {
          const href = link.getAttribute('href') || link.href || '';
          const m = href.match(/\/(?:app|gamecards)\/(\d+)/);
          if (m && !seen.has(m[1])) {
            seen.add(m[1]);
            games.push({
              appId: parseInt(m[1], 10),
              name: link.textContent.trim() || ('App ' + m[1])
            });
          }
        }
      }

      // Strategy 3: list items
      if (games.length === 0) {
        const rows = doc.querySelectorAll('li, tr, .row, .game');
        if (rows.length > 0 && rows.length < 5000) {
          for (const row of rows) {
            const text = row.textContent.trim();
            if (text.length > 1 && text.length < 200) {
              games.push({ appId: 0, name: text });
            }
          }
        }
      }

      return { count: games.length, games };

    } catch (err) {
      console.error('[SBT] Error fetching booster eligible games:', err);
      return { count: 0, games: [] };
    }
  }

  /**
   * Extracts the Steam session ID from the page.
   * @returns {string|null}
   */
  function parseSessionId() {
    const scripts = document.querySelectorAll('script');
    for (const script of scripts) {
      const text = script.textContent || '';
      const match = text.match(/g_sessionID\s*=\s*"([^"]+)"/);
      if (match) return match[1];
    }
    const cookies = document.cookie.split(';');
    for (const cookie of cookies) {
      const [name, value] = cookie.trim().split('=');
      if (name === 'sessionid') return value;
    }
    return null;
  }

  /**
   * Extracts the Steam user ID from the current page URL.
   * @returns {{ type: string, id: string }|null}
   */
  function parseUserId() {
    const url = window.location.href;
    const customMatch = url.match(/\/id\/([^/]+)\/badges/);
    if (customMatch) return { type: 'customurl', id: customMatch[1] };
    const profileMatch = url.match(/\/profiles\/(\d+)\/badges/);
    if (profileMatch) return { type: 'steamid64', id: profileMatch[1] };
    if (window.location.pathname.startsWith('/my/')) return { type: 'my', id: 'my' };
    return null;
  }

  /**
   * Determines whether the current /badges page belongs to the logged-in Steam account.
   * @returns {boolean}
   */
  function isOwnProfile() {
    if (window.location.pathname.startsWith('/my/')) return true;
    const cfg = (typeof SBT_Utils !== 'undefined' && SBT_Utils.parseApplicationConfig)
      ? SBT_Utils.parseApplicationConfig()
      : { loggedIn: false, steamId: null };

    if (!cfg.loggedIn) return false;

    const pageUser = parseUserId();
    if (!pageUser) return false;
    if (pageUser.type === 'steamid64' && cfg.steamId) {
      return pageUser.id === String(cfg.steamId);
    }

    const avatarLink = document.querySelector('#global_actions a.user_avatar[href], #account_dropdown a[href*="/id/"], #account_dropdown a[href*="/profiles/"]');
    const ownHref = avatarLink ? (avatarLink.getAttribute('href') || avatarLink.href || '') : '';
    if (pageUser.type === 'customurl' && ownHref) {
      const m = ownHref.match(/\/id\/([^/]+)/);
      if (m) return m[1].toLowerCase() === pageUser.id.toLowerCase();
    }
    if (pageUser.type === 'steamid64' && ownHref) {
      const m = ownHref.match(/\/profiles\/(\d+)/);
      if (m) return m[1] === pageUser.id;
    }

    return Boolean(document.querySelector('.badge_craft_button'));
  }

  /**
   * Detects the current page number.
   * @returns {{ currentPage: number, totalPages: number }}
   */
  function parsePagination() {
    const result = { currentPage: 1, totalPages: 1 };
    const pageLinks = document.querySelectorAll('.pageLinks a.pagelink, .pagebtn');
    if (pageLinks.length > 0) {
      const activePage = document.querySelector('.pageLinks .active, .pageLinks span.pagebtn:not(a)');
      if (activePage) {
        const num = parseInt(activePage.textContent.trim(), 10);
        if (!isNaN(num)) result.currentPage = num;
      }
      pageLinks.forEach(link => {
        const num = parseInt(link.textContent.trim(), 10);
        if (!isNaN(num) && num > result.totalPages) result.totalPages = num;
        // Also check href for ?p=N to find higher page numbers
        const href = link.getAttribute('href') || '';
        const pMatch = href.match(/[?&]p=(\d+)/);
        if (pMatch) {
          const pNum = parseInt(pMatch[1], 10);
          if (!isNaN(pNum) && pNum > result.totalPages) result.totalPages = pNum;
        }
      });
    }
    const urlParams = new URLSearchParams(window.location.search);
    const pParam = urlParams.get('p');
    if (pParam) {
      const pNum = parseInt(pParam, 10);
      if (!isNaN(pNum)) result.currentPage = pNum;
    }
    return result;
  }

  /**
   * Detects the total number of badge pages from pageLinks.
   * @param {Document} doc - Document to search in
   * @returns {number}
   */
  function detectTotalPages(doc) {
    const pageLinks = doc.querySelectorAll('.pageLinks a.pagelink');
    let maxPage = 1;
    pageLinks.forEach(link => {
      const num = parseInt(link.textContent.trim(), 10);
      if (!isNaN(num) && num > maxPage) maxPage = num;
      // Also check href for ?p=N
      const href = link.getAttribute('href') || '';
      const pMatch = href.match(/[?&]p=(\d+)/);
      if (pMatch) {
        const pNum = parseInt(pMatch[1], 10);
        if (!isNaN(pNum) && pNum > maxPage) maxPage = pNum;
      }
    });
    return maxPage;
  }

  /**
   * Parses badge rows from an HTML document (can be parsed from fetch response).
   * @param {Document} doc
   * @returns {object[]}
   */
  function parseBadgesFromDoc(doc) {
    const rows = doc.querySelectorAll('.badge_row');
    const badges = [];
    rows.forEach(row => {
      const parsed = parseBadgeRow(row);
      if (parsed && parsed.gameName) badges.push(parsed);
    });
    return badges;
  }

  /**
   * Fetches and parses ALL badge pages (not just the current one).
   * Handles starting from any page (e.g. ?p=3) correctly.
   * @param {Function} onProgress - Optional callback(currentPage, totalPages)
   * @returns {Promise<object[]>} All badges from all pages
   */
  async function fetchAllBadges(onProgress) {
    const baseUrl = window.location.origin + window.location.pathname;
    const pagination = parsePagination();
    const currentPage = pagination.currentPage;

    // Parse current DOM as the current page's badges
    const currentPageBadges = parseAllBadges();
    let totalPages = Math.max(detectTotalPages(document), currentPage);

    // If we can only see page 1 and there might be more, start with what we have
    if (totalPages <= 1 && currentPage <= 1) {
      return currentPageBadges;
    }

    // Track which pages we've already processed
    const fetchedPages = new Set();
    fetchedPages.add(currentPage);
    const allBadges = [...currentPageBadges];
    let pagesProcessed = 1;

    if (onProgress) onProgress(pagesProcessed, totalPages);

    // Fetch all other pages in bounded parallel batches
    let nextPage = 1;
    async function fetchSinglePage(p) {
      try {
        const response = await fetch(baseUrl + '?p=' + p, {
          credentials: 'include'
        });
        if (!response.ok) return;

        const html = await response.text();
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');

        const detectedTotal = detectTotalPages(doc);
        if (detectedTotal > totalPages) {
          totalPages = detectedTotal;
        }

        const pageBadges = parseBadgesFromDoc(doc);
        allBadges.push(...pageBadges);

        pagesProcessed++;
        if (onProgress) onProgress(pagesProcessed, totalPages);
      } catch (err) {
        console.error('[SBT] Error fetching page ' + p + ':', err);
      }
    }

    async function worker() {
      while (nextPage <= totalPages) {
        const p = nextPage++;
        if (fetchedPages.has(p)) continue;
        fetchedPages.add(p);
        await fetchSinglePage(p);
      }
    }

    const workers = [];
    for (let i = 0; i < BADGE_FETCH_CONCURRENCY; i++) {
      workers.push(worker());
    }
    await Promise.all(workers);

    return allBadges;
  }

  return {
    parseBadgeRow,
    parseAllBadges,
    fetchAllBadges,
    parseUserLevel,
    parseTotalXP,
    parseXPProgress,
    parseSessionId,
    parseUserId,
    isOwnProfile,
    parsePagination,
    fetchBoosterEligibleGames
  };
})();
