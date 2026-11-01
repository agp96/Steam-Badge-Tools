/**
 * Steam Badge Tools — Content Script (Entry Point)
 * 
 * Orchestrates: fetch all badge pages → compute → fetch boosters → render.
 * Uses TOTAL XP from .profile_xp_block_xp for accurate calculations.
 */

(async function SBT_Main() {
  'use strict';

  console.log('[SBT] Steam Badge Tools loading...');

  // 1. Parse page-level data (level, XP — only need current page for these)
  const userLevel = SBT_Parser.parseUserLevel();
  const totalXP = SBT_Parser.parseTotalXP();
  const xpProgress = SBT_Parser.parseXPProgress();

  console.log(`[SBT] Level: ${userLevel}. Total XP: ${totalXP}.`);

  if (userLevel === 0) {
    console.log('[SBT] No data found — not a badges page or still loading.');
    return;
  }

  // 2. Show initial panel with loading state
  const dropBonus = SBT_Booster.calculateDropBonus(userLevel);
  const data = {
    totalBadges: 0,
    readyToCraft: 0,
    readyToCraftList: [],
    currentLevel: userLevel,
    totalXP,
    xpProgress,
    levelAfterCraft: userLevel,
    levelsGained: 0,
    boosterEligible: null,
    boosterEligibleList: [],
    dropBonus,
    loadingBadges: true
  };

  SBT_UI.renderPanel(data, { onCraftAll: () => {} });
  console.log('[SBT] Panel rendered (loading badges from all pages...)');

  // 3. Fetch ALL badge pages
  const badges = await SBT_Parser.fetchAllBadges((current, total) => {
    console.log(`[SBT] Loading badges: page ${current}/${total}`);
  });

  // 4. Compute stats
  const readyBadges = badges.filter(b => b.isReadyToCraft);
  const craftResult = SBT_Calculator.levelAfterCraftingFromTotalXP(totalXP, readyBadges.length);

  // Debug: show ready badges
  console.log(`[SBT] Ready badges (${readyBadges.length}):`);
  readyBadges.forEach(b => {
    console.log(`[SBT]   - "${b.gameName}" | appId: ${b.appId} | level: ${b.badgeLevel} | cards: ${b.cardsCollected}/${b.cardsTotal} | foil: ${b.isFoil}`);
  });

  // Aggregate by game name: count + badge level + card info
  const readyByGame = {};
  readyBadges.forEach(b => {
    if (!readyByGame[b.gameName]) {
      readyByGame[b.gameName] = {
        count: 0,
        level: b.badgeLevel,
        cardsCollected: b.cardsCollected || 0,
        cardsTotal: b.cardsTotal || 0
      };
    }
    readyByGame[b.gameName].count++;
    if (b.badgeLevel > readyByGame[b.gameName].level) {
      readyByGame[b.gameName].level = b.badgeLevel;
    }
    // Use latest card info
    if (b.cardsTotal > 0) {
      readyByGame[b.gameName].cardsCollected = b.cardsCollected;
      readyByGame[b.gameName].cardsTotal = b.cardsTotal;
    }
  });

  // 5. Compute totals
  const uniqueAppIds = new Set(badges.filter(b => b.appId).map(b => b.appId));
  const craftedBadges = badges.filter(b => b.badgeLevel > 0);

  // Update data and re-render
  data.allBadges = badges;
  data.totalBadges = badges.length;
  data.totalGames = uniqueAppIds.size;
  data.totalCraftedBadges = craftedBadges.length;
  data.readyToCraft = readyBadges.length;
  data.readyToCraftList = Object.entries(readyByGame).map(([name, info]) => ({
    gameName: name,
    badgeCount: info.count,
    badgeLevel: info.level,
    nextLevel: info.level + info.count,
    cardsCollected: info.cardsCollected,
    cardsTotal: info.cardsTotal
  }));
  data.levelAfterCraft = craftResult.newLevel;
  data.levelsGained = craftResult.levelsGained;
  data.loadingBadges = false;

  SBT_UI.renderPanel(data, { onCraftAll: handleCraftAll });
  console.log(`[SBT] All pages loaded: ${badges.length} badges, ${readyBadges.length} ready.`);

  // 6. Fetch booster eligible games
  try {
    const boosterData = await SBT_Parser.fetchBoosterEligibleGames();
    data.boosterEligible = boosterData.count;

    // Cross-reference with ALL parsed badges for badge levels + card counts
    const badgeInfoByAppId = {};
    badges.forEach(b => {
      if (!b.appId) return;
      if (!badgeInfoByAppId[b.appId] || b.badgeLevel > badgeInfoByAppId[b.appId].level) {
        badgeInfoByAppId[b.appId] = {
          level: b.badgeLevel,
          cardsCollected: b.cardsCollected || 0,
          cardsTotal: b.cardsTotal || 0
        };
      }
    });

    data.boosterEligibleList = boosterData.games.map(g => {
      const info = badgeInfoByAppId[g.appId] || {};
      return {
        gameName: g.name,
        badgeLevel: info.level || 0,
        cardsCollected: info.cardsCollected || 0,
        cardsTotal: info.cardsTotal || 0
      };
    });
    console.log(`[SBT] Booster eligible: ${boosterData.count} games.`);

    SBT_UI.renderPanel(data, { onCraftAll: handleCraftAll });
  } catch (err) {
    console.error('[SBT] Failed to fetch booster data:', err);
  }

  // 7. Craft handler
  async function handleCraftAll() {
    if (SBT_Crafter.isCrafting()) return;

    const results = await SBT_Crafter.craftMultiple(
      readyBadges,
      (current, total, gameName, result) => {
        SBT_UI.updateCraftProgress(current, total, gameName, result);
      },
      SBT_Crafter.DEFAULT_DELAY
    );

    SBT_UI.showCraftComplete(results);

    if (results.succeeded > 0) {
      setTimeout(() => {
        if (confirm(`[Steam Badge Tools] Crafted ${results.succeeded} badge(s). Reload to update?`)) {
          window.location.reload();
        }
      }, 1000);
    }
  }
})();
