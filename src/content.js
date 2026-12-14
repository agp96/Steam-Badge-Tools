/**
 * Steam Badge Tools — Content Script (Entry Point)
 * 
 * Orchestrates: fetch all badge pages → compute → fetch boosters → render.
 * Uses TOTAL XP from .profile_xp_block_xp for accurate calculations.
 */

(async function SBT_Main() {
  'use strict';

  // 1. Parse page-level data (level, XP — only need current page for these)
  const ownProfile = SBT_Parser.isOwnProfile();
  const userLevel = SBT_Parser.parseUserLevel();
  const totalXP = SBT_Parser.parseTotalXP();
  const xpProgress = SBT_Parser.parseXPProgress();

  // Allow level 0 accounts — only bail if we truly can't detect anything
  if (userLevel === 0 && totalXP === 0) {
    const hasBadgeRows = document.querySelector('.badge_row');
    if (!hasBadgeRows) {
      return;
    }
    // Level 0 account with badge rows — continue with limited data
  }

  // 2. Show initial panel with loading state
  const dropBonus = SBT_Booster.calculateDropBonus(userLevel);
  const data = {
    isOwnProfile: ownProfile,
    totalBadges: 0,
    readyToCraft: 0,
    readyToCraftList: [],
    currentLevel: userLevel,
    totalXP,
    xpProgress,
    levelAfterCraft: userLevel,
    levelsGained: 0,
    boosterEligible: ownProfile ? null : 0,
    boosterEligibleList: [],
    dropBonus,
    loadingBadges: true
  };

  SBT_UI.renderPanel(data, { onCraftAll: () => {} });

  // 3. Fetch ALL badge pages
  const badges = await SBT_Parser.fetchAllBadges((current, total) => {
    // Could update loading indicator here
  });

  function buildReadyToCraftList(readyList) {
    const readyByGame = {};
    readyList.forEach(b => {
      const key = b.gameName + (b.isFoil ? ' (Foil)' : '');
      if (!readyByGame[key]) {
        readyByGame[key] = {
          count: 0,
          level: b.badgeLevel,
          cardsCollected: b.cardsCollected || 0,
          cardsTotal: b.cardsTotal || 0,
          isFoil: b.isFoil
        };
      }
      readyByGame[key].count++;
      if (b.badgeLevel > readyByGame[key].level) {
        readyByGame[key].level = b.badgeLevel;
      }
      if (b.cardsTotal > 0) {
        readyByGame[key].cardsCollected = b.cardsCollected;
        readyByGame[key].cardsTotal = b.cardsTotal;
      }
    });
    return Object.entries(readyByGame).map(([name, info]) => ({
      gameName: name,
      badgeCount: info.count,
      badgeLevel: info.level,
      nextLevel: info.level + info.count,
      cardsCollected: info.cardsCollected,
      cardsTotal: info.cardsTotal
    }));
  }

  // 4. Compute stats
  let readyBadges = badges.filter(b => b.isReadyToCraft);
  const craftResult = SBT_Calculator.levelAfterCraftingFromTotalXP(totalXP, readyBadges.length);

  // 5. Compute totals
  const uniqueAppIds = new Set(badges.filter(b => b.appId).map(b => b.appId));
  const craftedBadges = badges.filter(b => b.badgeLevel > 0);

  // Update data and re-render
  data.allBadges = badges;
  data.totalBadges = badges.length;
  data.totalGames = uniqueAppIds.size;
  data.totalCraftedBadges = craftedBadges.length;
  data.readyToCraft = readyBadges.length;
  data.readyToCraftList = buildReadyToCraftList(readyBadges);
  data.levelAfterCraft = craftResult.newLevel;
  data.levelsGained = craftResult.levelsGained;
  data.loadingBadges = false;

  SBT_UI.updatePanel(data, { onCraftAll: handleCraftAll });

  // 6. Fetch booster eligible games (only for own profile)
  if (ownProfile) {
    try {
      const boosterData = await SBT_Parser.fetchBoosterEligibleGames();
      data.boosterEligible = boosterData.count;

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

      SBT_UI.updatePanel(data, { onCraftAll: handleCraftAll });
    } catch (err) {
      console.error('[SBT] Failed to fetch booster data:', err);
    }
  }

  // 7. Craft handler
  async function handleCraftAll() {
    if (!ownProfile || SBT_Crafter.isCrafting()) return;

    const results = await SBT_Crafter.craftMultiple(
      readyBadges,
      (current, total, gameName, result) => {
        SBT_UI.updateCraftProgress(current, total, gameName, result);
      },
      SBT_Crafter.DEFAULT_DELAY
    );

    SBT_UI.showCraftComplete(results);

    if (results.succeeded > 0) {
      const remaining = [];
      readyBadges.forEach((b, idx) => {
        const res = results.results && results.results[idx];
        if (!res || !res.success) remaining.push(b);
      });
      readyBadges = remaining;
      data.totalXP += results.succeeded * SBT_Calculator.XP_PER_BADGE;
      data.totalCraftedBadges += results.succeeded;
      data.readyToCraft = readyBadges.length;
      data.readyToCraftList = buildReadyToCraftList(readyBadges);
      const updatedProgress = SBT_Calculator.levelProgress(data.totalXP);
      data.currentLevel = updatedProgress.level;
      data.xpProgress = updatedProgress;
      data.dropBonus = SBT_Booster.calculateDropBonus(data.currentLevel);
      const updatedCraft = SBT_Calculator.levelAfterCraftingFromTotalXP(data.totalXP, readyBadges.length);
      data.levelAfterCraft = updatedCraft.newLevel;
      data.levelsGained = updatedCraft.levelsGained;
      SBT_UI.updatePanel(data, { onCraftAll: handleCraftAll });

      setTimeout(() => {
        if (confirm('[Steam Badge Tools] Crafted ' + results.succeeded + ' badge(s). Reload to update?')) {
          window.location.reload();
        }
      }, 1000);
    }
  }
})();
