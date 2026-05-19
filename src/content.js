/**
 * Steam Badge Tools — Content Script (Entry Point)
 * 
 * Orchestrates: parse → compute → fetch boosters → render panel.
 * Uses TOTAL XP from .profile_xp_block_xp for accurate calculations.
 */

(async function SBT_Main() {
  'use strict';

  console.log('[SBT] Steam Badge Tools loading...');

  // 1. Parse page data
  const badges = SBT_Parser.parseAllBadges();
  const userLevel = SBT_Parser.parseUserLevel();
  const totalXP = SBT_Parser.parseTotalXP();
  const xpProgress = SBT_Parser.parseXPProgress();
  const pagination = SBT_Parser.parsePagination();

  console.log(`[SBT] Found ${badges.length} badges. Level: ${userLevel}. Total XP: ${totalXP}. Page ${pagination.currentPage}/${pagination.totalPages}`);

  if (badges.length === 0 && userLevel === 0) {
    console.log('[SBT] No data found — not a badges page or still loading.');
    return;
  }

  // 2. Compute stats using total XP (most accurate)
  const readyBadges = badges.filter(b => b.isReadyToCraft);
  const craftResult = SBT_Calculator.levelAfterCraftingFromTotalXP(totalXP, readyBadges.length);
  const dropBonus = SBT_Booster.calculateDropBonus(userLevel);

  // 3. Render panel immediately (booster count pending)
  const data = {
    totalBadges: badges.length,
    readyToCraft: readyBadges.length,
    readyToCraftList: (() => {
      // Aggregate by game name with count
      const counts = {};
      readyBadges.forEach(b => { counts[b.gameName] = (counts[b.gameName] || 0) + 1; });
      return Object.entries(counts).map(([name, count]) => count > 1 ? `${name} (x${count})` : name);
    })(),
    currentLevel: userLevel,
    totalXP,
    xpProgress,
    levelAfterCraft: craftResult.newLevel,
    levelsGained: craftResult.levelsGained,
    boosterEligible: null,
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
    console.log(`[SBT] Booster eligible: ${boosterData.count} games.`);

    // Re-render with complete data
    SBT_UI.renderPanel(data, { onCraftAll: handleCraftAll });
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
