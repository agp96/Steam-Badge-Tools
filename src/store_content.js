/**
 * Steam Badge Tools — Store Page Content Script
 * Single-row 7-block panel: .ODS | Cards & Booster | Best/Low | Fanatical | Bundles | Main | OpenCritic
 */

(async function SBT_StoreMain() {
  'use strict';

  const el = SBT_Utils.el;

  const PLATFORM_TAG_MAP = {
    'steam': { label: 'Steam', cls: 'sbt-plat-steam' },
    'epic games': { label: 'Epic', cls: 'sbt-plat-epic' },
    'epic': { label: 'Epic', cls: 'sbt-plat-epic' },
    'gog': { label: 'GOG', cls: 'sbt-plat-gog' },
    'xbox': { label: 'Xbox', cls: 'sbt-plat-xbox' },
    'rockstar': { label: 'Rockstar', cls: 'sbt-plat-rockstar' },
    'battle.net': { label: 'Battle.net', cls: 'sbt-plat-battlenet' },
    'meta': { label: 'Meta', cls: 'sbt-plat-meta' },
    'ea': { label: 'EA', cls: 'sbt-plat-ea' },
    'ubisoft': { label: 'Ubisoft', cls: 'sbt-plat-ubisoft' },
    'amazon': { label: 'Amazon', cls: 'sbt-plat-amazon' },
    'indiegala': { label: 'Indiegala', cls: 'sbt-plat-indiegala' }
  };

  const pathMatch = window.location.pathname.match(/\/app\/(\d+)/);
  const appId = pathMatch ? pathMatch[1] : null;

  const titleEl = document.querySelector('#appHubAppName, .apphub_AppName');
  const rawTitle = titleEl ? titleEl.textContent.trim() : '';

  if (!appId && !rawTitle) return;

  const cleanTitle = rawTitle
    .replace(/[®™©]/g, '')
    .replace(/\s*[-–—:]\s*(Standard|Deluxe|Collector's|Digital Deluxe|GOTY|Game of the Year|Enhanced|Definitive|Complete|Ultimate|Special|Premium|Legacy|Gold|Anniversary|Director's Cut|Remastered)\s*(Edition|Collection)?/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  const pageConfig = SBT_Utils.parseApplicationConfig();
  const storePriceEl = document.querySelector('.game_purchase_price, .discount_final_price');
  const storePriceCurrency = SBT_Utils.inferCurrencyFromText(storePriceEl ? storePriceEl.textContent : '');
  const currency = storePriceCurrency || pageConfig.expectedCurrency || 3;
  const country = pageConfig.country || 'ES';

  const hasTradingCardsInDom = Boolean(
    document.querySelector(
      'a[href*="category2=29"], a[href*="category2%3D29"], #category_block img[src*="ico_cards"], .game_area_details_specs_ctn img[src*="ico_cards"]'
    )
  );
  const isDlcPage = Boolean(document.querySelector('.game_area_dlc_bubble'));

  const [odsStatus, fanaticalResponse, marketResponse, appMetaResponse] = await Promise.all([
    browser.runtime.sendMessage({
      action: 'SBT_CHECK_ODS_GAME',
      rawTitle
    }).catch(() => ({ loaded: false, owned: false })),

    browser.runtime.sendMessage({
      action: 'SBT_GET_FANATICAL_PRICE',
      payload: { appId, cleanTitle, country, currency }
    }).catch(() => null),

    appId && (hasTradingCardsInDom || !isDlcPage)
      ? browser.runtime.sendMessage({
          action: 'SBT_GET_CARDS_AND_BOOSTER',
          appId,
          hasTradingCardsInDom,
          country,
          currency
        }).catch(() => null)
      : Promise.resolve({ success: true, data: { hasCards: hasTradingCardsInDom, totalCards: 0, boosterPrice: null } }),

    appId
      ? browser.runtime.sendMessage({
          action: 'SBT_GET_APP_METADATA',
          appId
        }).catch(() => null)
      : Promise.resolve(null)
  ]);

  const fanaticalPayload = (fanaticalResponse && fanaticalResponse.success && fanaticalResponse.data)
    ? fanaticalResponse.data
    : null;
  const fanaticalData = fanaticalPayload
    ? (Object.prototype.hasOwnProperty.call(fanaticalPayload, 'deal') ? fanaticalPayload.deal : fanaticalPayload)
    : null;
  const bundlesData = (fanaticalPayload && fanaticalPayload.bundles) ? fanaticalPayload.bundles : null;
  const bestPricesData = (fanaticalPayload && fanaticalPayload.bestPrices) ? fanaticalPayload.bestPrices : null;
  const marketData = (marketResponse && marketResponse.success && marketResponse.data)
    ? {
        ...marketResponse.data,
        hasCards: Boolean(marketResponse.data.hasCards || hasTradingCardsInDom)
      }
    : { hasCards: hasTradingCardsInDom, totalCards: 0, boosterPrice: null };
  const appMetaData = (appMetaResponse && appMetaResponse.success && appMetaResponse.data)
    ? appMetaResponse.data
    : { hltb: null, opencritic: null };

  renderStoreBox(fanaticalData, odsStatus || { loaded: false, owned: false }, marketData, appMetaData, bundlesData, bestPricesData);

  function formatDurationMinutes(minutes) {
    if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) return null;
    if (minutes < 60) {
      return Math.round(minutes) + 'm';
    }
    const hours = minutes / 60;
    if (hours >= 100) {
      return Math.round(hours) + 'h';
    }
    return (Math.round(hours * 10) / 10).toString().replace(/\.0$/, '') + 'h';
  }

  function getOpenCriticTierClass(verdict) {
    const key = String(verdict || '').trim().toLowerCase();
    if (key === 'mighty') return 'sbt-oc-mighty';
    if (key === 'strong') return 'sbt-oc-strong';
    if (key === 'fair') return 'sbt-oc-fair';
    if (key === 'weak') return 'sbt-oc-weak';
    return 'sbt-oc-neutral';
  }

  function getPlatformTagMeta(platform) {
    const raw = String(platform || '').trim();
    const key = raw.toLowerCase();
    return PLATFORM_TAG_MAP[key] || { label: raw, cls: 'sbt-plat-default' };
  }

  function formatShortDate(isoStr) {
    if (!isoStr || typeof isoStr !== 'string') return '';
    const ms = Date.parse(isoStr);
    if (!Number.isFinite(ms)) return '';
    try {
      return new Date(ms).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
    } catch (e) {
      return isoStr.slice(0, 7);
    }
  }

  function renderStoreBox(fanatical, ods, market, appMeta, bundles, bestPrices) {
    const existing = document.getElementById('sbt-store-panel');
    if (existing) existing.remove();

    const purchaseArea = document.querySelector('#game_area_purchase .game_area_purchase_game_wrapper, #game_area_purchase .game_area_purchase_game, #game_area_purchase');
    if (!purchaseArea) return;

    const panel = el('div', 'sbt-store-panel');
    panel.id = 'sbt-store-panel';

    // ══════════════════════════════════════════════
    // COLUMN 1: .ODS Library
    // ══════════════════════════════════════════════
    const colOds = el('div', 'sbt-store-col sbt-store-col-ods');

    if (!ods.loaded) {
      const odsStatusEl = el('div', 'sbt-store-ods-status sbt-status-not-loaded', '📚 .ODS unlinked');
      odsStatusEl.title = '.ODS library not linked';
      colOds.appendChild(odsStatusEl);
    } else if (ods.owned) {
      const platforms = Array.isArray(ods.platforms) ? ods.platforms : [];
      const tagsRow = el('div', 'sbt-ods-tags');
      tagsRow.title = `In your .ODS library: ${platforms.join(' · ')}`;
      for (const platform of platforms) {
        const meta = getPlatformTagMeta(platform);
        const tag = el('span', `sbt-ods-tag ${meta.cls}`, meta.label);
        tag.title = `Owned on ${platform}`;
        tagsRow.appendChild(tag);
      }
      colOds.appendChild(tagsRow);
    } else {
      const odsStatusEl = el('div', 'sbt-store-ods-status sbt-status-not-owned', '❌ Not in .ODS');
      odsStatusEl.title = `Not found in your .ODS library (${ods.totalGames} games)`;
      colOds.appendChild(odsStatusEl);
    }

    const controlsRow = el('div', 'sbt-store-ods-controls');

    const linkDriveBtn = el('button', 'sbt-ods-action-btn', ods.hasUrl ? '🔄 Sync' : '🔗 Drive');
    linkDriveBtn.title = ods.hasUrl ? 'Sync shared Drive .ods file' : 'Link shared Drive .ods file';
    linkDriveBtn.addEventListener('click', async () => {
      const stored = await browser.storage.local.get(['sbt_drive_url', 'sbt_onedrive_url']);
      const url = prompt(
        'Paste the shared Drive link to your .ods file:',
        stored.sbt_drive_url || stored.sbt_onedrive_url || ''
      );
      if (!url) return;

      linkDriveBtn.textContent = '⏳...';
      try {
        const res = await browser.runtime.sendMessage({
          action: 'SBT_SYNC_DRIVE_URL',
          url
        });

        if (res && res.success) {
          const updatedOds = await browser.runtime.sendMessage({ action: 'SBT_CHECK_ODS_GAME', rawTitle });
          renderStoreBox(fanatical, updatedOds, market, appMeta, bundles, bestPrices);
          return;
        }
        alert(`Could not download from that link (${res?.error || 'Error'}).`);
      } catch (err) {
        alert(`Could not download from that link (${err?.message || 'Error'}).`);
      }
      linkDriveBtn.textContent = ods.hasUrl ? '🔄 Sync' : '🔗 Drive';
    });
    controlsRow.appendChild(linkDriveBtn);

    const fileBtn = el('button', 'sbt-ods-action-btn', '📂 File');
    fileBtn.title = 'Load local .ods library file';
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.ods';
    fileInput.style.display = 'none';

    fileBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      fileBtn.textContent = '⏳...';

      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const base64 = String(reader.result || '').split(',')[1] || '';
          const res = await browser.runtime.sendMessage({
            action: 'SBT_PARSE_ODS_BASE64',
            base64
          });
          if (res && res.success) {
            const updatedOds = await browser.runtime.sendMessage({ action: 'SBT_CHECK_ODS_GAME', rawTitle });
            renderStoreBox(fanatical, updatedOds, market, appMeta, bundles, bestPrices);
          } else {
            fileBtn.textContent = '⚠️ Error';
          }
        } catch (err) {
          fileBtn.textContent = '⚠️ Error';
        } finally {
          fileInput.value = '';
        }
      };
      reader.onerror = () => {
        fileBtn.textContent = '⚠️ Error';
        fileInput.value = '';
      };
      reader.readAsDataURL(file);
    });

    controlsRow.appendChild(fileBtn);
    controlsRow.appendChild(fileInput);
    colOds.appendChild(controlsRow);

    // ══════════════════════════════════════════════
    // COLUMN 2: Cards & Booster Pack
    // ══════════════════════════════════════════════
    const colCards = el('div', 'sbt-store-col sbt-store-col-cards');

    if (market && market.hasCards) {
      const countRow = el('div', 'sbt-store-ods-status sbt-cards-yes');
      countRow.textContent = market.totalCards > 0
        ? `🃏 ${market.totalCards} cards`
        : '🃏 Has cards';
      colCards.appendChild(countRow);

      const boosterRow = el('div', 'sbt-store-cards-info');
      if (market.boosterPrice) {
        boosterRow.appendChild(el('span', '', 'Booster: '));
        const boosterLink = el('a', 'sbt-booster-price-link', market.boosterPrice);
        if (market.boosterMarketUrl) {
          boosterLink.href = market.boosterMarketUrl;
          boosterLink.target = '_blank';
          boosterLink.rel = 'noopener noreferrer';
        }
        const boosterTooltipParts = ['View Booster Pack on Steam Community Market'];
        if (typeof market.boosterBuyOrderCount === 'number' && market.boosterBuyOrderCount > 0) {
          boosterTooltipParts.push(market.boosterBuyOrderCount.toLocaleString() + ' buy orders at this price');
        }
        if (typeof market.boosterTotalBuyOrders === 'number' && market.boosterTotalBuyOrders > 0) {
          boosterTooltipParts.push(market.boosterTotalBuyOrders.toLocaleString() + ' total buy orders');
        }
        boosterLink.title = boosterTooltipParts.join(' · ');
        boosterRow.appendChild(boosterLink);

        if (typeof market.boosterBuyOrderCount === 'number' && market.boosterBuyOrderCount > 0) {
          const qtySpan = el('span', 'sbt-booster-qty', ` (${market.boosterBuyOrderCount.toLocaleString()})`);
          qtySpan.title = boosterTooltipParts.join(' · ');
          boosterRow.appendChild(qtySpan);
        }
      } else {
        const noneEl = el('span', 'sbt-cards-muted', 'Booster: none');
        noneEl.title = 'Booster Pack: no active listings';
        boosterRow.appendChild(noneEl);
      }
      colCards.appendChild(boosterRow);
    } else {
      const noCardsRow = el('div', 'sbt-store-ods-status sbt-cards-no', '🚫 No cards');
      noCardsRow.title = 'No Steam trading cards';
      colCards.appendChild(noCardsRow);
    }

    // ══════════════════════════════════════════════
    // BLOCK 3: Best / Low (ITAD)
    // ══════════════════════════════════════════════
    const colBest = el('div', 'sbt-store-col sbt-store-col-best');

    const bestCurrentRow = el('div', 'sbt-best-row');
    bestCurrentRow.appendChild(el('span', 'sbt-best-label', 'Best:'));
    if (bestPrices && bestPrices.current && bestPrices.current.price) {
      const cur = bestPrices.current;
      const curTips = [`Best Price Now: ${cur.price}`];
      if (cur.cut > 0) curTips.push(`-${cur.cut}%`);
      if (cur.shop) curTips.push(cur.shop);
      if (cur.voucher) curTips.push(`Voucher: ${cur.voucher}`);
      const curUrl = cur.url || bestPrices.infoUrl;
      const curNode = curUrl
        ? el('a', 'sbt-best-current sbt-best-link', cur.price)
        : el('span', 'sbt-best-current', cur.price);
      if (curUrl) {
        curNode.href = curUrl;
        curNode.target = '_blank';
        curNode.rel = 'noopener noreferrer';
      }
      bestCurrentRow.title = curTips.join(' · ');
      bestCurrentRow.appendChild(curNode);
    } else {
      bestCurrentRow.title = 'Best Price Now unavailable';
      bestCurrentRow.appendChild(el('span', 'sbt-store-na', 'N/A'));
    }
    colBest.appendChild(bestCurrentRow);

    const bestLowRow = el('div', 'sbt-best-row');
    bestLowRow.appendChild(el('span', 'sbt-best-label', 'Low:'));
    if (bestPrices && bestPrices.lowest && bestPrices.lowest.price) {
      const low = bestPrices.lowest;
      const lowTips = [`Low Price Ever: ${low.price}`];
      if (low.cut > 0) lowTips.push(`-${low.cut}%`);
      if (low.shop) lowTips.push(low.shop);
      const lowDt = formatShortDate(low.timestamp);
      if (lowDt) lowTips.push(lowDt);
      const lowUrl = bestPrices.historyUrl || bestPrices.infoUrl;
      const lowNode = lowUrl
        ? el('a', 'sbt-best-low sbt-best-link', low.price)
        : el('span', 'sbt-best-low', low.price);
      if (lowUrl) {
        lowNode.href = lowUrl;
        lowNode.target = '_blank';
        lowNode.rel = 'noopener noreferrer';
      }
      bestLowRow.title = lowTips.join(' · ');
      bestLowRow.appendChild(lowNode);
    } else {
      bestLowRow.title = 'Low Price Ever unavailable';
      bestLowRow.appendChild(el('span', 'sbt-store-na', 'N/A'));
    }
    colBest.appendChild(bestLowRow);

    // ══════════════════════════════════════════════
    // ROW 2, COL 2: Fanatical (% right beside tag, price below)
    // ══════════════════════════════════════════════
    const colFanatical = el('div', 'sbt-store-col sbt-store-col-fanatical');

    const fanTopRow = el('div', 'sbt-store-meta-row sbt-fanatical-top-row');
    fanTopRow.appendChild(el('span', 'sbt-fanatical-brand-tag', 'FANATICAL'));
    if (fanatical && fanatical.isOnSale && fanatical.discountPercent > 0) {
      fanTopRow.appendChild(el('span', 'sbt-fanatical-discount', `-${fanatical.discountPercent}%`));
    }
    colFanatical.appendChild(fanTopRow);

    const fanBottomRow = el('div', 'sbt-fanatical-bottom-row');
    if (fanatical) {
      const priceGroup = el('div', 'sbt-fanatical-price-group');
      const tooltipParts = [];
      if (fanatical.lowestPrice) tooltipParts.push(`Historical low on Fanatical: ${fanatical.lowestPrice}`);
      if (fanatical.voucher) tooltipParts.push(`Voucher: ${fanatical.voucher}`);
      if (tooltipParts.length === 0) tooltipParts.push('View deal on Fanatical');

      if (fanatical.isOnSale && fanatical.discountPercent > 0) {
        priceGroup.appendChild(el('span', 'sbt-fanatical-retail', fanatical.retailPrice));
      }

      const priceNode = fanatical.url
        ? el('a', 'sbt-fanatical-current sbt-fanatical-current-link', fanatical.currentPrice)
        : el('span', 'sbt-fanatical-current', fanatical.currentPrice);
      if (fanatical.url) {
        priceNode.href = fanatical.url;
        priceNode.target = '_blank';
        priceNode.rel = 'noopener noreferrer';
      }
      priceNode.title = tooltipParts.join(' · ');
      priceGroup.appendChild(priceNode);
      fanBottomRow.appendChild(priceGroup);
    } else {
      const noDealEl = el('span', 'sbt-store-na', 'N/A');
      noDealEl.title = 'Not available on Fanatical';
      fanBottomRow.appendChild(noDealEl);
    }
    colFanatical.appendChild(fanBottomRow);

    // ══════════════════════════════════════════════
    // ROW 2, COL 3: ITAD Bundles
    // ══════════════════════════════════════════════
    const colBundles = el('div', 'sbt-store-col sbt-store-col-bundles');
    const bundleTagCls = (bundles && bundles.activeCount > 0)
      ? 'sbt-bundle-brand-tag sbt-bundle-tag-active'
      : 'sbt-bundle-brand-tag';
    const bundleTopRow = el('div', 'sbt-store-meta-row');
    bundleTopRow.appendChild(el('span', bundleTagCls, 'BUNDLES'));
    colBundles.appendChild(bundleTopRow);

    const bundleValRow = el('div', 'sbt-store-col-value');
    if (bundles && bundles.activeCount > 0) {
      const firstActive = bundles.activeBundles && bundles.activeBundles[0];
      const label = bundles.activeCount > 1 ? `Active (${bundles.activeCount})` : 'Active';
      const targetUrl = (firstActive && firstActive.url) || bundles.infoUrl;
      const tipLines = bundles.activeBundles.map((b) => {
        const bits = [b.title];
        if (b.store) bits.push(b.store);
        return bits.join(' · ');
      });
      if (bundles.totalCount > bundles.activeCount) {
        tipLines.push(`${bundles.totalCount} total bundles (ITAD)`);
      }
      colBundles.title = 'Currently in bundle: ' + tipLines.join(' | ');

      const linkNode = targetUrl
        ? el('a', 'sbt-bundle-status sbt-bundle-active', label)
        : el('span', 'sbt-bundle-status sbt-bundle-active', label);
      if (targetUrl) {
        linkNode.href = targetUrl;
        linkNode.target = '_blank';
        linkNode.rel = 'noopener noreferrer';
      }
      bundleValRow.appendChild(linkNode);
    } else if (bundles && bundles.totalCount > 0) {
      const label = `${bundles.totalCount} past`;
      const targetUrl = bundles.infoUrl || (bundles.latestPast && bundles.latestPast.url);
      const tipParts = [`Bundled ${bundles.totalCount} ${bundles.totalCount === 1 ? 'time' : 'times'} (ITAD)`];
      if (bundles.latestPast) {
        const lastBits = [bundles.latestPast.title];
        if (bundles.latestPast.store) lastBits.push(bundles.latestPast.store);
        const dt = formatShortDate(bundles.latestPast.expiry);
        if (dt) lastBits.push(dt);
        tipParts.push('Last: ' + lastBits.join(' · '));
      }
      colBundles.title = tipParts.join(' — ');

      const linkNode = targetUrl
        ? el('a', 'sbt-bundle-status sbt-bundle-past', label)
        : el('span', 'sbt-bundle-status sbt-bundle-past', label);
      if (targetUrl) {
        linkNode.href = targetUrl;
        linkNode.target = '_blank';
        linkNode.rel = 'noopener noreferrer';
      }
      bundleValRow.appendChild(linkNode);
    } else if (bundles) {
      colBundles.title = 'Never bundled (IsThereAnyDeal)';
      if (bundles.infoUrl) {
        const linkNode = el('a', 'sbt-store-na sbt-bundle-none-link', 'None');
        linkNode.href = bundles.infoUrl;
        linkNode.target = '_blank';
        linkNode.rel = 'noopener noreferrer';
        bundleValRow.appendChild(linkNode);
      } else {
        bundleValRow.appendChild(el('span', 'sbt-store-na', 'None'));
      }
    } else {
      colBundles.title = 'Bundle info unavailable';
      bundleValRow.appendChild(el('span', 'sbt-store-na', 'N/A'));
    }
    colBundles.appendChild(bundleValRow);

    // ══════════════════════════════════════════════
    // COLUMN 4: Game Duration (HowLongToBeat)
    // ══════════════════════════════════════════════
    const colHltb = el('div', 'sbt-store-col sbt-store-col-hltb');
    const hltb = appMeta && appMeta.hltb;

    const storyStr = hltb ? formatDurationMinutes(hltb.story) : null;
    const extrasStr = hltb ? formatDurationMinutes(hltb.extras) : null;
    const completeStr = hltb ? formatDurationMinutes(hltb.complete) : null;

    let hltbLabel = '⏱ Main';
    let hltbValue = null;
    if (storyStr) {
      hltbLabel = '⏱ Main';
      hltbValue = storyStr;
    } else if (extrasStr) {
      hltbLabel = '⏱ Extras';
      hltbValue = extrasStr;
    } else if (completeStr) {
      hltbLabel = '⏱ Comp.';
      hltbValue = completeStr;
    }

    const hltbTooltipParts = [];
    if (storyStr) hltbTooltipParts.push(`Main Story: ${storyStr}`);
    if (extrasStr) hltbTooltipParts.push(`Main + Extras: ${extrasStr}`);
    if (completeStr) hltbTooltipParts.push(`Completionist: ${completeStr}`);
    const hltbTooltip = hltbTooltipParts.length > 0
      ? hltbTooltipParts.join(' · ')
      : 'Duration not available on HowLongToBeat';

    colHltb.title = hltbTooltip;
    colHltb.appendChild(el('div', 'sbt-store-col-label', hltbLabel));

    const hltbValRow = el('div', 'sbt-store-col-value');
    if (hltbValue) {
      const valNode = (hltb && hltb.url)
        ? el('a', 'sbt-hltb-link', hltbValue)
        : el('span', 'sbt-hltb-val', hltbValue);
      if (hltb && hltb.url) {
        valNode.href = hltb.url;
        valNode.target = '_blank';
        valNode.rel = 'noopener noreferrer';
      }
      hltbValRow.appendChild(valNode);
    } else {
      hltbValRow.appendChild(el('span', 'sbt-store-na', 'N/A'));
    }
    colHltb.appendChild(hltbValRow);

    // ══════════════════════════════════════════════
    // COLUMN 5: OpenCritic Score
    // ══════════════════════════════════════════════
    const colOpenCritic = el('div', 'sbt-store-col sbt-store-col-opencritic');
    const oc = appMeta && appMeta.opencritic;

    const ocLabelRow = el('div', 'sbt-store-meta-row');
    ocLabelRow.appendChild(el('span', 'sbt-oc-brand-tag', 'OPENCRITIC'));
    colOpenCritic.appendChild(ocLabelRow);

    const ocValRow = el('div', 'sbt-store-col-value sbt-oc-val-row');
    if (oc && typeof oc.score === 'number') {
      const tierCls = getOpenCriticTierClass(oc.verdict);
      colOpenCritic.title = oc.verdict
        ? `OpenCritic: ${oc.score} (${oc.verdict})`
        : `OpenCritic: ${oc.score}`;

      const scoreNode = oc.url
        ? el('a', `sbt-oc-score ${tierCls}`, String(oc.score))
        : el('span', `sbt-oc-score ${tierCls}`, String(oc.score));
      if (oc.url) {
        scoreNode.href = oc.url;
        scoreNode.target = '_blank';
        scoreNode.rel = 'noopener noreferrer';
      }
      ocValRow.appendChild(scoreNode);
    } else {
      colOpenCritic.title = 'OpenCritic score not available';
      ocValRow.appendChild(el('span', 'sbt-store-na', 'N/A'));
    }
    colOpenCritic.appendChild(ocValRow);

    panel.appendChild(colOds);
    panel.appendChild(el('div', 'sbt-store-divider'));
    panel.appendChild(colCards);
    panel.appendChild(el('div', 'sbt-store-divider'));
    panel.appendChild(colBest);
    panel.appendChild(el('div', 'sbt-store-divider'));
    panel.appendChild(colFanatical);
    panel.appendChild(el('div', 'sbt-store-divider'));
    panel.appendChild(colBundles);
    panel.appendChild(el('div', 'sbt-store-divider'));
    panel.appendChild(colHltb);
    panel.appendChild(el('div', 'sbt-store-divider'));
    panel.appendChild(colOpenCritic);

    if (purchaseArea.id === 'game_area_purchase') {
      purchaseArea.insertBefore(panel, purchaseArea.firstChild);
    } else {
      purchaseArea.parentNode.insertBefore(panel, purchaseArea);
    }
  }
})();
