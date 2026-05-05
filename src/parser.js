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
      for (const pattern of patterns) {
        const m = link.href.match(pattern);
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

      // Foil detection
      const rowHTML = row.innerHTML || '';
      if (rowHTML.includes('border=1') || (row.textContent || '').toLowerCase().includes('foil badge')) {
        badge.isFoil = true;
      }

      // Badge level
      const badgeInfoEl = row.querySelector('.badge_info_description');
      if (badgeInfoEl) {
        const infoText = badgeInfoEl.textContent || '';
        const levelMatch = infoText.match(/Level\s+(\d+)/i);
        if (levelMatch) badge.badgeLevel = parseInt(levelMatch[1], 10);

        const cardsMatch = infoText.match(/(\d+)\s+of\s+(\d+)\s+cards?\s+collected/i);
        if (cardsMatch) {
          badge.cardsCollected = parseInt(cardsMatch[1], 10);
          badge.cardsTotal = parseInt(cardsMatch[2], 10);
        }
      }

      // Drops remaining
      const fullText = row.textContent || '';
      const dropsMatch = fullText.match(/(\d+)\s+card\s+drops?\s+remaining/i);
      if (dropsMatch) badge.dropsRemaining = parseInt(dropsMatch[1], 10);

      // Ready to craft
      const craftBtn = row.querySelector('.badge_craft_button, .badge_craft_button a');
      if (craftBtn) {
        badge.isReadyToCraft = true;
        badge.craftUrl = craftBtn.href || craftBtn.querySelector?.('a')?.href || null;
      }
      if (badge.cardsCollected > 0 && badge.cardsCollected >= badge.cardsTotal && badge.cardsTotal > 0) {
        badge.isReadyToCraft = true;
      }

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
    // Primary: .friendPlayerLevelNum (inside the level badge icon)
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

    // Fallback: search for "Level X" in the badge info area
    const badgeArea = document.querySelector('.profile_header_badgeinfo');
    if (badgeArea) {
      const match = badgeArea.textContent.match(/Level\s+(\d+)/i);
      if (match) return parseInt(match[1], 10);
    }

    return 0;
  }

  /**
   * Extracts current XP progress within the current level.
   * 
   * Steam shows XP in several formats depending on page version:
   *   - "600 XP remaining to reach Level 97"
   *   - "400 / 1,000 XP"
   *   - Progress bar with width percentage
   * 
   * @returns {{ currentXP: number, neededXP: number, progress: number }}
   */
  function parseXPProgress() {
    const result = { currentXP: 0, neededXP: 100, progress: 0 };
    const level = parseUserLevel();

    // Strategy 1: Look for "XXX XP remaining to reach Level YYY"
    // This is the most common format on the badges page
    const bodyText = document.body.textContent || '';
    const remainingMatch = bodyText.match(/(\d[\d,]*)\s*XP\s+remaining\s+to\s+reach\s+Level\s+(\d+)/i);
    if (remainingMatch) {
      const xpRemaining = parseInt(remainingMatch[1].replace(/,/g, ''), 10);
      const nextLevel = parseInt(remainingMatch[2], 10);
      // The cost of the current level = levelUpCost(currentLevel)
      const costOfCurrentLevel = SBT_Calculator.levelUpCost(level);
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
      const xpMatch = text.match(/([\d,]+)\s*(?:\/|of)\s*([\d,]+)\s*XP/i);
      if (xpMatch) {
        result.currentXP = parseInt(xpMatch[1].replace(/,/g, ''), 10);
        result.neededXP = parseInt(xpMatch[2].replace(/,/g, ''), 10);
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
        const costOfCurrentLevel = SBT_Calculator.levelUpCost(level);
        result.neededXP = costOfCurrentLevel;
        result.currentXP = Math.round(costOfCurrentLevel * result.progress);
        return result;
      }
    }

    // Strategy 4: If we have the level but no XP info, use 0 progress
    if (level > 0) {
      result.neededXP = SBT_Calculator.levelUpCost(level);
    }

    return result;
  }

  /**
   * Fetches the booster creator page to get the definitive list
   * of games eligible for booster packs.
   * 
   * The booster creator page contains a CBoosterCreatorPage.Init() call
   * with all eligible appIds, or a <select> dropdown with game options.
   * 
   * @returns {Promise<{ count: number, games: Array<{appId: number, name: string}> }>}
   */
  async function fetchBoosterEligibleGames() {
    try {
      const response = await fetch('https://steamcommunity.com/tradingcards/boostercreator/', {
        credentials: 'include'
      });

      if (!response.ok) {
        console.warn('[SBT] Failed to fetch booster creator page:', response.status);
        return { count: 0, games: [] };
      }

      const html = await response.text();
      const games = [];

      // Strategy 1: Parse CBoosterCreatorPage.Init() data
      // This contains an array of objects with appid and name
      const initMatch = html.match(/CBoosterCreatorPage\.Init\s*\(\s*\{[\s\S]*?\}\s*,\s*(\[[\s\S]*?\])\s*\)/);
      if (initMatch) {
        try {
          const gamesData = JSON.parse(initMatch[1]);
          for (const game of gamesData) {
            if (game.appid) {
              games.push({
                appId: parseInt(game.appid, 10),
                name: game.name || `App ${game.appid}`
              });
            }
          }
        } catch (e) {
          console.warn('[SBT] Failed to parse CBoosterCreatorPage.Init data:', e);
        }
      }

      // Strategy 2: If Init parsing failed, try parsing <select> options
      if (games.length === 0) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        const options = doc.querySelectorAll('select#booster_game_selector option, select option[value]');
        for (const opt of options) {
          const appId = parseInt(opt.value, 10);
          if (appId > 0) {
            games.push({
              appId,
              name: opt.textContent.trim() || `App ${appId}`
            });
          }
        }
      }

      // Strategy 3: Search for any appid references in the page's JS data
      if (games.length === 0) {
        const appidMatches = html.matchAll(/"appid"\s*:\s*(\d+)\s*,\s*"name"\s*:\s*"([^"]*)"/g);
        for (const m of appidMatches) {
          games.push({
            appId: parseInt(m[1], 10),
            name: m[2]
          });
        }
      }

      console.log(`[SBT] Booster creator: found ${games.length} eligible games`);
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
    return null;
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

  return {
    parseBadgeRow,
    parseAllBadges,
    parseUserLevel,
    parseXPProgress,
    parseSessionId,
    parseUserId,
    parsePagination,
    fetchBoosterEligibleGames
  };
})();
