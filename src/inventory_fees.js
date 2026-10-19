/**
 * Steam Badge Tools - Inventory Fees & Currency Utility
 * 
 * Accurately implements Steam Community Market fee calculation logic.
 * Handles parsing between formatted currency strings and integer cents,
 * and computes fee breakdown for buyer price and seller received amount.
 */

const SBT_Fees = (() => {
  'use strict';

  const DEFAULT_CURRENCY_SYMBOL = '\u20AC'; // Euro symbol €

  /**
   * Converts any price string returned by Steam priceoverview or inputs to integer cents.
   * @param {string|number} priceStr
   * @returns {number} Cents as integer (>= 0)
   */
  function parseSteamPriceToCents(priceStr) {
    if (typeof priceStr === 'number') {
      return Math.max(0, Math.round(priceStr));
    }
    if (!priceStr || typeof priceStr !== 'string') {
      return 0;
    }

    let cleaned = priceStr.trim();
    // Decode HTML entities (e.g., &#8364; for euro, &euro;, etc.)
    cleaned = cleaned.replace(/&#(\d+);/g, (m, dec) => String.fromCharCode(dec));
    cleaned = cleaned.replace(/&[a-zA-Z]+;/g, '');
    cleaned = cleaned.replace(/,--/g, ',00').replace(/\.--/g, '.00');
    cleaned = cleaned.replace(/[^0-9.,-]/g, '');
    if (!cleaned) return 0;

    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');

    let standardNumStr = cleaned;
    if (lastComma !== -1 && lastDot !== -1) {
      if (lastComma > lastDot) {
        standardNumStr = cleaned.replace(/\./g, '').replace(',', '.');
      } else {
        standardNumStr = cleaned.replace(/,/g, '');
      }
    } else if (lastComma !== -1) {
      standardNumStr = cleaned.replace(',', '.');
    }

    const floatVal = parseFloat(standardNumStr);
    if (Number.isNaN(floatVal) || floatVal < 0) {
      return 0;
    }

    return Math.round(floatVal * 100);
  }

  /**
   * Formats integer cents back to readable currency string (e.g. "0.05 €").
   * @param {number} cents
   * @param {string} [currencySymbol=DEFAULT_CURRENCY_SYMBOL]
   * @returns {string}
   */
  function formatCentsToCurrency(cents, currencySymbol = DEFAULT_CURRENCY_SYMBOL) {
    const safeCents = Math.max(0, Math.round(Number(cents) || 0));
    const units = (safeCents / 100).toFixed(2);
    return currencySymbol ? (units + ' ' + currencySymbol) : units;
  }

  /**
   * Calculates what the buyer pays from what the seller receives (in integer cents).
   * @param {number} receivedAmount - In cents
   * @param {number|null} [publisherFeeRate=null] - Item publisher fee rate
   * @param {object} [walletInfo={}] - Steam wallet info
   * @returns {{ receivedAmount: number, steamFee: number, publisherFee: number, fees: number, buyerPays: number }}
   */
  function calculateAmountToSendForDesiredReceivedAmount(receivedAmount, publisherFeeRate = null, walletInfo = {}) {
    const safeReceived = Math.max(0, Math.round(Number(receivedAmount) || 0));
    if (safeReceived <= 0) {
      return { receivedAmount: 0, steamFee: 0, publisherFee: 0, fees: 0, buyerPays: 0 };
    }

    const steamRate = Number(walletInfo.wallet_fee_percent ?? 0.05);
    const steamMinimum = Number(walletInfo.wallet_fee_minimum ?? 1);
    const steamBase = Number(walletInfo.wallet_fee_base ?? 0);

    const defaultPubRate = Number(walletInfo.wallet_publisher_fee_percent_default ?? 0.10);
    const pubRate = (publisherFeeRate !== null && publisherFeeRate !== undefined && !Number.isNaN(Number(publisherFeeRate)))
      ? Number(publisherFeeRate)
      : defaultPubRate;

    const steamFee = Math.floor(Math.max(safeReceived * steamRate, steamMinimum) + steamBase);
    const publisherFee = pubRate > 0 ? Math.floor(Math.max(safeReceived * pubRate, 1)) : 0;
    const totalFees = steamFee + publisherFee;

    return {
      receivedAmount: safeReceived,
      steamFee,
      publisherFee,
      fees: totalFees,
      buyerPays: safeReceived + totalFees
    };
  }

  /**
   * Iterative inverse calculation: computes what the seller receives given the total buyer price in cents.
   * @param {number} buyerPriceCents - In cents
   * @param {number|null} [publisherFeeRate=null] - Custom publisher fee
   * @param {object} [walletInfo={}] - Steam wallet info
   * @returns {{ receivedAmount: number, steamFee: number, publisherFee: number, fees: number, buyerPays: number }}
   */
  function calculateFeeFromBuyerPrice(buyerPriceCents, publisherFeeRate = null, walletInfo = {}) {
    const safeBuyerPrice = Math.max(0, Math.round(Number(buyerPriceCents) || 0));
    if (safeBuyerPrice <= 2) {
      return {
        receivedAmount: safeBuyerPrice > 0 ? 1 : 0,
        steamFee: safeBuyerPrice >= 2 ? 1 : 0,
        publisherFee: safeBuyerPrice >= 3 ? 1 : 0,
        fees: safeBuyerPrice > 1 ? safeBuyerPrice - 1 : 0,
        buyerPays: safeBuyerPrice
      };
    }

    const steamRate = Number(walletInfo.wallet_fee_percent ?? 0.05);
    const steamBase = Number(walletInfo.wallet_fee_base ?? 0);
    const defaultPubRate = Number(walletInfo.wallet_publisher_fee_percent_default ?? 0.10);
    const pubRate = (publisherFeeRate !== null && publisherFeeRate !== undefined && !Number.isNaN(Number(publisherFeeRate)))
      ? Number(publisherFeeRate)
      : defaultPubRate;

    let received = Math.floor((safeBuyerPrice - steamBase) / (steamRate + pubRate + 1));
    let result = calculateAmountToSendForDesiredReceivedAmount(received, pubRate, walletInfo);
    let undershot = false;

    for (let i = 0; i < 25; i++) {
      if (result.buyerPays === safeBuyerPrice) {
        return result;
      }

      if (result.buyerPays > safeBuyerPrice) {
        if (undershot) {
          const adjusted = calculateAmountToSendForDesiredReceivedAmount(received - 1, pubRate, walletInfo);
          const diff = safeBuyerPrice - adjusted.buyerPays;
          return {
            receivedAmount: adjusted.receivedAmount,
            steamFee: adjusted.steamFee + diff,
            publisherFee: adjusted.publisherFee,
            fees: adjusted.fees + diff,
            buyerPays: safeBuyerPrice
          };
        }
        received--;
      } else {
        undershot = true;
        received++;
      }
      result = calculateAmountToSendForDesiredReceivedAmount(received, pubRate, walletInfo);
    }

    return result;
  }

  return {
    DEFAULT_CURRENCY_SYMBOL,
    parseSteamPriceToCents,
    formatCentsToCurrency,
    calculateAmountToSendForDesiredReceivedAmount,
    calculateFeeFromBuyerPrice
  };
})();
