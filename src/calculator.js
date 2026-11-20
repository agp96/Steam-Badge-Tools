/**
 * Steam Badge Tools — Level & XP Calculator
 * 
 * Steam's XP system works in 10-level brackets:
 *   Levels 1-10:   100 XP each
 *   Levels 11-20:  200 XP each
 *   Levels 21-30:  300 XP each
 *   Levels 91-100: 1000 XP each
 *   Levels 101-110: 1100 XP each
 *   ...and so on (+100 XP per 10-level bracket)
 * 
 * Each crafted badge awards 100 XP.
 */

const SBT_Calculator = (() => {
  'use strict';

  const XP_PER_BADGE = 100;

  /**
   * Returns the XP cost to level up FROM a given level (i.e., cost of level → level+1).
   * Level 1 costs 100 XP, level 10 costs 100 XP, level 11 costs 200 XP, etc.
   * @param {number} level - Current level (0-indexed: level 0 → 1 costs 100)
   * @returns {number}
   */
  function getXPForLevel(level) {
    if (level <= 0) return 100;
    return Math.floor((level - 1) / 10 + 1) * 100;
  }

  /**
   * Returns total cumulative XP required to reach a given level from level 0.
   * O(1) closed-form formula.
   * totalXPForLevel(1) = 100, totalXPForLevel(10) = 1000, totalXPForLevel(100) = 55000
   * @param {number} targetLevel
   * @returns {number}
   */
  function totalXPForLevel(targetLevel) {
    if (targetLevel <= 0) return 0;
    // Bracket b (0-indexed) = floor((level - 1) / 10) for levels 1..targetLevel
    // Complete brackets 0..(b-1) each have 10 levels costing (bracket+1)*100 XP each
    // Partial bracket b has (targetLevel - b*10) levels costing (b+1)*100 XP each
    const b = Math.floor((targetLevel - 1) / 10); // current bracket (0-indexed)
    const completeBrackets = b > 0 ? 500 * b * (b + 1) : 0; // sum of 10*(k+1)*100 for k=0..b-1
    const partialLevels = targetLevel - b * 10;
    const partialXP = partialLevels * (b + 1) * 100;
    return completeBrackets + partialXP;
  }

  /**
   * Returns the level reached given a total amount of XP.
   * Uses the bracket structure for O(1) computation via quadratic formula,
   * with a final adjustment step for precision.
   * @param {number} totalXP
   * @returns {number}
   */
  function levelFromTotalXP(totalXP) {
    if (totalXP <= 0) return 0;

    // Each complete bracket b (0-indexed) requires 10*(b+1)*100 = 1000*(b+1) XP
    // Total XP for all brackets 0..B-1 = 500*B*(B+1)
    // Find B such that 500*B*(B+1) <= totalXP
    // 500*B^2 + 500*B - totalXP <= 0
    // B = floor((-500 + sqrt(250000 + 2000*totalXP)) / 1000)
    const disc = 250000 + 2000 * totalXP;
    let b = Math.floor((-500 + Math.sqrt(disc)) / 1000);
    if (b < 0) b = 0;

    // XP consumed by complete brackets 0..b-1
    let xpUsed = b > 0 ? 500 * b * (b + 1) : 0;
    let level = b * 10;

    // Remaining XP goes into bracket b at cost (b+1)*100 per level
    const costPerLevel = (b + 1) * 100;
    const remainingXP = totalXP - xpUsed;
    const extraLevels = Math.floor(remainingXP / costPerLevel);
    level += extraLevels;

    // Safety: verify and adjust (handles floating-point edge cases)
    while (totalXPForLevel(level + 1) <= totalXP) {
      level++;
    }

    return level;
  }

  /**
   * Calculates XP progress within the current level.
   * @param {number} totalXP
   * @returns {{ level: number, currentXP: number, neededXP: number, progress: number }}
   */
  function levelProgress(totalXP) {
    const level = levelFromTotalXP(totalXP);
    const xpAtLevel = totalXPForLevel(level);
    const currentXP = totalXP - xpAtLevel;
    const neededXP = getXPForLevel(level + 1);
    const progress = neededXP > 0 ? currentXP / neededXP : 0;
    return { level, currentXP, neededXP, progress };
  }

  /**
   * Predicts the level after crafting N badges.
   * @param {number} currentLevel
   * @param {number} currentXPInLevel - XP progress toward the next level
   * @param {number} badgeCount
   * @returns {{ newLevel: number, newXPInLevel: number, newXPNeeded: number, levelsGained: number, totalXPGained: number }}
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
   * Calculates badges needed to reach a target level.
   * @param {number} currentLevel
   * @param {number} currentXPInLevel - XP progress toward next level
   * @param {number} targetLevel
   * @returns {{ badgesNeeded: number, xpNeeded: number }}
   */
  function badgesNeededForLevel(currentLevel, currentXPInLevel, targetLevel) {
    if (targetLevel <= currentLevel) {
      return { badgesNeeded: 0, xpNeeded: 0 };
    }

    const currentTotalXP = totalXPForLevel(currentLevel) + currentXPInLevel;
    const targetTotalXP = totalXPForLevel(targetLevel);
    const xpNeeded = targetTotalXP - currentTotalXP;
    const badgesNeeded = Math.ceil(xpNeeded / XP_PER_BADGE);

    return { badgesNeeded, xpNeeded };
  }

  /**
   * Returns the XP needed to go from one level to another.
   */
  function xpForLevelRange(fromLevel, toLevel) {
    if (toLevel <= fromLevel) return 0;
    return totalXPForLevel(toLevel) - totalXPForLevel(fromLevel);
  }

  /**
   * Calculates badges needed using the user's TOTAL XP directly.
   * @param {number} totalXP - User's total accumulated XP
   * @param {number} targetLevel - Desired level
   * @returns {{ badgesNeeded: number, xpNeeded: number }}
   */
  function badgesNeededFromTotalXP(totalXP, targetLevel) {
    const targetTotalXP = totalXPForLevel(targetLevel);
    const xpNeeded = targetTotalXP - totalXP;
    if (xpNeeded <= 0) return { badgesNeeded: 0, xpNeeded: 0 };
    return { badgesNeeded: Math.ceil(xpNeeded / XP_PER_BADGE), xpNeeded };
  }

  /**
   * Predicts the level after crafting N badges, using total XP.
   * @param {number} totalXP - User's total accumulated XP
   * @param {number} badgeCount - Number of badges to craft
   * @returns {{ newLevel: number, levelsGained: number, newTotalXP: number }}
   */
  function levelAfterCraftingFromTotalXP(totalXP, badgeCount) {
    const currentLevel = levelFromTotalXP(totalXP);
    const newTotalXP = totalXP + (badgeCount * XP_PER_BADGE);
    const newLevel = levelFromTotalXP(newTotalXP);
    return {
      newLevel,
      levelsGained: newLevel - currentLevel,
      newTotalXP
    };
  }

  return {
    XP_PER_BADGE,
    getXPForLevel,
    totalXPForLevel,
    xpForLevelRange,
    levelFromTotalXP,
    levelProgress,
    levelAfterCrafting,
    badgesNeededForLevel,
    badgesNeededFromTotalXP,
    levelAfterCraftingFromTotalXP
  };
})();
