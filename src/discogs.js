const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { COVERS_DIR, getSetting, setSetting } = require('./db');

const USER_AGENT = 'VintageVinylDatabase/1.6 +https://github.com/local/vintage-vinyl-database';

const CONDITION_TO_DISCOGS = {
  'M': 'Mint (M)',
  'NM': 'Near Mint (NM or M-)',
  'VG+': 'Very Good Plus (VG+)',
  'VG': 'Very Good (VG)',
  'G+': 'Good Plus (G+)',
  'G': 'Good (G)',
  'F': 'Fair (F)',
  'P': 'Poor (P)',
  'Generic': 'Generic',
  'None / Missing': 'No Cover'
};

let cachedCollectionFields = { username: '', fields: null };

function getCleanDiscogsToken() {
  let token = (getSetting('DISCOGS_TOKEN') || '').trim();
  if (!token) return '';
  token = token
    .replace(/^['"]+|['"]+$/g, '')
    .replace(/^Discogs\s+token\s*=\s*/i, '')
    .replace(/^Bearer\s+/i, '')
    .trim();
  return token;
}

function getDiscogsHeaders() {
  const token = getCleanDiscogsToken();
  const headers = {
    'User-Agent': USER_AGENT,
    'Accept': 'application/vnd.discogs.v2.plaintext+json'
  };
  if (token) {
    headers['Authorization'] = `Discogs token=${token}`;
  }
  return headers;
}

function withTokenParam(url) {
  const token = getCleanDiscogsToken();
  if (!token) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}token=${encodeURIComponent(token)}`;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function discogsFetch(url, options = {}) {
  const res = await fetch(withTokenParam(url), {
    ...options,
    headers: {
      ...getDiscogsHeaders(),
      ...(options.headers || {})
    }
  });

  if (res.status === 429) {
    await sleep(3000);
    return fetch(withTokenParam(url), {
      ...options,
      headers: {
        ...getDiscogsHeaders(),
        ...(options.headers || {})
      }
    });
  }

  return res;
}

async function searchDiscogs({ barcode, artist, title, catno, query }) {
  const results = [];

  async function runQuery(paramsObj) {
    const params = new URLSearchParams({
      per_page: '15',
      ...paramsObj
    });
    const res = await discogsFetch(`https://api.discogs.com/database/search?${params.toString()}`);
    if (!res.ok) {
      const errText = await res.text();
      if (res.status === 401) {
        throw new Error(
          'Discogs authentication required or invalid DISCOGS_TOKEN. Please add your Discogs Personal Access Token in System Configuration.'
        );
      }
      throw new Error(`Discogs API error (${res.status}): ${errText}`);
    }
    const data = await res.json();
    return data.results || [];
  }

  if (barcode) {
    const cleanBarcode = barcode.replace(/[^0-9A-Za-z]/g, '');
    let items = await runQuery({ barcode: cleanBarcode, type: 'release' });
    if (items.length === 0) {
      items = await runQuery({ q: cleanBarcode, type: 'release' });
    }
    results.push(...items);
  }

  if (results.length === 0 && catno) {
    const items = await runQuery({ catno, format: 'Vinyl', type: 'release' });
    if (items.length === 0) {
      const allFormats = await runQuery({ catno, type: 'release' });
      results.push(...allFormats);
    } else {
      results.push(...items);
    }
  }

  if (results.length === 0 && (artist || title)) {
    const qParams = { type: 'release', format: 'Vinyl' };
    if (artist) qParams.artist = artist;
    if (title) qParams.release_title = title;
    if (catno) qParams.catno = catno;
    let items = await runQuery(qParams);

    if (items.length === 0) {
      const combined = [artist, title, catno].filter(Boolean).join(' ');
      items = await runQuery({ q: combined, format: 'Vinyl', type: 'release' });
    }
    if (items.length === 0) {
      const combined = [artist, title, catno].filter(Boolean).join(' ');
      items = await runQuery({ q: combined, type: 'release' });
    }
    results.push(...items);
  }

  if (results.length === 0 && query) {
    let items = await runQuery({ q: query, format: 'Vinyl', type: 'release' });
    if (items.length === 0) {
      items = await runQuery({ q: query, type: 'release' });
    }
    results.push(...items);
  }

  return results.map(normalizeSearchResult);
}

function normalizeSearchResult(item) {
  let artist = 'Unknown Artist';
  let albumTitle = item.title || 'Unknown Title';
  if (item.title && item.title.includes(' - ')) {
    const parts = item.title.split(' - ');
    artist = parts[0].trim();
    albumTitle = parts.slice(1).join(' - ').trim();
  }
  artist = artist.replace(/\s+\(\d+\)$/, '');

  const coverUrl = (item.cover_image && !item.cover_image.endsWith('spacer.gif'))
    ? item.cover_image
    : (item.thumb || '');

  return {
    discogs_id: item.id,
    master_id: item.master_id || null,
    title: albumTitle,
    artist,
    year: item.year ? parseInt(item.year, 10) || null : null,
    label: Array.isArray(item.label) && item.label.length > 0 ? item.label[0] : '',
    catno: item.catno || '',
    country: item.country || '',
    genres: Array.isArray(item.genre) ? item.genre : [],
    styles: Array.isArray(item.style) ? item.style : [],
    formats: Array.isArray(item.format) ? item.format : [],
    cover_url: coverUrl,
    barcode: Array.isArray(item.barcode) && item.barcode.length > 0 ? item.barcode[0] : '',
    discogs_url: item.uri ? `https://www.discogs.com${item.uri}` : `https://www.discogs.com/release/${item.id}`
  };
}

async function getReleaseDetails(releaseId) {
  const res = await discogsFetch(`https://api.discogs.com/releases/${releaseId}`);
  if (!res.ok) {
    return null;
  }
  const data = await res.json();

  const artists = Array.isArray(data.artists)
    ? data.artists.map(a => a.name.replace(/\s+\(\d+\)$/, '')).join(', ')
    : 'Unknown Artist';

  const primaryImage = Array.isArray(data.images) && data.images.length > 0
    ? (data.images.find(img => img.type === 'primary') || data.images[0]).uri
    : (data.thumb || '');

  const labelObj = Array.isArray(data.labels) && data.labels.length > 0 ? data.labels[0] : {};
  const barcodeIds = Array.isArray(data.identifiers)
    ? data.identifiers.filter(i => i.type === 'Barcode').map(i => i.value)
    : [];

  const formats = Array.isArray(data.formats)
    ? data.formats.map(f => [f.name, ...(f.descriptions || [])].join(', '))
    : [];

  const tracklist = Array.isArray(data.tracklist)
    ? data.tracklist
        .filter(t => t.type_ === 'track' || t.title)
        .map(t => ({
          position: t.position || '',
          title: t.title || '',
          duration: t.duration || ''
        }))
    : [];

  return {
    discogs_id: data.id,
    master_id: data.master_id || null,
    title: data.title || 'Unknown Title',
    artist: artists,
    year: data.year || null,
    label: labelObj.name || '',
    catno: labelObj.catno || '',
    country: data.country || '',
    genres: Array.isArray(data.genres) ? data.genres : [],
    styles: Array.isArray(data.styles) ? data.styles : [],
    formats,
    cover_url: primaryImage,
    barcode: barcodeIds[0] || '',
    tracklist,
    discogs_url: data.uri || `https://www.discogs.com/release/${data.id}`,
    market_lowest_price: typeof data.lowest_price === 'number' ? data.lowest_price : null,
    market_num_for_sale: typeof data.num_for_sale === 'number' ? data.num_for_sale : null,
    market_currency: getSetting('DISCOGS_CURRENCY', 'USD') || 'USD'
  };
}

async function getMarketplaceData(releaseId) {
  if (!releaseId) return null;

  const currency = getSetting('DISCOGS_CURRENCY', 'USD') || 'USD';
  let lowest_price = null;
  let num_for_sale = null;
  let resolvedCurrency = currency;
  let price_suggestions = {};
  let rateLimitRemaining = 60;

  try {
    const statsRes = await discogsFetch(
      `https://api.discogs.com/marketplace/stats/${encodeURIComponent(releaseId)}?curr_abbr=${encodeURIComponent(currency)}`
    );
    const rem = parseInt(statsRes.headers.get('x-discogs-ratelimit-remaining') || '60', 10);
    if (Number.isFinite(rem)) rateLimitRemaining = Math.min(rateLimitRemaining, rem);

    if (statsRes.ok) {
      const stats = await statsRes.json();
      if (stats.lowest_price && typeof stats.lowest_price.value === 'number') {
        lowest_price = Number(stats.lowest_price.value.toFixed(2));
        if (stats.lowest_price.currency) resolvedCurrency = stats.lowest_price.currency;
      }
      if (typeof stats.num_for_sale === 'number') {
        num_for_sale = stats.num_for_sale;
      }
    }
  } catch (err) {
    console.warn(`Marketplace stats error for release ${releaseId}:`, err.message);
  }

  if (getCleanDiscogsToken()) {
    try {
      const sugRes = await discogsFetch(
        `https://api.discogs.com/marketplace/price_suggestions/${encodeURIComponent(releaseId)}`
      );
      const rem = parseInt(sugRes.headers.get('x-discogs-ratelimit-remaining') || '60', 10);
      if (Number.isFinite(rem)) rateLimitRemaining = Math.min(rateLimitRemaining, rem);

      if (sugRes.ok) {
        const sugData = await sugRes.json();
        if (sugData && typeof sugData === 'object') {
          price_suggestions = sugData;
          const firstEntry = Object.values(sugData).find(v => v && v.currency);
          if (firstEntry && firstEntry.currency) {
            resolvedCurrency = firstEntry.currency;
          }
        }
      }
    } catch (err) {
      console.warn(`Price suggestions error for release ${releaseId}:`, err.message);
    }
  }

  return {
    lowest_price,
    num_for_sale,
    currency: resolvedCurrency,
    price_suggestions,
    rateLimitRemaining
  };
}

async function getUserCollectionValue() {
  const token = getCleanDiscogsToken();
  if (!token) return null;

  const username = await getDiscogsUsername();
  if (!username) return null;

  try {
    const res = await discogsFetch(
      `https://api.discogs.com/users/${encodeURIComponent(username)}/collection/value`
    );
    if (!res.ok) return null;
    const data = await res.json();
    const result = {
      minimum: data.minimum || '',
      median: data.median || '',
      maximum: data.maximum || '',
      updatedAt: new Date().toISOString()
    };
    setSetting('DISCOGS_COLLECTION_VALUE', JSON.stringify(result));
    return result;
  } catch (err) {
    console.warn('Could not fetch Discogs collection value:', err.message);
    return null;
  }
}

async function searchItunesFallback({ artist, title, query }) {
  const term = [artist, title, query].filter(Boolean).join(' ').trim();
  if (!term) return [];

  const params = new URLSearchParams({
    term,
    entity: 'album',
    limit: '10'
  });
  const res = await fetch(`https://itunes.apple.com/search?${params.toString()}`);
  if (!res.ok) return [];
  const data = await res.json();

  return (data.results || []).map(item => {
    const highResCover = item.artworkUrl100
      ? item.artworkUrl100.replace('100x100bb', '600x600bb')
      : '';
    return {
      discogs_id: null,
      itunes_id: item.collectionId,
      source: 'itunes_fallback',
      master_id: null,
      title: item.collectionName || 'Unknown Title',
      artist: item.artistName || 'Unknown Artist',
      year: item.releaseDate ? new Date(item.releaseDate).getFullYear() : null,
      label: item.copyright || '',
      catno: '',
      country: item.country || '',
      genres: item.primaryGenreName ? [item.primaryGenreName] : [],
      styles: [],
      formats: ['Vinyl LP'],
      cover_url: highResCover,
      barcode: '',
      tracklist: [],
      discogs_url: item.collectionViewUrl || ''
    };
  });
}

async function downloadCoverImage(imageUrl, discogsId) {
  if (!imageUrl || imageUrl.endsWith('spacer.gif')) return '';
  try {
    const res = await fetch(imageUrl, {
      headers: { 'User-Agent': USER_AGENT }
    });
    if (!res.ok) return '';

    const contentType = res.headers.get('content-type') || 'image/jpeg';
    let ext = '.jpg';
    if (contentType.includes('png')) ext = '.png';
    else if (contentType.includes('webp')) ext = '.webp';

    const filename = `cover_${discogsId || crypto.randomBytes(6).toString('hex')}${ext}`;
    const filePath = path.join(COVERS_DIR, filename);

    const arrayBuffer = await res.arrayBuffer();
    fs.writeFileSync(filePath, Buffer.from(arrayBuffer));

    return `/data/covers/${filename}`;
  } catch (err) {
    console.warn('Could not download cover image locally:', err.message);
    return '';
  }
}

async function getDiscogsUsername(forceVerify = false) {
  const token = getCleanDiscogsToken();
  if (!token) return '';

  if (!forceVerify) {
    const cached = getSetting('DISCOGS_USERNAME');
    if (cached) return cached;
  }

  const res = await discogsFetch('https://api.discogs.com/oauth/identity');

  if (!res.ok) {
    const errText = await res.text();
    if (res.status === 401) {
      throw new Error(
        'Discogs returned 401 Unauthorized: Your Personal Access Token is missing or invalid. Generate a Personal Access Token at https://www.discogs.com/settings/developers and save it in System Configuration.'
      );
    }
    throw new Error(`Discogs identity check failed (${res.status}): ${errText}`);
  }

  const data = await res.json();
  if (data && data.username) {
    setSetting('DISCOGS_USERNAME', data.username);
    return data.username;
  }
  return '';
}

async function addReleaseToDiscogsCollection(releaseId, folderId = null) {
  const token = getCleanDiscogsToken();
  if (!token) {
    throw new Error('No Discogs Personal Access Token configured in System Configuration.');
  }
  if (!releaseId) {
    return { synced: false, reason: 'No Discogs releaseId' };
  }

  const username = await getDiscogsUsername(true);
  if (!username) {
    throw new Error('Could not resolve your Discogs username from the token.');
  }

  const targetFolder = folderId || parseInt(getSetting('DISCOGS_FOLDER_ID', '1'), 10) || 1;
  const baseUrl = `https://api.discogs.com/users/${encodeURIComponent(username)}/collection/folders/${targetFolder}/releases/${encodeURIComponent(releaseId)}`;

  const res = await discogsFetch(baseUrl, { method: 'POST' });

  if (!res.ok) {
    const errText = await res.text();
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `Discogs collection sync error (${res.status}): Ensure your token was generated via "Generate new token" at discogs.com/settings/developers for user @${username}. Details: ${errText}`
      );
    }
    throw new Error(`Discogs collection sync error (${res.status}): ${errText}`);
  }

  const data = await res.json();
  return {
    synced: true,
    username,
    folderId: targetFolder,
    instanceId: data.instance_id || null,
    resourceUrl: data.resource_url || ''
  };
}

async function getCollectionFields(username) {
  if (cachedCollectionFields.username === username && Array.isArray(cachedCollectionFields.fields)) {
    return cachedCollectionFields.fields;
  }
  const res = await discogsFetch(
    `https://api.discogs.com/users/${encodeURIComponent(username)}/collection/fields`
  );
  if (!res.ok) return [];
  const data = await res.json();
  const fields = Array.isArray(data.fields) ? data.fields : [];
  cachedCollectionFields = { username, fields };
  return fields;
}

async function updateDiscogsCollectionInstance({ releaseId, instanceId, folderId = 1, rating, condition, sleeveCondition, notes }) {
  const token = getCleanDiscogsToken();
  if (!token || !releaseId || !instanceId) {
    return { synced: false, reason: 'Missing Discogs token, releaseId, or instanceId' };
  }

  const username = await getDiscogsUsername();
  if (!username) {
    return { synced: false, reason: 'Could not resolve Discogs username' };
  }

  const targetFolder = parseInt(folderId, 10) || parseInt(getSetting('DISCOGS_FOLDER_ID', '1'), 10) || 1;
  const instanceBase = `https://api.discogs.com/users/${encodeURIComponent(username)}/collection/folders/${targetFolder}/releases/${encodeURIComponent(releaseId)}/instances/${encodeURIComponent(instanceId)}`;
  const updatedFields = [];
  const errors = [];

  if (rating !== undefined && rating !== null) {
    const ratingRes = await discogsFetch(instanceBase, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: Math.max(0, Math.min(5, parseInt(rating, 10) || 0)) })
    });
    if (ratingRes.ok || ratingRes.status === 204) {
      updatedFields.push('rating');
    } else {
      errors.push(`rating (${ratingRes.status})`);
    }
  }

  if (condition !== undefined || sleeveCondition !== undefined || notes !== undefined) {
    const fields = await getCollectionFields(username);
    const mediaField = fields.find(f => /media\s*condition/i.test(f.name || '')) || { id: 1 };
    const sleeveField = fields.find(f => /sleeve\s*condition/i.test(f.name || '')) || { id: 2 };
    const notesField = fields.find(f => /^notes$/i.test((f.name || '').trim())) || { id: 3 };

    if (condition !== undefined && mediaField?.id) {
      const discogsCond = CONDITION_TO_DISCOGS[condition] || condition;
      const condRes = await discogsFetch(`${instanceBase}/fields/${mediaField.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: discogsCond })
      });
      if (condRes.ok || condRes.status === 204) {
        updatedFields.push('condition');
      } else {
        errors.push(`condition (${condRes.status})`);
      }
    }

    if (sleeveCondition !== undefined && sleeveField?.id) {
      const discogsSleeve = CONDITION_TO_DISCOGS[sleeveCondition] || sleeveCondition;
      const sleeveRes = await discogsFetch(`${instanceBase}/fields/${sleeveField.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: discogsSleeve })
      });
      if (sleeveRes.ok || sleeveRes.status === 204) {
        updatedFields.push('sleeve');
      } else {
        errors.push(`sleeve (${sleeveRes.status})`);
      }
    }

    if (notes !== undefined && notesField?.id) {
      const notesRes = await discogsFetch(`${instanceBase}/fields/${notesField.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: String(notes || '') })
      });
      if (notesRes.ok || notesRes.status === 204) {
        updatedFields.push('notes');
      } else {
        errors.push(`notes (${notesRes.status})`);
      }
    }
  }

  return {
    synced: errors.length === 0 && updatedFields.length > 0,
    updatedFields,
    error: errors.length > 0 ? `Partial/failed Discogs field sync: ${errors.join(', ')}` : null
  };
}

async function removeReleaseFromDiscogsCollection(releaseId, instanceId, folderId = null) {
  const token = getCleanDiscogsToken();
  if (!token || !releaseId || !instanceId) {
    return { removed: false };
  }

  const username = await getDiscogsUsername();
  if (!username) return { removed: false };

  const targetFolder = folderId || parseInt(getSetting('DISCOGS_FOLDER_ID', '1'), 10) || 1;
  const baseUrl = `https://api.discogs.com/users/${encodeURIComponent(username)}/collection/folders/${targetFolder}/releases/${encodeURIComponent(releaseId)}/instances/${encodeURIComponent(instanceId)}`;

  const res = await discogsFetch(baseUrl, { method: 'DELETE' });
  return { removed: res.ok || res.status === 204 };
}

async function fetchUserDiscogsCollection() {
  const token = getCleanDiscogsToken();
  if (!token) {
    throw new Error('No Discogs Personal Access Token configured. Please add your token in System Configuration first.');
  }

  const username = await getDiscogsUsername(true);
  if (!username) {
    throw new Error('Could not determine Discogs username from token.');
  }

  const allItems = [];
  let page = 1;
  let totalPages = 1;

  do {
    const baseUrl = `https://api.discogs.com/users/${encodeURIComponent(username)}/collection/folders/0/releases?page=${page}&per_page=100&sort=added&sort_order=desc`;
    const res = await discogsFetch(baseUrl);

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Failed to fetch Discogs collection (${res.status}): ${errText}`);
    }

    const data = await res.json();
    const releases = data.releases || [];
    totalPages = data.pagination?.pages || 1;

    for (const item of releases) {
      const info = item.basic_information || {};
      const artists = Array.isArray(info.artists) && info.artists.length > 0
        ? info.artists.map(a => (a.name || '').replace(/\s+\(\d+\)$/, '')).join(', ')
        : 'Unknown Artist';
      const labelObj = Array.isArray(info.labels) && info.labels.length > 0 ? info.labels[0] : {};
      const formats = Array.isArray(info.formats)
        ? info.formats.map(f => [f.name, ...(f.descriptions || [])].join(', '))
        : [];
      const coverUrl = (info.cover_image && !info.cover_image.endsWith('spacer.gif'))
        ? info.cover_image
        : (info.thumb || '');

      allItems.push({
        discogs_id: info.id || item.id,
        master_id: info.master_id || null,
        title: info.title || 'Unknown Title',
        artist: artists,
        year: info.year && info.year > 0 ? info.year : null,
        label: labelObj.name || '',
        catno: labelObj.catno || '',
        country: '',
        genres: Array.isArray(info.genres) ? info.genres : [],
        styles: Array.isArray(info.styles) ? info.styles : [],
        formats,
        cover_url: coverUrl,
        barcode: '',
        tracklist: [],
        discogs_url: `https://www.discogs.com/release/${info.id || item.id}`,
        rating: item.rating || 0,
        discogs_folder_id: item.folder_id || 1,
        discogs_instance_id: item.instance_id || null,
        discogs_synced: 1
      });
    }

    page++;
  } while (page <= totalPages && page <= 25);

  return {
    username,
    items: allItems
  };
}

module.exports = {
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
};
