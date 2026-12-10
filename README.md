# Vintage Vinyl Database (`VVD.EXE`)

An authentic 1980s/90s MS-DOS blue-screen record store database built for vinyl collectors and record shops. Powered by Node.js, Express, and SQLite, it combines a retro keyboard-first DOS Text User Interface (TUI) with **two-way Discogs Collection synchronization**, **live Discogs Marketplace valuation & scarcity tracking**, and **local-only record store inventory management**.

---

## Screenshots

### Startup Menu
![Vintage Vinyl Database Startup Menu](docs/screenshots/startup-menu.png)

### Query Vinyl Database (Collection Table & Filters)
![Query Vinyl Database](docs/screenshots/collection-query.png)

### Record File Card (Valuation, Condition Price Guide & Tracklist)
![Record File Card](docs/screenshots/record-file-card.png)

### Valuation & Inventory Ledger Report + Live Discogs Marketplace Search
![Valuation & Inventory Report](docs/screenshots/valuation-report.png)

### System Configuration (Store Name, Logo Upload & Discogs Token)
![System Configuration](docs/screenshots/system-config.png)

---

## Features

### 1. Authentic 1980s/90s DOS Blue-Screen TUI
- Classic royal-blue DOS screen with double-bordered headers, yellow active selection, green choice prompt, red bottom instruction bar, and 12-hour live clock.
- **Full Keyboard Navigation + Mouse Support**: Navigate menus and tables with `UP`/`DOWN` arrows, `1`–`8` hotkeys, `<RETURN>`, `<ESCAPE>`, and `F1`–`F7` — or click any item directly.
- **Custom Store Branding**: Customize your **Store / Terminal Header Name** (mirrored across the browser tab, window bar, and DOS header) and upload a **Store Logo** (PNG, JPG, GIF, WEBP, SVG) displayed on the Login screen and Startup Menu.

### 2. Two-Way Discogs Collection Sync
- **Pull from Discogs (Option 3)**: Imports your entire Discogs collection into local SQLite, caches album cover artwork locally, and retrieves your official Discogs Collection Value (`MIN / MEDIAN / MAX`).
- **Push to Discogs (Option 3 & Record File Card)**:
  - Adding a record in Option 2 (`[+ ADD & SYNC]`) pushes it straight to your Discogs Collection.
  - Saving edits (`[F2 SAVE & SYNC]`) pushes **Media Grade**, **Sleeve Grade**, **Rating**, and **Notes** back to your Discogs Collection instance (automatically mapping `None / Missing` sleeve to `No Cover`) and returns you to the list.
  - Option 3 includes **`[ 2. PUSH UNSYNCED TO DISCOGS ]`** and **`[ 3. PUSH ALL GRADES/NOTES TO DISCOGS ]`**.
  - Deleting a synced record removes that instance from Discogs as well.
- **Automatic Tracklist & Format Sync**: Opening any Record File Card without a cached tracklist automatically pulls and caches its tracklist, country, barcode, and disc format from Discogs.

### 3. Discogs Marketplace Valuation & Live Lookup
- Tracks **Copies Currently For Sale on Discogs** (`num_for_sale`), **Lowest Marketplace Price**, and full **Condition-Based Price Guide** (`M`, `NM`, `VG+`, `VG`, `G+`, `G`, `F`, `P`) — automatically recalculating a record's estimated value when you change its Media Grade.
- **Batch Market Scanner (Option 4)**: Rate-limit-aware background scanner with a live ASCII progress bar (`[████████░░░░]`) that updates market values, for-sale counts, and missing tracklists across your crate.
- **Valuation & Inventory Ledger Report (Option 5)**:
  - KPI cards for Estimated Collection Value, Lowest Marketplace Total, Cost Paid & Net Gain/Loss, Local Sale Price Total, and Official Discogs Min/Median/Max Value.
  - **Top 10 Most Valuable** and **Top 10 Rarest (Fewest For Sale on Discogs)** tables.
  - **Live Discogs Marketplace Search**: Search any artist, album, catalog number, or barcode right from the report to check live Copies For Sale, Lowest Price, VG+ Estimate, and open Discogs Buy/Sell listings.

### 4. Local-Only Record Store Inventory & Bulk Edit
All store-specific inventory fields stay strictly local in SQLite and are **never** published to Discogs:
- **Cost Paid ($)** and **Sale Price ($)**
- **Stock Status**: `New` / `Used`
- **Cleaned**: `Yes` / `No`
- **Inner Sleeve Missing**: `Yes` / `No`
- **Disc Format / Speed**: Automatically detected from Discogs (`LP / 33 1/3`, `45 Single`, `10" Single`, `12" Single`, `78 RPM`, `Other`) and filterable/editable.
- **Bulk Edit (`F3`)**: Select multiple records via checkboxes in the collection table to update Stock, Cleaned, Media Grade, Sleeve Grade, Inner Sleeve Missing, Disc Format, Cost Paid, Sale Price, and Rating in one step (with an optional toggle to push Grade/Rating changes to Discogs).

---

## Startup Menu Reference

| Option | Screen | Description |
| :---: | :--- | :--- |
| **1** | Query Vinyl Database | Browse, search, filter (Genre, Format, New/Used, Cleaned), sort, Bulk Edit (`F3`), and inspect/edit Record File Cards |
| **2** | Add / Catalog New Record | Search Discogs by Quick Query, Artist, Title, Cat#, or Barcode and `+ Add & Sync` |
| **3** | Sync Collection from Discogs | Pull collection from Discogs, push unsynced records, or push all Grades/Notes |
| **4** | Update Discogs Market Values | Rate-limited batch scanner for Discogs market prices, for-sale counts, and missing tracklists |
| **5** | Valuation & Inventory Report | Store ledger KPIs, Top 10 Most Valuable/Rarest tables, and live Discogs Marketplace Search |
| **6** | Backup All Data Files (`BACKIT`) | Downloads a timestamped `VVD_BACKUP_YYYYMMDD.json` export |
| **7** | System Configuration | Set Store Name, upload Store Logo, configure Discogs Personal Access Token, Folder ID, Currency, and Password |
| **8** | Lock Terminal / Exit to Login | Logs out and locks the terminal |

### Keyboard Shortcuts
- `UP` / `DOWN` — Navigate menu items or collection rows
- `1`–`8` — Jump directly to a Startup Menu option
- `<RETURN>` — Open highlighted menu item or Record File Card
- `<ESCAPE>` / `F7` — Return to previous screen / Main Menu
- `F1` — Jump to Collection Query
- `F2` — Add Record (in list) / Save & Return to List (in Record File Card)
- `F3` — Toggle Bulk Edit panel (in list)
- `F4` — Open Batch Market Value Updater (in list)
- `F5` — Refresh Discogs Market Value (in Record File Card) / Recalculate Report
- `F6` — Sync Record to Discogs (in Record File Card)

---

## Quick Start with Docker Compose

### 1. Configure Environment
```bash
cp .env.example .env
mkdir -p data
```

Edit `.env` if you want to set defaults ahead of time (all settings can also be changed inside **Option 7: System Configuration**):

| Variable | Default | Description |
| :--- | :--- | :--- |
| `APP_PASSWORD` | `vinyl123` | Terminal login password |
| `SESSION_SECRET` | `change-this-secret-in-prod` | HMAC secret used to sign login sessions |
| `DISCOGS_TOKEN` | *(empty)* | Discogs Personal Access Token ([get one here](https://www.discogs.com/settings/developers)) |
| `DISCOGS_CURRENCY` | `USD` | Currency for Discogs Marketplace pricing (`USD`, `EUR`, `GBP`, `CAD`, `AUD`, `JPY`) |
| `PORT` | `3000` | Host HTTP port |

### 2. Build & Start
```bash
docker compose up -d --build
```

Open **`http://<your-host-ip>:3000`** in your browser and log in (default password: `vinyl123`).

### 3. Connect Discogs
1. Choose **Option 7 (System Configuration)**.
2. Paste your **Discogs Personal Access Token** (generated via *"Generate new token"* at [discogs.com/settings/developers](https://www.discogs.com/settings/developers)), click **`[ TEST TOKEN ]`**, and save.
3. Choose **Option 3** and click **`[ 1. PULL FROM DISCOGS ]`** to import your collection.
4. Choose **Option 4** to populate Discogs Marketplace values, copies for sale, and tracklists.

---

## Project Structure

```text
Vintagevinyldatabase/
├── Dockerfile               # Multi-stage Node 20 Alpine build (HTTP-only, healthcheck)
├── docker-compose.yml       # Single-container service with ./data persistence & init: true
├── .dockerignore            # Keeps build context clean
├── .env.example             # Environment variable template
├── package.json             # Express, better-sqlite3, cookie-parser, dotenv
├── README.md                # This file
├── CHANGELOG.md             # Version history (v1.0.0 – v1.10.0)
├── docs/
│   └── screenshots/         # UI screenshots referenced in README.md
├── public/
│   ├── index.html           # DOS TUI screens and forms
│   ├── styles.css           # 1980s DOS blue-screen styling
│   └── app.js               # Keyboard/mouse navigation & API client
└── src/
    ├── server.js            # Express HTTP server, REST API, batch sync & graceful shutdown
    ├── db.js                # SQLite WAL database, auto-migrations, format detection & stats
    └── discogs.js           # Discogs API client (search, collection sync, marketplace pricing)
```

---

## Persistence & Backups
All persistent data lives inside `./data` (mounted to `/app/data`):
- `data/collection.db` — SQLite database (WAL mode with clean `SIGTERM` shutdown)
- `data/covers/` — Locally cached album cover artwork
- `data/branding/` — Uploaded store logo image

Use **Option 6 (`BACKIT`)** anytime to download a complete JSON backup of your collection and valuations.
