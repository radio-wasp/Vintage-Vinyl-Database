# Changelog — Vintage Vinyl Database (`VVD.EXE`)

All notable changes to **Vintage Vinyl Database** are documented in this file.

---

## [1.10.0] - 2026-12-09
### Added
- **Push to Discogs in Option 3**: Added `POST /api/collection/push-discogs` and two push buttons alongside Pull in **Option 3 (Sync Collection from Discogs)**:
  - **`[ 2. PUSH UNSYNCED TO DISCOGS ]`** — adds local-only records (with a Discogs ID) to your Discogs Collection and pushes their Media Grade, Sleeve Grade, Rating, and Notes.
  - **`[ 3. PUSH ALL GRADES/NOTES TO DISCOGS ]`** — pushes Media Grade, Sleeve Grade, Rating, and Notes for all records to Discogs while keeping local-only fields (`Sale Price`, `Cost Paid`, `New/Used`, `Cleaned`, `Inner Sleeve Missing`) strictly local.

---

## [1.9.0] - 2026-12-07
### Added
- **Bulk Edit (`F3`)**: Added row selection checkboxes (plus Select All / Clear) and a collapsible **`[F3 BULK EDIT]`** panel in the Query Vinyl Database view (`PUT /api/collection/bulk`) to update **Stock (New/Used)**, **Cleaned**, **Media Grade**, **Sleeve Grade**, **Inner Sleeve Missing**, **Disc Format**, **Cost Paid**, **Sale Price**, and **Rating** across multiple records at once, with an optional toggle to push Grade/Rating changes to Discogs.

---

## [1.8.0] - 2026-12-07
### Added
- **Automatic Disc Format / Speed Detection (`vinyl_type`)**: Automatically classifies releases from Discogs format data into **`LP / 33 1/3`**, **`45 Single`**, **`10" Single`**, **`12" Single`**, **`78 RPM`**, or **`Other`**, with automatic one-time backfill for existing records in SQLite.
- Added **`FORMAT`** filter dropdown and **`FMT`** column (`LP 33`, `45`, `10"`, `12"`, `78`) to the Query Vinyl Database view, plus a **`DISC FORMAT / SPEED`** display and editable dropdown in the Record File Card.

---

## [1.7.0] - 2026-12-07
### Added
- **Sleeve Grade & Inner Sleeve Missing**: Added **`SLEEVE GRADE`** (`M`, `NM`, `VG+`, `VG`, `G+`, `G`, `F`, `P`, `Generic`, `None / Missing`) and **`INNER SLEEVE MISSING`** (`No` / `Yes`) dropdowns to the Record File Card with automatic SQLite migration.
- **Sleeve Grade Sync to Discogs**: `SLEEVE GRADE` automatically pushes to your Discogs Collection's `Sleeve Condition` field (mapping `None / Missing` to `No Cover`) on save, while `INNER SLEEVE MISSING` stays local.

---

## [1.6.0] - 2026-12-06
### Added
- **Custom Store Logo Upload**: Replaced the `(C) VINTAGE VINYL DATABASE 1987` banner text on the Startup Menu and Login screen with a logo placeholder that renders any PNG/JPG/GIF/WEBP/SVG logo uploaded in **Option 7 (System Configuration)** (`POST /api/settings/logo`, `DELETE /api/settings/logo`), persisted in `/app/data/branding/`.

### Changed
- **Left Side Panel**: Updated the Startup Menu left box heading from `VVD.EXE (C) 1987` to `DATABASE STATS`, showing total record count and estimated collection value.

---

## [1.5.0] - 2026-12-06
### Changed
- **Mirrored Store / Terminal Title**: The browser tab `<title>`, top window bar, and DOS header now all mirror your configured **Store / Terminal Header Name** (including on the login screen).
- **12-Hour Clock**: Updated the header clock to 12-hour `AM/PM` format (`MM/DD/YY h:mm AM/PM`).
- **Cleaner Header Bar**: Removed the `CRT` toggle button and the `Serial #` label.

---

## [1.4.0] - 2026-12-06
### Added
- **Automatic Tracklist Sync from Discogs**: Opening any Record File Card without a cached tracklist now calls `GET /api/collection/:id`, fetches full release details (`tracklist`, `country`, `barcode`) from Discogs, and caches them permanently in SQLite.
- Batch market sync (**Option 4**), **`[F5 REFRESH MARKET]`**, and **`[F6 SYNC DISCOGS]`** also automatically backfill missing tracklists.

### Changed
- **Auto-Return to List on Save**: Clicking **`[F2 SAVE & SYNC]`** (or pressing `F2`) in a Record File Card now automatically returns to the **Query Vinyl Database** list after saving.

---

## [1.3.0] - 2026-12-06
### Added
- **Store Stock & Cleaning Fields (Local Only)**: Added `item_status` (`New` / `Used`) and `cleaned` (`Yes` / `No`) columns to SQLite with automatic schema migration. Neither field is published to Discogs.
- Added **`STOCK (NEW / USED)`** and **`CLEANED`** dropdowns to the Record File Card, `TYPE` and `CLN` columns to the Collection table, and **`STOCK`** / **`CLEANED`** filter dropdowns to the Query toolbar.

---

## [1.2.0] - 2026-12-06
### Added
- **Two-Way Sync for Record Edits**: Saving a Record File Card (`PUT /api/collection/:id`) now pushes **Rating**, **Media Condition**, and **Notes** back to the matching Discogs Collection instance (auto-discovering Discogs custom field IDs and tracking `discogs_folder_id`).
- **Local-Only `Sale Price`**: Added `sale_price` to SQLite (never published to Discogs), editable in the Record File Card, displayed in the Collection table (`SALE PRICE`) and ledger strip (`SALE TOTAL`), and summarized as a **`LOCAL SALE PRICE TOTAL`** KPI on the Valuation Report.
- **Live Discogs Marketplace Search in Valuation Report**: Added `GET /api/marketplace/search` and `GET /api/marketplace/release/:releaseId` along with a **`SEARCH DISCOGS MARKETPLACE`** panel inside **Option 5 (Valuation & Inventory Report)** to look up live Copies For Sale, Lowest Price, VG+ Estimate, and open Discogs Buy/Sell pages.

---

## [1.1.0] - 2026-12-06
### Changed
- **HTTP-Only Deployment**: Removed HTTPS completely (deleted `src/certs.js`, removed `selfsigned` from `package.json`, removed port `3443` and `HTTPS_PORT` across `src/server.js`, `Dockerfile`, `docker-compose.yml`, and `.env.example`).
- **Host Bind-Mount Compatibility**: Removed `USER node` from `Dockerfile` to prevent `EACCES` permission errors on `0700` NAS/host bind-mounted `./data` volumes.

---

## [1.0.0] - 2026-12-06
### Added
- **1980s/90s MS-DOS Blue-Screen TUI**: Classic DOS record store terminal (`VVD.EXE`) modeled on `FLEX.EXE` with full keyboard navigation (`UP`/`DOWN`, `1`–`8`, `<RETURN>`, `<ESCAPE>`, `F1`–`F7`), mouse/touch support, customizable store header, and live clock.
- **Discogs Marketplace Valuation & Scarcity**: Tracks **Copies Currently For Sale** (`market_num_for_sale`), **Lowest Marketplace Price** (`market_lowest_price`), **Condition-Matched Suggested Value** (`market_suggested_price`), full **Condition Price Guide (`M`–`P`)**, currency (`market_currency`), and **Cost Paid** (`purchase_cost`).
- **Batch Market Scanner (Option 4)**: Rate-limit-aware background sync with a live ASCII progress bar (`POST /api/collection/refresh-market`, `GET /api/collection/market-sync-status`).
- **Valuation & Inventory Ledger Report (Option 5)**: Collection KPIs, official Discogs Collection Value (`MIN / MEDIAN / MAX`), **Top 10 Most Valuable**, and **Top 10 Rarest** pressings.
- **Backup (`BACKIT`, Option 6)**: Downloads timestamped JSON backups (`VVD_BACKUP_YYYYMMDD.json`) via `GET /api/backup`.
- **Docker Hardening**: Multi-stage `node:20-alpine` build (no compiler toolchain in the runtime image), `CMD ["node", "src/server.js"]`, `init: true`, graceful `SIGTERM`/`SIGINT` SQLite WAL shutdown, `/api/health` healthcheck, and expanded `.dockerignore`.
