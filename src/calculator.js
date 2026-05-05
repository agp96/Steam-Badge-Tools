/**
 * Steam Badge Tools — Level & XP Calculator
 * 
 * Implements Steam's progressive XP system:
 *   - Levels 1–10:  100 XP per level
 *   - Levels 11–20: 200 XP per level
 *   - Levels 21–30: 300 XP per level
 *   - General: each 10-level bracket costs (bracket + 1) * 100 XP per level
 * 
 * Each crafted badge awards 100 XP.
 */

const SBT_Calculator = (() => {
  'use strict';

  const XP_PER_BADGE = 100;

  /**
   * Returns the XP cost of a single level-up FROM the given level.
   * E.g. levelUpCost(1) = 100, levelUpCost(10) = 100, levelUpCost(11) = 200
   * @param {number} level - The level you are currently at (1-indexed)
   * @returns {number} XP required to go from `level` to `level + 1`
   */
  function levelUpCost(level) {
    if (level < 1) return 100;
    const bracket = Math.floor(level / 10);
    return (bracket + 1) * 100;
  }

  /**
   * Returns total cumulative XP required to reach a given level from level 0.
   * @param {number} targetLevel - The target level
   * @returns {number} Total XP from level 0 to targetLevel
   */
  function totalXPForLevel(targetLevel) {
    if (targetLevel <= 0) return 0;

    let totalXP = 0;
    for (let lvl = 0; lvl < targetLevel; lvl++) {
      totalXP += levelUpCost(lvl);
    }
    return totalXP;
  }

  /**
   * Returns XP needed to go from one level to another.
   * @param {number} fromLevel - Starting level
   * @param {number} toLevel - Target level
   * @returns {number} XP required (0 if toLevel <= fromLevel)
   */
  function xpForLevelRange(fromLevel, toLevel) {
    if (toLevel <= fromLevel) return 0;
    return totalXPForLevel(toLevel) - totalXPForLevel(fromLevel);
  }

  /**
   * Returns the level reached given a total amount of XP.
   * @param {number} totalXP - Total accumulated XP
   * @returns {number} The level reached
   */
  function levelFromTotalXP(totalXP) {
    if (totalXP <= 0) return 0;

    let level = 0;
    let xpAccumulated = 0;

    while (true) {
      const cost = levelUpCost(level);
      if (xpAccumulated + cost > totalXP) break;
      xpAccumulated += cost;
      level++;
    }

    return level;
  }

  /**
   * Calculates the XP progress within the current level.
   * @param {number} totalXP - Total accumulated XP
   * @returns {{ level: number, currentXP: number, neededXP: number, progress: number }}
   */
  function levelProgress(totalXP) {
    const level = levelFromTotalXP(totalXP);
    const xpAtLevel = totalXPForLevel(level);
    const currentXP = totalXP - xpAtLevel;
    const neededXP = levelUpCost(level);
    const progress = neededXP > 0 ? currentXP / neededXP : 0;

    return { level, currentXP, neededXP, progress };
  }

  /**
   * Predicts the level after crafting a number of badges.
   * @param {number} currentLevel - Current Steam level
   * @param {number} currentXPInLevel - XP progress within the current level (0 to neededXP-1)
   * @param {number} badgeCount - Number of badges to craft
   * @returns {{ newLevel: number, newXPInLevel: number, levelsGained: number }}
   */
  function levelAfterCrafting(currentLevel, currentXPInLevel, badgeCount) {
    const currentTotalXP = totalXPForLevel(currentLevel) + currentXPInLevel;
    const xpGained = badgeCount * XP_PER_BADGE;
    const newTotalXP = currentTotalXP + xpGained;
    const progress = levelProgress(newTotalXP);

    return {
      newLevel: progress.level,
      newXPInLevel: progress.currentXP,
      newXPNeeded: progress.neededXP,
      levelsGained: progress.level - currentLevel,
      totalXPGained: xpGained
    };
  }

  /**
   * Calculates how many badges need to be crafted to reach a target level.
   * @param {number} currentLevel - Current Steam level
   * @param {number} currentXPInLevel - XP progress within the current level
   * @param {number} targetLevel - Desired level
   * @returns {{ badgesNeeded: number, xpNeeded: number, achievable: boolean }}
   */
  function badgesNeededForLevel(currentLevel, currentXPInLevel, targetLevel) {
    if (targetLevel <= currentLevel) {
      return { badgesNeeded: 0, xpNeeded: 0, achievable: true };
    }

    const currentTotalXP = totalXPForLevel(currentLevel) + currentXPInLevel;
    const targetTotalXP = totalXPForLevel(targetLevel);
    const xpNeeded = targetTotalXP - currentTotalXP;
    const badgesNeeded = Math.ceil(xpNeeded / XP_PER_BADGE);

    return { badgesNeeded, xpNeeded, achievable: true };
  }

  // Public API
  return {
    XP_PER_BADGE,
    levelUpCost,
    totalXPForLevel,
    xpForLevelRange,
    levelFromTotalXP,
    levelProgress,
    levelAfterCrafting,
    badgesNeededForLevel
  };
})();
