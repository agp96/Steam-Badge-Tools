/**
 * Steam Badge Tools — Content Script (Entry Point)
 * 
 * Orchestrates: parse → compute → fetch boosters → render panel.
 * No modifications to individual badge rows.
 */

(async function SBT_Main() {
  'use strict';

  console.log('[SBT] Steam Badge Tools loading...');

  // 1. Parse page data (synchronous)
  const badges = SBT_Parser.parseAllBadges();
  const userLevel = SBT_Parser.parseUserLevel();
  const xpProgress = SBT_Parser.parseXPProgress();
  const pagination = SBT_Parser.parsePagination();

  console.log(`[SBT] Found ${badges.length} badges. Level: ${userLevel}. XP in level: ${xpProgress.currentXP}/${xpProgress.neededXP}. Page ${pagination.currentPage}/${pagination.totalPages}`);

  if (badges.length === 0 && userLevel === 0) {
    console.log('[SBT] No data found — not a badges page or still loading.');
    return;
  }

  // 2. Compute badge stats
  const readyBadges = badges.filter(b => b.isReadyToCraft);
  const craftResult = SBT_Calculator.levelAfterCrafting(userLevel, xpProgress.currentXP, readyBadges.length);
  const dropBonus = SBT_Booster.calculateDropBonus(userLevel);

  // 3. Render panel immediately with badge data (booster count pending)
  const data = {
    totalBadges: badges.length,
    readyToCraft: readyBadges.length,
    readyToCraftList: readyBadges.map(b => b.gameName),
    currentLevel: userLevel,
    xpProgress,
    levelAfterCraft: craftResult.newLevel,
    levelsGained: craftResult.levelsGained,
    boosterEligible: null, // Will be filled async
    boosterEligibleList: [],
    dropBonus,
    pagination
  };

  SBT_UI.renderPanel(data, { onCraftAll: handleCraftAll });
  console.log('[SBT] Panel rendered (booster data loading...)');

  // 4. Fetch booster eligible games asynchronously
  try {
    const boosterData = await SBT_Parser.fetchBoosterEligibleGames();
    data.boosterEligible = boosterData.count;
    data.boosterEligibleList = boosterData.games.map(g => g.name);

    // Update the weekly estimate with real data
    const weeklyEstimate = SBT_Booster.estimateWeeklyBoosters(boosterData.count, userLevel);

    console.log(`[SBT] Booster eligible: ${boosterData.count} games. Drop bonus: ${dropBonus.description}`);

    // Re-render panel with complete data
    SBT_UI.renderPanel(data, { onCraftAll: handleCraftAll });
    console.log('[SBT] Panel updated with booster data.');
  } catch (err) {
    console.error('[SBT] Failed to fetch booster data:', err);
  }

  // 5. Craft handler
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
