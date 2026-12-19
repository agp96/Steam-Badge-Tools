# Steam Badge Tools

A Firefox WebExtension (Manifest V3) providing badge analytics, level/XP calculation, sequential mass badge crafting, booster pack eligibility insights, trading card lowest sell prices on gamecard pages, Steam Trade Matcher (STM) bot card lookup with optional local ArchiSteamFarm (ASF) integration, inventory mass selling with Steam fee calculations, and a single-row Steam Store panel with `.ods` game library tags, trading card/booster pack prices & buy order counts, IsThereAnyDeal best/low prices & bundles, Fanatical deals, HowLongToBeat durations, and OpenCritic scores.

## Features

### 1. Steam Badges Page (`steamcommunity.com/id/*/badges*`, `steamcommunity.com/profiles/*/badges*`, `steamcommunity.com/my/badges*`)
Injects a collapsible **Steam Badge Tools** panel directly on your Steam Badges page:
- **Full Multi-Page Badge Aggregation**: Fetches all paginated badge pages (`?p=...`) in bounded concurrent batches to report total games, total crafted badges, and badges currently ready to craft (supports both English and Spanish Steam UI text).
- **Level & XP Calculator**:
  - Uses Steam's 10-level XP bracket formula (`100 XP` per level for 1–10, `200 XP` for 11–20, etc.) and your total XP to show progress to the next level and your projected level after crafting all ready badges.
  - Includes an interactive **Target Level** calculator showing how many badges (`100 XP` each) and total XP are required, plus the resulting booster drop-rate improvement.
- **Booster Pack Eligibility & Drop Rate Bonus**:
  - Fetches your eligible games from Steam's `/my/ajaxgetboostereligibility/` endpoint on your own profile.
  - Calculates your level-based booster drop rate bonus (`+20%` per 10 Steam levels).
  - Provides sortable inline dropdowns (by Name, Level, or Cards) for both ready-to-craft badges and booster-eligible games.
- **Sequential Mass Crafter**:
  - Crafts all ready badges via Steam's `/ajaxcraftbadge/` endpoint using your active browser session, with a `1.5s` delay between requests, confirmation modal, live progress bar, per-game status log, and abort support.
- **ArchiSteamFarm (ASF) IPC & STM Bot Card Finder**:
  - Connects optionally to a local ArchiSteamFarm IPC instance (default `http://127.0.0.1:1242`, optional `IPCPassword`, configurable bot name) to verify bot status with detailed error reporting.
  - Fetches the official ASF STM bot listing (`asf.justarchi.net/Api/Listing/Bots`, filtering for 1:1 normal card trade bots) and scans bot inventories in batches of 5 (paginated up to `2000` items/page, `2.5s` delay between bots, respecting HTTP 429 rate limits).
  - Caches discovered bot inventories locally in `browser.storage.local` (24-hour per-bot refresh TTL) and displays direct Steam 1:1 trade offer links for any game in your badge list.

### 2. Steam Gamecards Pages (`steamcommunity.com/id/*/gamecards/*`, `steamcommunity.com/profiles/*/gamecards/*`, `steamcommunity.com/my/gamecards/*`)
Displays the lowest active sell price for every trading card (owned and unowned) directly below each card's subtitle in the badge grid, as well as in the cards-to-collect list:
- **Orderbook-First Price Lookup**: Queries Steam's `/market/orderbook` endpoint using your active session (with retry plus `/market/priceoverview/` and listing histogram fallbacks, including `totalListings` parsing from `sell_order_summary`) to display `price (available · listed)` (prioritizing missing cards and deduplicating shared cards).
- **Estimated Missing & Full Set Totals**: Aggregates the lowest sell prices of missing cards and the full set into a summary bar above the card grid with session caching (`10m` TTL for complete results, `1m` TTL for partial results missing listing counts) and a manual refresh button.

### 3. Steam Inventory Mass Seller (`steamcommunity.com/id/*/inventory*`, `steamcommunity.com/profiles/*/inventory*`)
Adds a toolbar and a mass-listing workflow to your Steam Inventory:
- **Selection Mode & Range Selection**: Toggle **Quick Sell / Select Mode** to click items or `Shift+Click` ranges across inventory tabs, **Select Visible Marketable**, or **Deselect All**.
- **On-Demand Market Price Lookup**: Fetches Steam Community Market prices when opening the **Prepare Sale** modal via `/market/orderbook` first (with `/market/priceoverview/` and listing histogram fallbacks), session caching, and polite delays between unique items (`appid + market_hash_name`).
- **Accurate Steam Fee Breakdown & Safety Guard**: Computes buyer-pays ↔ seller-receives integer-cent math (Steam fee + publisher fee) across Steam wallet currencies and blocks confirmation while included items are still loading prices.
- **Batch Listing Modal**:
  - Edit individual buyer prices, sort by Market Price, filter to minimum-price items, or use **Match Market Price** and **Quick Undercut (-0.01)** adjustments.
  - Displays total gross/net profit and sells selected items sequentially via `/market/sellitem/` (`1.35s` delay) with live progress, mobile confirmation notices, and cancellation support.

### 4. Steam Store App Pages (`store.steampowered.com/app/*`)
Injects a single-row bar above the purchase area (`#game_area_purchase`) with 7 blocks (`.ods` Library | Cards & Booster | Best/Low | Fanatical | Bundles | Main (HLTB) | OpenCritic):
1. **`.ods` Game Library Checker**:
   - Checks whether you already own the game across multiple platforms (shown as color-coded store tags: dark blue **Steam**, black **Epic**, violet **GOG**, green **Xbox**, etc.) by parsing an OpenDocument Spreadsheet (`.ods`) from a local file upload or a shared **Drive** link (Google Drive, Google Sheets exported as `.ods`, or OneDrive — auto-synced every 6 hours).
   - Normalizes titles, strips edition suffixes/diacritics, expands common acronyms (`GTA`, `COD`, `TESO`, `SWTOR`), and preserves numeric sequel distinctions.
2. **Trading Cards & Booster Pack Market Info**:
   - Detects trading card support, fetches the total number of normal trading cards, and looks up the Booster Pack's highest buy order plus buy order count at that price (with lowest sell fallback) via Steam's `/market/actions`, `/market/orderbook`, and `/market/priceoverview/` endpoints using your store region/currency, with a direct link to the Steam Market listing.
3. **ITAD Best Current Price & Historical Low**:
   - Queries `api.augmentedsteam.com/prices/v2` across all authorized stores to show `Best:` (clickable best current price with `Best Price Now`, shop, discount, and voucher tooltip) and `Low:` (global historical low linked to ITAD price history with `Low Price Ever`, shop, discount, and date tooltip).
4. **Fanatical Price Checker**:
   - Displays the `FANATICAL` tag with any active discount percentage right beside it and the clickable Fanatical price (plus original price when on sale and historical low/voucher tooltip) underneath, using CheapShark + Frankfurter USD→EUR as fallback.
5. **ITAD Bundles**:
   - Shows whether the game is currently in an active bundle (`Active` / `Active (N)`), how many times it has been bundled before (`N past`), or `None`, linking to the clean IsThereAnyDeal bundle/game info page with details in the tooltip.
6. **HowLongToBeat Main Story Duration**:
   - Queries `api.augmentedsteam.com/app/{appId}/v2` (cached `6h`) to show `⏱ Main` duration (falling back to `Extras`/`Comp.` if needed), with full Main Story/Main + Extras/Completionist tooltip and a link to HowLongToBeat.
7. **OpenCritic Score**:
   - Displays the tier-colored OpenCritic numeric score (with tier in the tooltip) from `api.augmentedsteam.com/app/{appId}/v2` and a direct link to OpenCritic.

## Installation (Firefox)

Requirements: **Firefox 140.0+** (or **Firefox for Android 142.0+**), as specified in [`manifest.json`](manifest.json).

### Load as a Temporary Add-on (from source)
1. Clone or download this repository.
2. Open Firefox and navigate to `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on...**.
4. Select [`manifest.json`](manifest.json) from the repository root.

### Using `web-ext`
You can also run or package the extension locally using Mozilla's `web-ext` CLI from the project root:
```bash
web-ext run
web-ext build
```
`web-ext build` outputs a `.zip`/`.xpi` package into `web-ext-artifacts/` (note that standard Firefox Release requires add-ons to be signed by AMO unless running Firefox Developer Edition, Nightly, or loading temporarily via `about:debugging`).

## `.ods` Library Spreadsheet Layout

The native `.ods` parser in [`src/ods_parser.js`](src/ods_parser.js) reads `content.xml` directly using the browser's built-in `DecompressionStream` and `DOMParser` (no external libraries). It expects games organized across the following columns:

| Column | Platform(s) |
| :--- | :--- |
| **A** (index `0`) | Xbox |
| **E** (index `4`) | Steam |
| **I** (index `8`) | Epic Games |
| **L** (index `11`) | Section-headed: `Rockstar`, `Battle.net`, `Meta`, `EA`, `Ubisoft`, `Amazon` |
| **P** (index `15`) | Section-headed: `Indiegala` (default), `GOG` |

> **Drive Sync Tip**:
> - **Google Drive / Google Sheets**: Share the `.ods` file or Google Sheet as **Anyone with the link** (Viewer) and paste the share link when clicking **🔗 Drive**.
> - **OneDrive**: Paste the share link; if OneDrive blocks direct downloads, right-click the file on OneDrive web → **Embed** and paste the `src="..."` URL.

## Project Structure

```text
.
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
├── src/
│   ├── asf_stm.js            # ASF IPC config modal & STM bot card finder UI
│   ├── background.js         # Background service (Fanatical, ITAD best/low/bundles, HLTB/OpenCritic, Drive/ODS, market orderbook, ASF IPC, cache)
│   ├── booster.js            # Booster pack drop rate bonus helpers
│   ├── calculator.js         # Steam XP & level bracket math
│   ├── content.js            # Badges page entry point
│   ├── crafter.js            # Sequential badge crafting controller
│   ├── gamecards_content.js  # Trading card lowest sell price overlay (all cards) on /gamecards/
│   ├── inventory_bridge.js   # MAIN-world bridge for g_ActiveInventory / g_rgWalletInfo / g_sessionID
│   ├── inventory_content.js  # Inventory selection & mass sell orchestration
│   ├── inventory_fees.js     # Steam Community Market fee & currency math
│   ├── inventory_seller.js   # Orderbook-first market price fetcher & batch seller
│   ├── inventory_ui.js       # Inventory toolbar & mass-selling modal UI
│   ├── ods_parser.js         # Zero-dependency ZIP/content.xml .ods parser & title normalizer
│   ├── parser.js             # Steam badge pages & booster eligibility DOM/HTML parser
│   ├── shared_utils.js       # Shared DOM, delay, currency, and Steam Market lookup helpers
│   ├── store_content.js      # Steam Store single-row 7-block info panel
│   ├── styles.css            # Unified Steam-themed UI styles (sbt- prefix)
│   └── ui.js                 # Badges page panel UI & modals
├── LICENSE                   # MIT License
└── manifest.json             # WebExtension Manifest V3 configuration
```

## Privacy & Permissions

This extension collects **zero telemetry or personal analytics** (`data_collection_permissions.required: ["none"]` in `manifest.json`). All user settings and caches—including your Drive link, parsed `.ods` game list, ASF IPC URL/password/bot name, and scanned STM bot index—are stored locally in `browser.storage.local` or `browser.storage.session`.

### Permissions & External Endpoints
- `storage`: Stores local configuration, parsed `.ods` game map, STM bot cache, and temporary session price caches.
- `*://steamcommunity.com/*` & `*://store.steampowered.com/app/*`: Reads badge/inventory/store DOM data and interacts with Steam endpoints using your existing browser session.
- `https://api.augmentedsteam.com/*`, `https://www.cheapshark.com/*`, `https://api.frankfurter.app/*`: Fetches Fanatical deals, ITAD best/lowest prices and bundles, HowLongToBeat durations, OpenCritic scores, and USD→EUR exchange rates.
- `https://drive.google.com/*`, `https://drive.usercontent.google.com/*`, `https://docs.google.com/*`, `https://*.googleusercontent.com/*`: Downloads your user-provided `.ods` file or exports a shared Google Sheet as `.ods` when configured.
- `https://*.onedrive.live.com/*`, `https://onedrive.live.com/*`, `https://*.1drv.com/*`, `https://*.1drv.ms/*`, `https://1drv.ms/*`, `https://*.sharepoint.com/*`, `https://api.onedrive.com/*`: Downloads your user-provided `.ods` file from OneDrive when configured.
- `https://asf.justarchi.net/*`: Retrieves the public ASF STM trading bot directory.
- `http://127.0.0.1/*`, `http://localhost/*`: Communicates with your optional local ArchiSteamFarm IPC server.

## Regional Defaults

- Store price checks detect your Steam Store region and currency from the page when available, defaulting to `ES` and `EUR` (`€`) when unavailable.
- Steam inventory mass selling automatically reads your active Steam wallet currency and country code via `g_rgWalletInfo` and `g_strCountryCode`.

## License

Released under the [MIT License](LICENSE).
