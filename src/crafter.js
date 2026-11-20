/**
 * Steam Badge Tools — Mass Crafter
 * 
 * Handles sequential badge crafting using Steam's internal endpoints.
 * Uses the user's existing browser session (cookies + sessionid).
 * Includes configurable delay between crafts to avoid rate-limiting.
 */

const SBT_Crafter = (() => {
  'use strict';

  const DEFAULT_DELAY = 1500; // 1.5 seconds between crafts
  let _abortController = null;
  let _isCrafting = false;

  /**
   * Crafts a single badge by sending a POST request to Steam's internal endpoint.
   * @param {number} appId - The game's App ID
   * @param {string} sessionId - Steam session ID from the page
   * @param {number} [series=1] - Badge series (1 for normal, foil may differ)
   * @param {boolean} [isFoil=false] - Whether this is a foil badge
   * @returns {Promise<{ success: boolean, message: string }>}
   */
  async function craftBadge(appId, sessionId, series = 1, isFoil = false) {
    if (!appId || !sessionId) {
      return { success: false, message: 'Missing appId or sessionId' };
    }

    const userId = SBT_Parser.parseUserId();
    if (!userId) {
      return { success: false, message: 'Could not determine user ID' };
    }

    const baseUrl = userId.type === 'steamid64'
      ? 'https://steamcommunity.com/profiles/' + userId.id
      : 'https://steamcommunity.com/id/' + userId.id;

    const craftUrl = baseUrl + '/ajaxcraftbadge/';

    try {
      const formData = new FormData();
      formData.append('appid', appId.toString());
      formData.append('series', series.toString());
      formData.append('border', isFoil ? '1' : '0');
      formData.append('sessionid', sessionId);

      const response = await fetch(craftUrl, {
        method: 'POST',
        body: formData,
        credentials: 'include'
      });

      if (!response.ok) {
        return { success: false, message: 'HTTP ' + response.status + ': ' + response.statusText };
      }

      const data = await response.json();

      if (data && data.rgBadges && data.rgBadges.length > 0) {
        return { success: true, message: 'Badge crafted successfully!' };
      }

      // No rgBadges in response — likely failed
      return { success: false, message: 'No badge data in response (verify manually).' };
    } catch (err) {
      return { success: false, message: 'Error: ' + err.message };
    }
  }

  /**
   * Delays execution for the specified milliseconds.
   * @param {number} ms
   * @param {AbortSignal} [signal]
   * @returns {Promise<void>}
   */
  function delay(ms, signal) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      if (signal) {
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        });
      }
    });
  }

  /**
   * Crafts multiple badges sequentially with a delay between each.
   * @param {object[]} badgeList - Array of badge objects with appId
   * @param {function} onProgress - Callback: (current, total, gameName, result)
   * @param {number} [craftDelay=1500] - Delay in ms between crafts
   * @returns {Promise<{ total: number, succeeded: number, failed: number, results: object[] }>}
   */
  async function craftMultiple(badgeList, onProgress, craftDelay = DEFAULT_DELAY) {
    if (_isCrafting) {
      return { total: 0, succeeded: 0, failed: 0, results: [], error: 'Already crafting' };
    }

    const sessionId = SBT_Parser.parseSessionId();
    if (!sessionId) {
      return { total: 0, succeeded: 0, failed: 0, results: [], error: 'No session ID found' };
    }

    _isCrafting = true;
    _abortController = new AbortController();
    const signal = _abortController.signal;

    const results = [];
    let succeeded = 0;
    let failed = 0;

    try {
      for (let i = 0; i < badgeList.length; i++) {
        if (signal.aborted) break;

        const badge = badgeList[i];
        const result = await craftBadge(badge.appId, sessionId, 1, !!badge.isFoil);

        results.push({ ...result, gameName: badge.gameName, appId: badge.appId });

        if (result.success) {
          succeeded++;
        } else {
          failed++;
        }

        if (onProgress) {
          onProgress(i + 1, badgeList.length, badge.gameName, result);
        }

        // Delay between crafts (skip after the last one)
        if (i < badgeList.length - 1 && !signal.aborted) {
          await delay(craftDelay, signal);
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error('[SBT] Crafting error:', err);
      }
    }

    _isCrafting = false;
    _abortController = null;

    return { total: badgeList.length, succeeded, failed, results };
  }

  /**
   * Aborts the current crafting operation.
   */
  function abortCrafting() {
    if (_abortController) {
      _abortController.abort();
    }
  }

  /**
   * Returns whether a crafting operation is in progress.
   * @returns {boolean}
   */
  function isCrafting() {
    return _isCrafting;
  }

  return {
    craftBadge,
    craftMultiple,
    abortCrafting,
    isCrafting,
    DEFAULT_DELAY
  };
})();
