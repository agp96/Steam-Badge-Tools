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
    calculateDropBonus,
    compareBonusAtLevel
  };
})();
