const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const COVERS_DIR = path.join(DATA_DIR, 'covers');

fs.mkdirSync(COVERS_DIR, { recursive: true });

const dbPath = path.join(DATA_DIR, 'collection.db');
const db = new Database(dbPath);

// Enable WAL mode for better concurrent performance
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS albums (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    discogs_id INTEGER UNIQUE,
    master_id INTEGER,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    year INTEGER,
    label TEXT,
    catno TEXT,
    country TEXT,
    genres TEXT,
    styles TEXT,
    formats TEXT,
    cover_url TEXT,
    local_cover TEXT,
    barcode TEXT,
    tracklist TEXT,
    discogs_url TEXT,
    notes TEXT DEFAULT '',
    rating INTEGER DEFAULT 0,
    condition TEXT DEFAULT 'VG+',
    sleeve_condition TEXT DEFAULT 'VG+',
    inner_sleeve_missing TEXT DEFAULT 'No',
    vinyl_type TEXT DEFAULT '',
    item_status TEXT DEFAULT 'Used',
    cleaned TEXT DEFAULT 'No',
    purchase_cost REAL,
    sale_price REAL,
    market_lowest_price REAL,
    market_suggested_price REAL,
    market_currency TEXT DEFAULT 'USD',
    market_num_for_sale INTEGER,
    market_price_suggestions TEXT DEFAULT '{}',
    market_updated_at DATETIME,
    discogs_folder_id INTEGER DEFAULT 1,
    discogs_instance_id INTEGER,
    discogs_synced INTEGER DEFAULT 0,
    added_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );
`);

// Safe migrations for existing collection.db files
const migrations = [
  'ALTER TABLE albums ADD COLUMN discogs_instance_id INTEGER',
  'ALTER TABLE albums ADD COLUMN discogs_folder_id INTEGER DEFAULT 1',
  'ALTER TABLE albums ADD COLUMN discogs_synced INTEGER DEFAULT 0',
  "ALTER TABLE albums ADD COLUMN sleeve_condition TEXT DEFAULT 'VG+'",
  "ALTER TABLE albums ADD COLUMN inner_sleeve_missing TEXT DEFAULT 'No'",
  "ALTER TABLE albums ADD COLUMN vinyl_type TEXT DEFAULT ''",
  "ALTER TABLE albums ADD COLUMN item_status TEXT DEFAULT 'Used'",
  "ALTER TABLE albums ADD COLUMN cleaned TEXT DEFAULT 'No'",
  'ALTER TABLE albums ADD COLUMN purchase_cost REAL',
  'ALTER TABLE albums ADD COLUMN sale_price REAL',
  'ALTER TABLE albums ADD COLUMN market_lowest_price REAL',
  'ALTER TABLE albums ADD COLUMN market_suggested_price REAL',
  "ALTER TABLE albums ADD COLUMN market_currency TEXT DEFAULT 'USD'",
  'ALTER TABLE albums ADD COLUMN market_num_for_sale INTEGER',
  "ALTER TABLE albums ADD COLUMN market_price_suggestions TEXT DEFAULT '{}'",
  'ALTER TABLE albums ADD COLUMN market_updated_at DATETIME'
];

for (const sql of migrations) {
  try {
    db.exec(sql);
  } catch (_) {}
}

/**
 * Automatically classify a Discogs formats array into store vinyl types:
 * "LP / 33 1/3", "45 Single", "10\" Single", "12\" Single", "78 RPM", or "Other".
 */
function detectVinylType(formats) {
  const arr = Array.isArray(formats) ? formats : safeJsonParse(formats, []);
  const text = arr.join(' ').toLowerCase();
  if (!text) return 'LP / 33 1/3';

  if (/\b10["”]|10\s*inch/.test(text)) {
    return '10" Single';
  }
  if (/\b7["”]|7\s*inch/.test(text)) {
    return '45 Single';
  }
  if (/\b78\s*rpm\b/.test(text)) {
    return '78 RPM';
  }
  if (/\b12["”]|12\s*inch/.test(text) && /\bsingle\b/.test(text)) {
    return '12" Single';
  }
  if (/\b45\s*rpm\b/.test(text) && !/\blp\b/.test(text) && !/\b12["”]/.test(text)) {
    return '45 Single';
  }
  if (/\bsingle\b/.test(text) && !/\blp\b/.test(text) && !/\b12["”]/.test(text)) {
    return '45 Single';
  }
  if (/\blp\b|33\s*⅓|33\s*1\/3|33\s*rpm|\balbum\b|\b12["”]|\bvinyl\b/.test(text)) {
    return 'LP / 33 1/3';
  }
  return 'Other';
}

// One-time backfill for existing records missing vinyl_type
try {
  const missingTypeRows = db.prepare("SELECT id, formats FROM albums WHERE vinyl_type IS NULL OR vinyl_type = ''").all();
  const updateTypeStmt = db.prepare('UPDATE albums SET vinyl_type = ? WHERE id = ?');
  for (const row of missingTypeRows) {
    updateTypeStmt.run(detectVinylType(row.formats), row.id);
  }
} catch (_) {}

const PLACEHOLDER_VALUES = new Set([
  'your_discogs_personal_access_token_here',
  'your_gemini_api_key_here',
  'your_openai_api_key_here'
]);

const CONDITION_TO_DISCOGS_KEY = {
  'M': 'Mint (M)',
  'NM': 'Near Mint (NM or M-)',
  'VG+': 'Very Good Plus (VG+)',
  'VG': 'Very Good (VG)',
  'G+': 'Good Plus (G+)',
  'G': 'Good (G)',
  'F': 'Fair (F)',
  'P': 'Poor (P)'
};

function resolveConditionSuggestedPrice(suggestions, condition, fallbackLowest = null) {
  if (suggestions && typeof suggestions === 'object') {
    const key = CONDITION_TO_DISCOGS_KEY[condition] || CONDITION_TO_DISCOGS_KEY['VG+'];
    if (suggestions[key] && typeof suggestions[key].value === 'number') {
      return Number(suggestions[key].value.toFixed(2));
    }
    const vgPlus = suggestions['Very Good Plus (VG+)'];
    if (vgPlus && typeof vgPlus.value === 'number') {
      return Number(vgPlus.value.toFixed(2));
    }
    const firstValid = Object.values(suggestions).find(v => v && typeof v.value === 'number');
    if (firstValid) {
      return Number(firstValid.value.toFixed(2));
    }
  }
  return typeof fallbackLowest === 'number' ? Number(fallbackLowest.toFixed(2)) : null;
}

function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (row && row.value !== undefined && row.value !== '') {
    const val = String(row.value).trim();
    if (val && !PLACEHOLDER_VALUES.has(val)) {
      return val;
    }
  }
  const envVal = (process.env[key] || '').trim();
  if (envVal && !PLACEHOLDER_VALUES.has(envVal)) {
    return envVal;
  }
  return fallback;
}

function setSetting(key, value) {
  db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, value);
}

function getAllAlbums({ search = '', genre = '', sort = 'added_desc', item_status = '', cleaned = '', vinyl_type = '' } = {}) {
  let query = 'SELECT * FROM albums WHERE 1=1';
  const params = [];

  if (search) {
    query += ' AND (title LIKE ? OR artist LIKE ? OR label LIKE ? OR catno LIKE ? OR barcode LIKE ?)';
    const term = `%${search}%`;
    params.push(term, term, term, term, term);
  }

  if (genre) {
    query += ' AND (genres LIKE ? OR styles LIKE ?)';
    params.push(`%${genre}%`, `%${genre}%`);
  }

  if (item_status === 'New' || item_status === 'Used') {
    query += " AND COALESCE(item_status, 'Used') = ?";
    params.push(item_status);
  }

  if (cleaned === 'Yes' || cleaned === 'No') {
    query += " AND COALESCE(cleaned, 'No') = ?";
    params.push(cleaned);
  }

  if (vinyl_type) {
    query += " AND COALESCE(vinyl_type, '') = ?";
    params.push(vinyl_type);
  }

  switch (sort) {
    case 'artist_asc':
      query += ' ORDER BY artist COLLATE NOCASE ASC, year ASC';
      break;
    case 'title_asc':
      query += ' ORDER BY title COLLATE NOCASE ASC';
      break;
    case 'year_desc':
      query += ' ORDER BY year DESC, artist ASC';
      break;
    case 'year_asc':
      query += ' ORDER BY year ASC, artist ASC';
      break;
    case 'value_desc':
      query += ' ORDER BY COALESCE(market_suggested_price, market_lowest_price, -1) DESC, artist ASC';
      break;
    case 'value_asc':
      query += ' ORDER BY COALESCE(market_suggested_price, market_lowest_price, 9999999) ASC, artist ASC';
      break;
    case 'for_sale_asc':
      query += ' ORDER BY CASE WHEN market_num_for_sale IS NULL THEN 1 ELSE 0 END, market_num_for_sale ASC, artist ASC';
      break;
    case 'for_sale_desc':
      query += ' ORDER BY COALESCE(market_num_for_sale, -1) DESC, artist ASC';
      break;
    case 'added_desc':
    default:
      query += ' ORDER BY added_at DESC, id DESC';
      break;
  }

  const rows = db.prepare(query).all(...params);
  return rows.map(parseAlbumRow);
}

function getAlbumById(id) {
  const row = db.prepare('SELECT * FROM albums WHERE id = ?').get(id);
  return row ? parseAlbumRow(row) : null;
}

function getAlbumByDiscogsId(discogsId) {
  if (!discogsId) return null;
  const row = db.prepare('SELECT * FROM albums WHERE discogs_id = ?').get(discogsId);
  return row ? parseAlbumRow(row) : null;
}

function toNullableNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function toNullableInt(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = parseInt(val, 10);
  return Number.isFinite(num) ? num : null;
}

function addAlbum(album) {
  const suggestionsObj = (album.market_price_suggestions && typeof album.market_price_suggestions === 'object')
    ? album.market_price_suggestions
    : safeJsonParse(album.market_price_suggestions, {});

  const lowestPrice = toNullableNumber(album.market_lowest_price);
  const condition = album.condition || 'VG+';
  const suggestedPrice = toNullableNumber(album.market_suggested_price)
    ?? resolveConditionSuggestedPrice(suggestionsObj, condition, lowestPrice);

  const stmt = db.prepare(`
    INSERT INTO albums (
      discogs_id, master_id, title, artist, year, label, catno, country,
      genres, styles, formats, cover_url, local_cover, barcode, tracklist,
      discogs_url, notes, rating, condition, sleeve_condition, inner_sleeve_missing, vinyl_type, item_status, cleaned, purchase_cost, sale_price,
      market_lowest_price, market_suggested_price, market_currency,
      market_num_for_sale, market_price_suggestions, market_updated_at,
      discogs_folder_id, discogs_instance_id, discogs_synced
    ) VALUES (
      @discogs_id, @master_id, @title, @artist, @year, @label, @catno, @country,
      @genres, @styles, @formats, @cover_url, @local_cover, @barcode, @tracklist,
      @discogs_url, @notes, @rating, @condition, @sleeve_condition, @inner_sleeve_missing, @vinyl_type, @item_status, @cleaned, @purchase_cost, @sale_price,
      @market_lowest_price, @market_suggested_price, @market_currency,
      @market_num_for_sale, @market_price_suggestions, @market_updated_at,
      @discogs_folder_id, @discogs_instance_id, @discogs_synced
    )
    ON CONFLICT(discogs_id) DO UPDATE SET
      title = excluded.title,
      artist = excluded.artist,
      year = COALESCE(excluded.year, albums.year),
      label = CASE WHEN excluded.label != '' THEN excluded.label ELSE albums.label END,
      catno = CASE WHEN excluded.catno != '' THEN excluded.catno ELSE albums.catno END,
      country = CASE WHEN excluded.country != '' THEN excluded.country ELSE albums.country END,
      genres = CASE WHEN excluded.genres != '[]' THEN excluded.genres ELSE albums.genres END,
      styles = CASE WHEN excluded.styles != '[]' THEN excluded.styles ELSE albums.styles END,
      formats = CASE WHEN excluded.formats != '[]' THEN excluded.formats ELSE albums.formats END,
      vinyl_type = CASE WHEN albums.vinyl_type IS NULL OR albums.vinyl_type = '' THEN excluded.vinyl_type ELSE albums.vinyl_type END,
      cover_url = CASE WHEN excluded.cover_url != '' THEN excluded.cover_url ELSE albums.cover_url END,
      local_cover = CASE WHEN excluded.local_cover != '' THEN excluded.local_cover ELSE albums.local_cover END,
      barcode = CASE WHEN excluded.barcode != '' THEN excluded.barcode ELSE albums.barcode END,
      tracklist = CASE WHEN excluded.tracklist != '[]' THEN excluded.tracklist ELSE albums.tracklist END,
      discogs_url = CASE WHEN excluded.discogs_url != '' THEN excluded.discogs_url ELSE albums.discogs_url END,
      purchase_cost = COALESCE(excluded.purchase_cost, albums.purchase_cost),
      sale_price = COALESCE(excluded.sale_price, albums.sale_price),
      market_lowest_price = COALESCE(excluded.market_lowest_price, albums.market_lowest_price),
      market_suggested_price = COALESCE(excluded.market_suggested_price, albums.market_suggested_price),
      market_currency = COALESCE(excluded.market_currency, albums.market_currency),
      market_num_for_sale = COALESCE(excluded.market_num_for_sale, albums.market_num_for_sale),
      market_price_suggestions = CASE WHEN excluded.market_price_suggestions != '{}' THEN excluded.market_price_suggestions ELSE albums.market_price_suggestions END,
      market_updated_at = COALESCE(excluded.market_updated_at, albums.market_updated_at),
      discogs_folder_id = COALESCE(excluded.discogs_folder_id, albums.discogs_folder_id),
      discogs_instance_id = COALESCE(excluded.discogs_instance_id, albums.discogs_instance_id),
      discogs_synced = CASE WHEN excluded.discogs_synced = 1 THEN 1 ELSE albums.discogs_synced END
  `);

  const hasMarketData = lowestPrice !== null || suggestedPrice !== null || toNullableInt(album.market_num_for_sale) !== null;

  const payload = {
    discogs_id: album.discogs_id || null,
    master_id: album.master_id || null,
    title: album.title || 'Unknown Title',
    artist: album.artist || 'Unknown Artist',
    year: album.year ? parseInt(album.year, 10) || null : null,
    label: album.label || '',
    catno: album.catno || '',
    country: album.country || '',
    genres: JSON.stringify(Array.isArray(album.genres) ? album.genres : []),
    styles: JSON.stringify(Array.isArray(album.styles) ? album.styles : []),
    formats: JSON.stringify(Array.isArray(album.formats) ? album.formats : []),
    cover_url: album.cover_url || '',
    local_cover: album.local_cover || '',
    barcode: album.barcode || '',
    tracklist: JSON.stringify(Array.isArray(album.tracklist) ? album.tracklist : []),
    discogs_url: album.discogs_url || '',
    notes: album.notes || '',
    rating: album.rating || 0,
    condition,
    sleeve_condition: album.sleeve_condition || 'VG+',
    inner_sleeve_missing: album.inner_sleeve_missing === 'Yes' ? 'Yes' : 'No',
    vinyl_type: album.vinyl_type || detectVinylType(album.formats),
    item_status: album.item_status === 'New' ? 'New' : 'Used',
    cleaned: album.cleaned === 'Yes' ? 'Yes' : 'No',
    purchase_cost: toNullableNumber(album.purchase_cost),
    sale_price: toNullableNumber(album.sale_price),
    market_lowest_price: lowestPrice,
    market_suggested_price: suggestedPrice,
    market_currency: album.market_currency || 'USD',
    market_num_for_sale: toNullableInt(album.market_num_for_sale),
    market_price_suggestions: JSON.stringify(suggestionsObj),
    market_updated_at: album.market_updated_at || (hasMarketData ? new Date().toISOString() : null),
    discogs_folder_id: toNullableInt(album.discogs_folder_id) || 1,
    discogs_instance_id: album.discogs_instance_id || null,
    discogs_synced: album.discogs_synced ? 1 : 0
  };

  const info = stmt.run(payload);
  if (payload.discogs_id) {
    return getAlbumByDiscogsId(payload.discogs_id);
  }
  return getAlbumById(info.lastInsertRowid);
}

function updateAlbum(id, updates) {
  const existing = getAlbumById(id);
  if (!existing) return null;

  const nextCondition = updates.condition !== undefined ? updates.condition : existing.condition;
  const nextSleeveCondition = updates.sleeve_condition !== undefined
    ? (updates.sleeve_condition || 'None / Missing')
    : (existing.sleeve_condition || 'VG+');
  const nextInnerSleeveMissing = updates.inner_sleeve_missing !== undefined
    ? (updates.inner_sleeve_missing === 'Yes' ? 'Yes' : 'No')
    : (existing.inner_sleeve_missing || 'No');
  const nextVinylType = updates.vinyl_type !== undefined
    ? (updates.vinyl_type || detectVinylType(existing.formats))
    : (existing.vinyl_type || detectVinylType(existing.formats));
  const nextItemStatus = updates.item_status !== undefined
    ? (updates.item_status === 'New' ? 'New' : 'Used')
    : (existing.item_status || 'Used');
  const nextCleaned = updates.cleaned !== undefined
    ? (updates.cleaned === 'Yes' ? 'Yes' : 'No')
    : (existing.cleaned || 'No');
  const nextPurchaseCost = updates.purchase_cost !== undefined
    ? toNullableNumber(updates.purchase_cost)
    : existing.purchase_cost;
  const nextSalePrice = updates.sale_price !== undefined
    ? toNullableNumber(updates.sale_price)
    : existing.sale_price;

  const nextSuggestedPrice = updates.condition !== undefined && Object.keys(existing.market_price_suggestions || {}).length > 0
    ? resolveConditionSuggestedPrice(existing.market_price_suggestions, nextCondition, existing.market_lowest_price)
    : existing.market_suggested_price;

  const stmt = db.prepare(`
    UPDATE albums SET
      notes = @notes,
      rating = @rating,
      condition = @condition,
      sleeve_condition = @sleeve_condition,
      inner_sleeve_missing = @inner_sleeve_missing,
      vinyl_type = @vinyl_type,
      item_status = @item_status,
      cleaned = @cleaned,
      purchase_cost = @purchase_cost,
      sale_price = @sale_price,
      market_suggested_price = @market_suggested_price,
      title = @title,
      artist = @artist,
      year = @year
    WHERE id = @id
  `);

  stmt.run({
    id,
    notes: updates.notes !== undefined ? updates.notes : existing.notes,
    rating: updates.rating !== undefined ? updates.rating : existing.rating,
    condition: nextCondition,
    sleeve_condition: nextSleeveCondition,
    inner_sleeve_missing: nextInnerSleeveMissing,
    vinyl_type: nextVinylType,
    item_status: nextItemStatus,
    cleaned: nextCleaned,
    purchase_cost: nextPurchaseCost,
    sale_price: nextSalePrice,
    market_suggested_price: nextSuggestedPrice,
    title: updates.title !== undefined ? updates.title : existing.title,
    artist: updates.artist !== undefined ? updates.artist : existing.artist,
    year: updates.year !== undefined ? updates.year : existing.year
  });

  return getAlbumById(id);
}

function updateAlbumMarketData(id, marketData) {
  const existing = getAlbumById(id);
  if (!existing) return null;

  const suggestionsObj = (marketData.price_suggestions && typeof marketData.price_suggestions === 'object' && Object.keys(marketData.price_suggestions).length > 0)
    ? marketData.price_suggestions
    : (existing.market_price_suggestions || {});

  const lowestPrice = marketData.lowest_price !== undefined
    ? toNullableNumber(marketData.lowest_price)
    : existing.market_lowest_price;

  const numForSale = marketData.num_for_sale !== undefined
    ? toNullableInt(marketData.num_for_sale)
    : existing.market_num_for_sale;

  const currency = marketData.currency || existing.market_currency || 'USD';
  const suggestedPrice = resolveConditionSuggestedPrice(suggestionsObj, existing.condition, lowestPrice);

  db.prepare(`
    UPDATE albums SET
      market_lowest_price = @lowest,
      market_suggested_price = @suggested,
      market_currency = @currency,
      market_num_for_sale = @num_for_sale,
      market_price_suggestions = @suggestions,
      market_updated_at = @updated_at
    WHERE id = @id
  `).run({
    id,
    lowest: lowestPrice,
    suggested: suggestedPrice,
    currency,
    num_for_sale: numForSale,
    suggestions: JSON.stringify(suggestionsObj),
    updated_at: new Date().toISOString()
  });

  return getAlbumById(id);
}

function updateAlbumReleaseDetails(id, details) {
  const existing = getAlbumById(id);
  if (!existing || !details) return existing;

  const tracklist = Array.isArray(details.tracklist) && details.tracklist.length > 0
    ? details.tracklist
    : (existing.tracklist || []);
  const country = details.country || existing.country || '';
  const barcode = details.barcode || existing.barcode || '';
  const genres = Array.isArray(details.genres) && details.genres.length > 0
    ? details.genres
    : (existing.genres || []);
  const styles = Array.isArray(details.styles) && details.styles.length > 0
    ? details.styles
    : (existing.styles || []);
  const formats = Array.isArray(details.formats) && details.formats.length > 0
    ? details.formats
    : (existing.formats || []);
  const vinylType = existing.vinyl_type || detectVinylType(formats);

  db.prepare(`
    UPDATE albums SET
      tracklist = @tracklist,
      country = @country,
      barcode = @barcode,
      genres = @genres,
      styles = @styles,
      formats = @formats,
      vinyl_type = @vinyl_type
    WHERE id = @id
  `).run({
    id,
    tracklist: JSON.stringify(tracklist),
    country,
    barcode,
    genres: JSON.stringify(genres),
    styles: JSON.stringify(styles),
    formats: JSON.stringify(formats),
    vinyl_type: vinylType
  });

  return getAlbumById(id);
}

function deleteAlbum(id) {
  const existing = getAlbumById(id);
  if (existing && existing.local_cover) {
    const filePath = path.join(DATA_DIR, existing.local_cover.replace(/^\/data\//, ''));
    if (fs.existsSync(filePath)) {
      try { fs.unlinkSync(filePath); } catch (_) {}
    }
  }
  return db.prepare('DELETE FROM albums WHERE id = ?').run(id);
}

function getCollectionStats() {
  const albums = getAllAlbums();
  let totalSuggestedValue = 0;
  let totalLowestValue = 0;
  let totalPurchaseCost = 0;
  let totalSalePrice = 0;
  let totalForSaleCopies = 0;
  let valuedCount = 0;
  let costTrackedCount = 0;
  let salePricedCount = 0;
  let syncedCount = 0;
  let newCount = 0;
  let usedCount = 0;
  let cleanedCount = 0;

  for (const a of albums) {
    if ((a.item_status || 'Used') === 'New') newCount++;
    else usedCount++;
    if (a.cleaned === 'Yes') cleanedCount++;

    const val = a.market_suggested_price ?? a.market_lowest_price;
    if (typeof val === 'number') {
      totalSuggestedValue += val;
      valuedCount++;
    }
    if (typeof a.market_lowest_price === 'number') {
      totalLowestValue += a.market_lowest_price;
    }
    if (typeof a.purchase_cost === 'number') {
      totalPurchaseCost += a.purchase_cost;
      costTrackedCount++;
    }
    if (typeof a.sale_price === 'number') {
      totalSalePrice += a.sale_price;
      salePricedCount++;
    }
    if (typeof a.market_num_for_sale === 'number') {
      totalForSaleCopies += a.market_num_for_sale;
    }
    if (a.discogs_synced) {
      syncedCount++;
    }
  }

  const mostValuable = [...albums]
    .filter(a => (a.market_suggested_price ?? a.market_lowest_price) !== null)
    .sort((a, b) => (b.market_suggested_price ?? b.market_lowest_price ?? 0) - (a.market_suggested_price ?? a.market_lowest_price ?? 0))
    .slice(0, 10);

  const rarest = [...albums]
    .filter(a => typeof a.market_num_for_sale === 'number')
    .sort((a, b) => a.market_num_for_sale - b.market_num_for_sale)
    .slice(0, 10);

  const discogsCollectionValue = safeJsonParse(getSetting('DISCOGS_COLLECTION_VALUE', '{}'), {});

  return {
    totalRecords: albums.length,
    syncedCount,
    newCount,
    usedCount,
    cleanedCount,
    valuedCount,
    costTrackedCount,
    salePricedCount,
    totalSuggestedValue: Number(totalSuggestedValue.toFixed(2)),
    totalLowestValue: Number(totalLowestValue.toFixed(2)),
    totalPurchaseCost: Number(totalPurchaseCost.toFixed(2)),
    totalSalePrice: Number(totalSalePrice.toFixed(2)),
    totalForSaleCopies,
    discogsCollectionValue,
    mostValuable,
    rarest
  };
}

function parseAlbumRow(row) {
  return {
    ...row,
    genres: safeJsonParse(row.genres, []),
    styles: safeJsonParse(row.styles, []),
    formats: safeJsonParse(row.formats, []),
    tracklist: safeJsonParse(row.tracklist, []),
    market_price_suggestions: safeJsonParse(row.market_price_suggestions, {})
  };
}

function safeJsonParse(str, fallback) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch (_) {
    return fallback;
  }
}

module.exports = {
  db,
  DATA_DIR,
  COVERS_DIR,
  getSetting,
  setSetting,
  getAllAlbums,
  getAlbumById,
  getAlbumByDiscogsId,
  addAlbum,
  updateAlbum,
  updateAlbumMarketData,
  updateAlbumReleaseDetails,
  deleteAlbum,
  getCollectionStats,
  resolveConditionSuggestedPrice
};
