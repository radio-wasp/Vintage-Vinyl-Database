require('dotenv').config();
const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cookieParser = require('cookie-parser');

const {
  db,
  DATA_DIR,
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
  getCollectionStats
} = require('./db');
const {
  searchDiscogs,
  getReleaseDetails,
  getMarketplaceData,
  getUserCollectionValue,
  searchItunesFallback,
  downloadCoverImage,
  getDiscogsUsername,
  addReleaseToDiscogsCollection,
  updateDiscogsCollectionInstance,
  removeReleaseFromDiscogsCollection,
  fetchUserDiscogsCollection,
  sleep
} = require('./discogs');

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);
const SESSION_SECRET = process.env.SESSION_SECRET || 'vintage-vinyl-db-secret-key';

app.use(express.json({ limit: '5mb' }));
app.use(cookieParser());

// Serve static frontend files
app.use(express.static(path.join(__dirname, '..', 'public')));

// Serve downloaded cover images & uploaded branding/logo
const BRANDING_DIR = path.join(DATA_DIR, 'branding');
fs.mkdirSync(BRANDING_DIR, { recursive: true });
app.use('/data/covers', express.static(path.join(DATA_DIR, 'covers')));
app.use('/data/branding', express.static(BRANDING_DIR));

// Background marketplace sync job state
const marketSyncJob = {
  running: false,
  total: 0,
  completed: 0,
  updated: 0,
  failed: 0,
  currentTitle: '',
  startedAt: null,
  finishedAt: null,
  lastError: null
};

function createAuthToken() {
  const password = getSetting('APP_PASSWORD', 'vinyl123');
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`authenticated:${password}`)
    .digest('hex');
}

function isAuthenticated(req) {
  const token = req.cookies?.vinyl_session || req.headers['x-auth-token'];
  if (!token) return false;
  return token === createAuthToken();
}

function requireAuth(req, res, next) {
  if (!isAuthenticated(req)) {
    return res.status(401).json({ error: 'ACCESS DENIED. PLEASE LOG IN.' });
  }
  next();
}

// --- AUTH & HEALTH ROUTES ---

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'vintage-vinyl-database' });
});

app.post('/api/auth/login', (req, res) => {
  const { password } = req.body || {};
  const expected = getSetting('APP_PASSWORD', 'vinyl123');

  if (password === expected) {
    const token = createAuthToken();
    res.cookie('vinyl_session', token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000
    });
    return res.json({ ok: true });
  }

  return res.status(401).json({ error: 'INVALID ACCESS PASSWORD' });
});

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('vinyl_session');
  res.json({ ok: true });
});

app.get('/api/auth/status', (req, res) => {
  const authenticated = isAuthenticated(req);
  const hasDiscogsToken = Boolean(getSetting('DISCOGS_TOKEN'));
  res.json({
    authenticated,
    configured: {
      discogs: hasDiscogsToken,
      username: getSetting('DISCOGS_USERNAME', ''),
      currency: getSetting('DISCOGS_CURRENCY', 'USD'),
      storeName: getSetting('STORE_NAME', 'VINTAGE VINYL RECORD SHOP'),
      logoUrl: getSetting('CUSTOM_LOGO_URL', '')
    }
  });
});

// --- SETTINGS & LOGO ROUTES ---

app.get('/api/settings', requireAuth, async (req, res) => {
  const mask = (val) => (val ? `${val.slice(0, 4)}••••${val.slice(-3)}` : '');
  let discogsUsername = getSetting('DISCOGS_USERNAME');
  if (!discogsUsername && getSetting('DISCOGS_TOKEN')) {
    try {
      discogsUsername = await getDiscogsUsername();
    } catch (_) {}
  }

  res.json({
    DISCOGS_USERNAME: discogsUsername || '',
    DISCOGS_FOLDER_ID: getSetting('DISCOGS_FOLDER_ID', '1'),
    DISCOGS_CURRENCY: getSetting('DISCOGS_CURRENCY', 'USD'),
    STORE_NAME: getSetting('STORE_NAME', 'VINTAGE VINYL RECORD SHOP'),
    logoUrl: getSetting('CUSTOM_LOGO_URL', ''),
    hasDiscogsToken: Boolean(getSetting('DISCOGS_TOKEN')),
    discogsTokenMasked: mask(getSetting('DISCOGS_TOKEN'))
  });
});

app.post('/api/settings', requireAuth, async (req, res) => {
  const {
    DISCOGS_TOKEN,
    DISCOGS_USERNAME,
    DISCOGS_FOLDER_ID,
    DISCOGS_CURRENCY,
    STORE_NAME,
    APP_PASSWORD
  } = req.body || {};

  if (DISCOGS_TOKEN !== undefined && !DISCOGS_TOKEN.includes('••••')) {
    setSetting('DISCOGS_TOKEN', DISCOGS_TOKEN.trim());
    if (!DISCOGS_USERNAME) {
      setSetting('DISCOGS_USERNAME', '');
    }
  }
  if (DISCOGS_USERNAME !== undefined) {
    setSetting('DISCOGS_USERNAME', DISCOGS_USERNAME.trim());
  }
  if (DISCOGS_FOLDER_ID !== undefined) {
    setSetting('DISCOGS_FOLDER_ID', String(DISCOGS_FOLDER_ID).trim() || '1');
  }
  if (DISCOGS_CURRENCY !== undefined) {
    setSetting('DISCOGS_CURRENCY', String(DISCOGS_CURRENCY).trim().toUpperCase() || 'USD');
  }
  if (STORE_NAME !== undefined && STORE_NAME.trim().length > 0) {
    setSetting('STORE_NAME', STORE_NAME.trim().toUpperCase());
  }
  if (APP_PASSWORD && APP_PASSWORD.trim().length > 0) {
    setSetting('APP_PASSWORD', APP_PASSWORD.trim());
    const token = createAuthToken();
    res.cookie('vinyl_session', token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000
    });
  }

  let resolvedUsername = getSetting('DISCOGS_USERNAME');
  let discogsError = null;
  if (getSetting('DISCOGS_TOKEN')) {
    try {
      resolvedUsername = await getDiscogsUsername(true);
    } catch (err) {
      discogsError = err.message;
    }
  }

  res.json({
    ok: true,
    discogsUsername: resolvedUsername || '',
    discogsError
  });
});

app.post('/api/settings/logo', requireAuth, (req, res) => {
  try {
    const { dataUrl } = req.body || {};
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return res.status(400).json({ error: 'INVALID IMAGE FILE. PLEASE SELECT A PNG, JPG, GIF, WEBP, OR SVG.' });
    }
    const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,(.+)$/i);
    if (!match) {
      return res.status(400).json({ error: 'UNSUPPORTED IMAGE FORMAT.' });
    }
    const mimeExt = match[1].toLowerCase();
    const ext = mimeExt === 'jpeg' ? 'jpg' : (mimeExt === 'svg+xml' ? 'svg' : mimeExt);
    const buffer = Buffer.from(match[2], 'base64');

    for (const f of fs.readdirSync(BRANDING_DIR)) {
      if (f.startsWith('logo.')) {
        try { fs.unlinkSync(path.join(BRANDING_DIR, f)); } catch (_) {}
      }
    }

    const filename = `logo.${ext}`;
    fs.writeFileSync(path.join(BRANDING_DIR, filename), buffer);
    const logoUrl = `/data/branding/${filename}?v=${Date.now()}`;
    setSetting('CUSTOM_LOGO_URL', logoUrl);
    res.json({ ok: true, logoUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/settings/logo', requireAuth, (req, res) => {
  try {
    for (const f of fs.readdirSync(BRANDING_DIR)) {
      if (f.startsWith('logo.')) {
        try { fs.unlinkSync(path.join(BRANDING_DIR, f)); } catch (_) {}
      }
    }
    setSetting('CUSTOM_LOGO_URL', '');
    res.json({ ok: true, logoUrl: '' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/settings/test-discogs', requireAuth, async (req, res) => {
  try {
    const { DISCOGS_TOKEN } = req.body || {};
    if (DISCOGS_TOKEN && !DISCOGS_TOKEN.includes('••••')) {
      setSetting('DISCOGS_TOKEN', DISCOGS_TOKEN.trim());
    }
    const username = await getDiscogsUsername(true);
    if (!username) {
      return res.status(400).json({ error: 'NO DISCOGS PERSONAL ACCESS TOKEN ENTERED.' });
    }
    const collectionValue = await getUserCollectionValue();
    res.json({ ok: true, username, collectionValue });
  } catch (err) {
    res.status(401).json({ error: err.message });
  }
});

// --- DISCOGS SEARCH & LIVE MARKETPLACE LOOKUP ROUTES ---

app.get('/api/scan/search', requireAuth, async (req, res) => {
  try {
    const { barcode, q, artist, title, catno } = req.query;
    let candidates = [];
    let source = 'discogs';
    const hasDiscogsToken = Boolean(getSetting('DISCOGS_TOKEN'));

    if (hasDiscogsToken) {
      try {
        candidates = await searchDiscogs({
          barcode,
          query: q,
          artist,
          title,
          catno
        });
      } catch (err) {
        if (!q && !artist && !title) throw err;
      }
    }

    if (candidates.length === 0 && (q || artist || title)) {
      source = 'itunes_fallback';
      candidates = await searchItunesFallback({
        artist,
        title,
        query: q
      });
    }

    const enriched = candidates.map(c => {
      const existing = getAlbumByDiscogsId(c.discogs_id);
      return {
        ...c,
        in_collection: Boolean(existing),
        collection_id: existing ? existing.id : null,
        source
      };
    });

    res.json({ results: enriched, source });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/marketplace/search', requireAuth, async (req, res) => {
  try {
    const { q, artist, title, catno, barcode } = req.query;
    const candidates = await searchDiscogs({
      query: q,
      artist,
      title,
      catno,
      barcode
    });
    const enriched = candidates.map(c => {
      const existing = getAlbumByDiscogsId(c.discogs_id);
      return {
        ...c,
        in_collection: Boolean(existing),
        collection_id: existing ? existing.id : null,
        marketplace_url: `https://www.discogs.com/sell/release/${c.discogs_id}`
      };
    });
    res.json({ results: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/marketplace/release/:releaseId', requireAuth, async (req, res) => {
  try {
    const releaseId = parseInt(req.params.releaseId, 10);
    if (!Number.isFinite(releaseId)) {
      return res.status(400).json({ error: 'INVALID DISCOGS RELEASE ID' });
    }
    const market = await getMarketplaceData(releaseId);
    res.json({
      releaseId,
      marketplace_url: `https://www.discogs.com/sell/release/${releaseId}`,
      ...market
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- COLLECTION CRUD, STATS & DISCOGS SYNC ROUTES ---

app.get('/api/collection', requireAuth, (req, res) => {
  const { search, genre, sort, item_status, cleaned, vinyl_type } = req.query;
  const albums = getAllAlbums({ search, genre, sort, item_status, cleaned, vinyl_type });
  res.json({ albums });
});

app.get('/api/collection/:id', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  let album = getAlbumById(id);
  if (!album) return res.status(404).json({ error: 'RECORD NOT FOUND' });

  if (album.discogs_id && (!Array.isArray(album.tracklist) || album.tracklist.length === 0)) {
    try {
      const details = await getReleaseDetails(album.discogs_id);
      if (details) {
        album = updateAlbumReleaseDetails(id, details);
      }
    } catch (err) {
      console.warn(`Could not auto-sync tracklist for release ${album.discogs_id}:`, err.message);
    }
  }

  res.json({ album });
});

app.get('/api/stats', requireAuth, (req, res) => {
  const stats = getCollectionStats();
  res.json({
    ...stats,
    storeName: getSetting('STORE_NAME', 'VINTAGE VINYL RECORD SHOP'),
    logoUrl: getSetting('CUSTOM_LOGO_URL', ''),
    currency: getSetting('DISCOGS_CURRENCY', 'USD'),
    marketSync: { ...marketSyncJob }
  });
});

app.get('/api/backup', requireAuth, (req, res) => {
  const albums = getAllAlbums({ sort: 'artist_asc' });
  const stats = getCollectionStats();
  const payload = {
    application: 'Vintage Vinyl Database',
    exportedAt: new Date().toISOString(),
    stats: {
      totalRecords: stats.totalRecords,
      totalSuggestedValue: stats.totalSuggestedValue,
      totalLowestValue: stats.totalLowestValue,
      totalPurchaseCost: stats.totalPurchaseCost,
      totalSalePrice: stats.totalSalePrice,
      discogsCollectionValue: stats.discogsCollectionValue
    },
    albums
  };
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="VVD_BACKUP_${stamp}.json"`);
  res.send(JSON.stringify(payload, null, 2));
});

app.post('/api/collection/import-discogs', requireAuth, async (req, res) => {
  try {
    const { username, items } = await fetchUserDiscogsCollection();
    let importedCount = 0;
    let updatedCount = 0;

    for (const item of items) {
      const existing = getAlbumByDiscogsId(item.discogs_id);
      if (item.cover_url && (!existing || !existing.local_cover)) {
        const localCover = await downloadCoverImage(item.cover_url, item.discogs_id);
        if (localCover) {
          item.local_cover = localCover;
        }
      }
      addAlbum(item);
      if (existing) {
        updatedCount++;
      } else {
        importedCount++;
      }
    }

    const collectionValue = await getUserCollectionValue();

    res.json({
      ok: true,
      username,
      totalFetched: items.length,
      importedCount,
      updatedCount,
      collectionValue
    });
  } catch (err) {
    console.error('Discogs import error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * Push local records and/or grades & notes up to the user's Discogs Collection.
 * mode = 'unsynced' (default): adds local-only records to Discogs + pushes their grades/notes.
 * mode = 'all': adds any unsynced records AND pushes Media Grade, Sleeve Grade, Rating, and Notes for all synced records.
 * Local-only fields (sale_price, purchase_cost, item_status, cleaned, inner_sleeve_missing) are NEVER pushed.
 */
app.post('/api/collection/push-discogs', requireAuth, async (req, res) => {
  try {
    if (!getSetting('DISCOGS_TOKEN')) {
      return res.status(400).json({ error: 'NO DISCOGS PERSONAL ACCESS TOKEN CONFIGURED IN SYSTEM CONFIGURATION.' });
    }
    const username = await getDiscogsUsername(true);
    if (!username) {
      return res.status(400).json({ error: 'COULD NOT RESOLVE DISCOGS USERNAME FROM TOKEN.' });
    }

    const mode = req.body?.mode === 'all' ? 'all' : 'unsynced';
    const allAlbums = getAllAlbums();
    const targets = mode === 'all'
      ? allAlbums.filter(a => Boolean(a.discogs_id))
      : allAlbums.filter(a => Boolean(a.discogs_id) && (!a.discogs_synced || !a.discogs_instance_id));

    let addedToDiscogs = 0;
    let fieldsUpdated = 0;
    let failed = 0;
    const errors = [];

    for (const album of targets) {
      try {
        let instanceId = album.discogs_instance_id;
        let folderId = album.discogs_folder_id || 1;

        // Add to Discogs collection if not yet synced
        if (!album.discogs_synced || !instanceId) {
          const addRes = await addReleaseToDiscogsCollection(album.discogs_id);
          if (addRes.synced) {
            instanceId = addRes.instanceId;
            folderId = addRes.folderId || 1;
            addAlbum({
              ...album,
              discogs_synced: 1,
              discogs_instance_id: instanceId,
              discogs_folder_id: folderId
            });
            addedToDiscogs++;
            await sleep(400);
          }
        }

        // Push Media Grade, Sleeve Grade, Rating, and Notes
        if (instanceId) {
          const updRes = await updateDiscogsCollectionInstance({
            releaseId: album.discogs_id,
            instanceId,
            folderId,
            rating: album.rating,
            condition: album.condition,
            sleeveCondition: album.sleeve_condition,
            notes: album.notes
          });
          if (updRes.synced) {
            fieldsUpdated++;
          } else if (updRes.error) {
            errors.push(`${album.artist} - ${album.title}: ${updRes.error}`);
          }
          await sleep(450);
        }
      } catch (err) {
        failed++;
        errors.push(`${album.artist} - ${album.title}: ${err.message}`);
        await sleep(500);
      }
    }

    res.json({
      ok: true,
      username,
      mode,
      totalProcessed: targets.length,
      addedToDiscogs,
      fieldsUpdated,
      failed,
      errors: errors.slice(0, 10)
    });
  } catch (err) {
    console.error('Discogs push error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/collection/:id/refresh-market', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    let album = getAlbumById(id);
    if (!album) return res.status(404).json({ error: 'RECORD NOT FOUND' });
    if (!album.discogs_id) {
      return res.status(400).json({ error: 'NO DISCOGS RELEASE ID ON THIS RECORD' });
    }

    if (!Array.isArray(album.tracklist) || album.tracklist.length === 0) {
      try {
        const details = await getReleaseDetails(album.discogs_id);
        if (details) {
          album = updateAlbumReleaseDetails(id, details);
        }
      } catch (err) {
        console.warn(`Could not fetch tracklist for ${album.discogs_id}:`, err.message);
      }
    }

    const market = await getMarketplaceData(album.discogs_id);
    const updated = updateAlbumMarketData(id, market);
    res.json({ ok: true, album: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function runMarketSyncJob(onlyMissing = false) {
  if (marketSyncJob.running) return;

  const all = getAllAlbums();
  const targets = all.filter(a => {
    if (!a.discogs_id) return false;
    if (onlyMissing) {
      return a.market_updated_at === null || a.market_num_for_sale === null;
    }
    return true;
  });

  marketSyncJob.running = true;
  marketSyncJob.total = targets.length;
  marketSyncJob.completed = 0;
  marketSyncJob.updated = 0;
  marketSyncJob.failed = 0;
  marketSyncJob.currentTitle = targets.length > 0 ? `${targets[0].artist} - ${targets[0].title}` : '';
  marketSyncJob.startedAt = new Date().toISOString();
  marketSyncJob.finishedAt = null;
  marketSyncJob.lastError = null;

  try {
    await getUserCollectionValue();

    for (const album of targets) {
      marketSyncJob.currentTitle = `${album.artist} - ${album.title}`;
      try {
        if (!Array.isArray(album.tracklist) || album.tracklist.length === 0) {
          const details = await getReleaseDetails(album.discogs_id);
          if (details) {
            updateAlbumReleaseDetails(album.id, details);
          }
          await sleep(600);
        }
        const market = await getMarketplaceData(album.discogs_id);
        if (market) {
          updateAlbumMarketData(album.id, market);
          marketSyncJob.updated++;
          const delayMs = market.rateLimitRemaining <= 6 ? 4000 : 1200;
          await sleep(delayMs);
        }
      } catch (err) {
        marketSyncJob.failed++;
        marketSyncJob.lastError = err.message;
        await sleep(1500);
      }
      marketSyncJob.completed++;
    }
  } finally {
    marketSyncJob.running = false;
    marketSyncJob.currentTitle = '';
    marketSyncJob.finishedAt = new Date().toISOString();
  }
}

app.post('/api/collection/refresh-market', requireAuth, (req, res) => {
  const onlyMissing = Boolean(req.body?.onlyMissing);
  if (marketSyncJob.running) {
    return res.json({ ok: true, alreadyRunning: true, status: { ...marketSyncJob } });
  }
  runMarketSyncJob(onlyMissing).catch(err => {
    console.error('Market sync job error:', err.message);
  });
  res.json({ ok: true, started: true, status: { ...marketSyncJob } });
});

app.get('/api/collection/market-sync-status', requireAuth, (req, res) => {
  res.json({ ...marketSyncJob });
});

app.post('/api/collection', requireAuth, async (req, res) => {
  try {
    let albumData = { ...req.body };
    let discogsSyncResult = { synced: false };

    if (albumData.discogs_id && getSetting('DISCOGS_TOKEN') && albumData.source !== 'itunes_fallback') {
      try {
        const fullDetails = await getReleaseDetails(albumData.discogs_id);
        if (fullDetails) {
          albumData = {
            ...fullDetails,
            ...albumData,
            cover_url: fullDetails.cover_url || albumData.cover_url,
            tracklist: fullDetails.tracklist?.length ? fullDetails.tracklist : (albumData.tracklist || []),
            genres: fullDetails.genres?.length ? fullDetails.genres : (albumData.genres || []),
            styles: fullDetails.styles?.length ? fullDetails.styles : (albumData.styles || []),
            formats: fullDetails.formats?.length ? fullDetails.formats : (albumData.formats || []),
            market_lowest_price: fullDetails.market_lowest_price ?? albumData.market_lowest_price,
            market_num_for_sale: fullDetails.market_num_for_sale ?? albumData.market_num_for_sale,
            market_currency: fullDetails.market_currency || albumData.market_currency
          };
        }
      } catch (err) {
        console.warn('Could not fetch full Discogs release details:', err.message);
      }

      try {
        const market = await getMarketplaceData(albumData.discogs_id);
        if (market) {
          albumData.market_lowest_price = market.lowest_price ?? albumData.market_lowest_price;
          albumData.market_num_for_sale = market.num_for_sale ?? albumData.market_num_for_sale;
          albumData.market_currency = market.currency || albumData.market_currency || 'USD';
          albumData.market_price_suggestions = market.price_suggestions || {};
          albumData.market_updated_at = new Date().toISOString();
        }
      } catch (mktErr) {
        console.warn('Could not fetch Discogs marketplace data:', mktErr.message);
      }

      try {
        discogsSyncResult = await addReleaseToDiscogsCollection(albumData.discogs_id);
        if (discogsSyncResult.synced) {
          albumData.discogs_synced = 1;
          albumData.discogs_instance_id = discogsSyncResult.instanceId;
          albumData.discogs_folder_id = discogsSyncResult.folderId || 1;
        }
      } catch (syncErr) {
        console.warn('Could not sync release to remote Discogs collection:', syncErr.message);
        discogsSyncResult = { synced: false, error: syncErr.message };
      }
    }

    if (albumData.cover_url) {
      const localCover = await downloadCoverImage(albumData.cover_url, albumData.discogs_id);
      if (localCover) {
        albumData.local_cover = localCover;
      }
    }

    const saved = addAlbum(albumData);
    res.status(201).json({ album: saved, discogsSync: discogsSyncResult });
  } catch (err) {
    console.error('Error adding album:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/collection/:id/sync-discogs', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    let album = getAlbumById(id);
    if (!album) return res.status(404).json({ error: 'RECORD NOT FOUND' });

    const isItunesUrl = (album.discogs_url || '').includes('apple.com');
    if (!album.discogs_id || isItunesUrl) {
      const matches = await searchDiscogs({
        barcode: album.barcode,
        artist: album.artist,
        title: album.title,
        catno: album.catno
      });
      if (!matches || matches.length === 0) {
        return res.status(404).json({
          error: `NO MATCHING DISCOGS RELEASE FOUND FOR "${album.artist} - ${album.title}".`
        });
      }
      const best = matches[0];
      album.discogs_id = best.discogs_id;
      album.discogs_url = best.discogs_url || album.discogs_url;
      album.label = album.label || best.label;
      album.catno = album.catno || best.catno;
    }

    const syncRes = await addReleaseToDiscogsCollection(album.discogs_id);
    const market = await getMarketplaceData(album.discogs_id);
    let details = null;
    if (!Array.isArray(album.tracklist) || album.tracklist.length === 0) {
      try {
        details = await getReleaseDetails(album.discogs_id);
      } catch (_) {}
    }

    const updated = addAlbum({
      ...album,
      tracklist: details?.tracklist?.length ? details.tracklist : album.tracklist,
      country: details?.country || album.country,
      barcode: details?.barcode || album.barcode,
      discogs_synced: syncRes.synced ? 1 : 0,
      discogs_instance_id: syncRes.instanceId || album.discogs_instance_id,
      discogs_folder_id: syncRes.folderId || album.discogs_folder_id || 1,
      market_lowest_price: market?.lowest_price ?? album.market_lowest_price,
      market_num_for_sale: market?.num_for_sale ?? album.market_num_for_sale,
      market_currency: market?.currency || album.market_currency || 'USD',
      market_price_suggestions: market?.price_suggestions || album.market_price_suggestions
    });

    res.json({ album: updated, discogsSync: syncRes });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/collection/bulk', requireAuth, async (req, res) => {
  try {
    const { ids, updates = {}, syncToDiscogs = false } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ error: 'NO RECORDS SELECTED FOR BULK EDIT.' });
    }

    const cleanUpdates = {};
    const allowedFields = [
      'condition',
      'sleeve_condition',
      'inner_sleeve_missing',
      'vinyl_type',
      'item_status',
      'cleaned',
      'purchase_cost',
      'sale_price',
      'rating'
    ];
    for (const key of allowedFields) {
      if (updates[key] !== undefined && updates[key] !== '') {
        cleanUpdates[key] = updates[key];
      }
    }

    if (Object.keys(cleanUpdates).length === 0) {
      return res.status(400).json({ error: 'CHOOSE AT LEAST ONE FIELD TO UPDATE.' });
    }

    let updatedCount = 0;
    let discogsSyncedCount = 0;
    const hasDiscogsSyncFields =
      cleanUpdates.rating !== undefined ||
      cleanUpdates.condition !== undefined ||
      cleanUpdates.sleeve_condition !== undefined;
    const canSyncDiscogs = Boolean(syncToDiscogs && hasDiscogsSyncFields && getSetting('DISCOGS_TOKEN'));

    for (const rawId of ids) {
      const id = parseInt(rawId, 10);
      if (!Number.isFinite(id)) continue;
      const updated = updateAlbum(id, cleanUpdates);
      if (!updated) continue;
      updatedCount++;

      if (canSyncDiscogs && updated.discogs_id && updated.discogs_instance_id) {
        try {
          const syncRes = await updateDiscogsCollectionInstance({
            releaseId: updated.discogs_id,
            instanceId: updated.discogs_instance_id,
            folderId: updated.discogs_folder_id || 1,
            rating: cleanUpdates.rating !== undefined ? updated.rating : undefined,
            condition: cleanUpdates.condition !== undefined ? updated.condition : undefined,
            sleeveCondition: cleanUpdates.sleeve_condition !== undefined ? updated.sleeve_condition : undefined
          });
          if (syncRes.synced) discogsSyncedCount++;
          await sleep(350);
        } catch (err) {
          console.warn(`Bulk Discogs sync error for album ${id}:`, err.message);
        }
      }
    }

    res.json({
      ok: true,
      updatedCount,
      discogsSyncedCount
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/collection/:id', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const body = req.body || {};
  const updated = updateAlbum(id, body);
  if (!updated) {
    return res.status(404).json({ error: 'RECORD NOT FOUND' });
  }

  let discogsSync = { synced: false, skipped: true };
  if (
    updated.discogs_id &&
    updated.discogs_instance_id &&
    getSetting('DISCOGS_TOKEN') &&
    (body.rating !== undefined || body.condition !== undefined || body.sleeve_condition !== undefined || body.notes !== undefined)
  ) {
    try {
      discogsSync = await updateDiscogsCollectionInstance({
        releaseId: updated.discogs_id,
        instanceId: updated.discogs_instance_id,
        folderId: updated.discogs_folder_id || 1,
        rating: body.rating !== undefined ? updated.rating : undefined,
        condition: body.condition !== undefined ? updated.condition : undefined,
        sleeveCondition: body.sleeve_condition !== undefined ? updated.sleeve_condition : undefined,
        notes: body.notes !== undefined ? updated.notes : undefined
      });
    } catch (err) {
      console.warn('Could not push edits to Discogs:', err.message);
      discogsSync = { synced: false, error: err.message };
    }
  }

  res.json({ album: updated, discogsSync });
});

app.delete('/api/collection/:id', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const existing = getAlbumById(id);

  if (existing && existing.discogs_id && existing.discogs_instance_id && getSetting('DISCOGS_TOKEN')) {
    try {
      await removeReleaseFromDiscogsCollection(
        existing.discogs_id,
        existing.discogs_instance_id,
        existing.discogs_folder_id || 1
      );
    } catch (err) {
      console.warn('Could not remove release from remote Discogs collection:', err.message);
    }
  }

  deleteAlbum(id);
  res.json({ ok: true });
});

// --- SERVER STARTUP & GRACEFUL SHUTDOWN ---

const httpServer = http.createServer(app);
httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`Vintage Vinyl Database HTTP terminal listening on http://0.0.0.0:${PORT}`);
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down Vintage Vinyl Database cleanly...`);
  httpServer.close(() => {
    try {
      db.close();
      console.log('SQLite database closed cleanly.');
    } catch (err) {
      console.error('Error closing SQLite database:', err.message);
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
