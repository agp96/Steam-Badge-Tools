/**
 * Steam Badge Tools — Booster Pack Calculator
 * 
 * Calculates booster pack eligibility, drop rate bonuses,
 * and weekly booster estimates based on Steam level and game library.
 * 
 * Key facts:
 *   - Eligible when: own game + all card drops received + login weekly
 *   - Drop bonus: +20% per 10 Steam levels
 *   - Booster drops are lottery-based (triggered when someone else crafts)
 */

const SBT_Booster = (() => {
  'use strict';

  /**
   * Filters badges to find games eligible for booster packs.
   * @param {object[]} badges - Array of parsed badge objects
   * @returns {object[]} Badges that are booster-eligible
   */
  function getEligibleGames(badges) {
    return badges.filter(badge => badge.isBoosterEligible);
  }

  /**
   * Calculates the booster drop rate multiplier based on Steam level.
   * Every 10 levels adds +20% to the base drop chance.
   * @param {number} level - Current Steam level
   * @returns {{ multiplier: number, bonusPercent: number, description: string }}
   */
  function calculateDropBonus(level) {
    const bonusTiers = Math.floor(level / 10);
    const bonusPercent = bonusTiers * 20;
    const multiplier = 1 + (bonusPercent / 100);

    let description;
    if (bonusPercent === 0) {
      description = 'Base drop rate (no bonus)';
    } else {
      description = `+${bonusPercent}% bonus (${multiplier.toFixed(1)}x base rate)`;
    }

    return { multiplier, bonusPercent, description };
  }

  /**
   * Estimates weekly booster pack income (rough approximation).
   * @param {number} eligibleCount - Number of booster-eligible games
   * @param {number} level - Current Steam level
   * @returns {{ estimatedMin: number, estimatedMax: number, description: string }}
   */
  function estimateWeeklyBoosters(eligibleCount, level) {
    if (eligibleCount === 0) {
      return { estimatedMin: 0, estimatedMax: 0, description: 'No eligible games.' };
    }

    const { multiplier } = calculateDropBonus(level);
    const baseRateMin = 0.001;
    const baseRateMax = 0.005;
    const estimatedMin = Math.round((eligibleCount * baseRateMin * multiplier) * 100) / 100;
    const estimatedMax = Math.round((eligibleCount * baseRateMax * multiplier) * 100) / 100;

    const fmt = (n) => n < 1 ? n.toFixed(2) : n.toFixed(1);
    return {
      estimatedMin,
      estimatedMax,
      description: `~${fmt(estimatedMin)} – ${fmt(estimatedMax)} boosters/week (estimated)`
    };
  }

  /**
   * Compares drop bonus between current and target level.
   * @param {number} currentLevel
   * @param {number} targetLevel
   * @returns {object}
   */
  function compareBonusAtLevel(currentLevel, targetLevel) {
    const current = calculateDropBonus(currentLevel);
    const target = calculateDropBonus(targetLevel);
    return {
      currentBonus: current.bonusPercent,
      targetBonus: target.bonusPercent,
      improvement: target.bonusPercent - current.bonusPercent,
      currentMultiplier: current.multiplier,
      targetMultiplier: target.multiplier
    };
  }

  return {
    getEligibleGames,
    calculateDropBonus,
    estimateWeeklyBoosters,
    compareBonusAtLevel
  };
})();
