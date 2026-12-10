/* =========================================================
   Vintage Vinyl Database — DOS TUI Client
   Keyboard-First + Mouse-Friendly
   ========================================================= */

(() => {
  const state = {
    authenticated: false,
    view: 'login',
    previousView: 'menu',
    menuIndex: 0,
    albums: [],
    selectedRow: 0,
    selectedIds: new Set(),
    currentAlbum: null,
    searchResults: [],
    stats: null,
    currency: 'USD',
    marketPollTimer: null
  };

  const CURRENCY_SYMBOLS = {
    USD: '$',
    EUR: '€',
    GBP: '£',
    CAD: 'CA$',
    AUD: 'A$',
    JPY: '¥'
  };

  const CONDITION_ORDER = [
    { code: 'M', key: 'Mint (M)' },
    { code: 'NM', key: 'Near Mint (NM or M-)' },
    { code: 'VG+', key: 'Very Good Plus (VG+)' },
    { code: 'VG', key: 'Very Good (VG)' },
    { code: 'G+', key: 'Good Plus (G+)' },
    { code: 'G', key: 'Good (G)' },
    { code: 'F', key: 'Fair (F)' },
    { code: 'P', key: 'Poor (P)' }
  ];

  const $ = (id) => document.getElementById(id);
  const esc = (str) => String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  function formatMoney(amount, currency = state.currency) {
    if (amount === null || amount === undefined || Number.isNaN(Number(amount))) {
      return '---';
    }
    const sym = CURRENCY_SYMBOLS[currency] || `${currency} `;
    return `${sym}${Number(amount).toFixed(2)}`;
  }

  function formatForSale(count) {
    if (count === null || count === undefined) return '---';
    return `${count}`;
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && state.view !== 'login') {
        state.authenticated = false;
        showView('login');
      }
      throw new Error(data.error || `HTTP ERROR ${res.status}`);
    }
    return data;
  }

  // --- Store / Terminal Name & Logo Sync ---
  function applyStoreName(name) {
    const clean = (name || 'VINTAGE VINYL RECORD SHOP').trim().toUpperCase();
    document.title = clean;
    if ($('window-bar-title')) $('window-bar-title').textContent = clean;
    if ($('header-store-name')) $('header-store-name').textContent = clean;
  }

  function applyLogo(logoUrl) {
    const slots = document.querySelectorAll('[data-logo-slot]');
    slots.forEach(slot => {
      if (logoUrl) {
        slot.innerHTML = `<img src="${esc(logoUrl)}" alt="Store Logo">`;
      } else {
        slot.innerHTML = '<div class="dos-logo-placeholder">[ STORE LOGO — UPLOAD IN OPTION 7 ]</div>';
      }
    });
    const preview = $('cfg-logo-preview');
    if (preview) {
      preview.innerHTML = logoUrl
        ? `<img src="${esc(logoUrl)}" alt="Store Logo">`
        : '<span class="txt-dim">NO LOGO</span>';
    }
  }

  // --- Live DOS Clock (12-Hour) ---
  function updateClock() {
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const yy = String(now.getFullYear()).slice(-2);
    let hours = now.getHours();
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    if (hours === 0) hours = 12;
    const mi = String(now.getMinutes()).padStart(2, '0');
    $('dos-clock').textContent = `${mm}/${dd}/${yy} ${hours}:${mi} ${ampm}`;
  }

  function setFooterHelp(line1, line2) {
    $('footer-line-1').textContent = line1;
    $('footer-line-2').textContent = line2;
  }

  // --- View Router ---
  function showView(viewName) {
    if (state.view !== viewName && state.view !== 'detail') {
      state.previousView = state.view;
    }
    state.view = viewName;

    document.querySelectorAll('.dos-view').forEach(el => el.classList.add('hidden'));
    const target = $(`view-${viewName}`);
    if (target) target.classList.remove('hidden');

    switch (viewName) {
      case 'login':
        setFooterHelp(
          'Enter Operator Access Password, then press <RETURN>',
          'Press <RETURN> to sign in'
        );
        setTimeout(() => $('login-password')?.focus(), 30);
        break;
      case 'menu':
        setFooterHelp(
          'Use UP or DOWN ARROW to select option, then <RETURN>',
          'Press <ESCAPE> to return to previous menu'
        );
        updateMenuSelection(state.menuIndex);
        refreshStats();
        break;
      case 'query':
        setFooterHelp(
          'UP/DOWN Select  |  <RETURN> Open Card  |  F2 Add  |  F3 Bulk Edit  |  F4 Prices',
          'Press <ESCAPE> or F7 to return to Startup Menu'
        );
        loadCollection();
        break;
      case 'detail':
        setFooterHelp(
          'F2 Save & Return to List  |  F5 Refresh Discogs Market Value  |  F6 Sync to Discogs',
          'Press <ESCAPE> to return to Vinyl Database List'
        );
        break;
      case 'add':
        setFooterHelp(
          'Enter Artist, Title, Cat#, or Barcode and press <RETURN> to search Discogs',
          'Press <ESCAPE> or F7 to return to Startup Menu'
        );
        setTimeout(() => $('s-q')?.focus(), 30);
        break;
      case 'sync':
        setFooterHelp(
          'Pull your full Discogs collection and official Min/Median/Max valuation',
          'Press <ESCAPE> or F7 to return to Startup Menu'
        );
        break;
      case 'market':
        setFooterHelp(
          'Batch-updates Discogs Marketplace Value & Copies For Sale for your crate',
          'Press <ESCAPE> or F7 to return to Startup Menu'
        );
        pollMarketSyncStatus();
        break;
      case 'report':
        setFooterHelp(
          'F5 Recalculate Ledger  |  Search Discogs Marketplace or click any row to inspect',
          'Press <ESCAPE> or F7 to return to Startup Menu'
        );
        loadReport();
        break;
      case 'settings':
        setFooterHelp(
          'Configure Store Name, Logo, Discogs Token, Currency, and Password',
          'Press <ESCAPE> or F7 to return to Startup Menu'
        );
        loadSettings();
        break;
    }
  }

  // --- Startup Menu Navigation ---
  function getMenuItems() {
    return Array.from(document.querySelectorAll('#startup-menu-list .dos-menu-item'));
  }

  function updateMenuSelection(idx) {
    const items = getMenuItems();
    if (!items.length) return;
    state.menuIndex = ((idx % items.length) + items.length) % items.length;
    items.forEach((el, i) => el.classList.toggle('active', i === state.menuIndex));
    $('menu-choice-input').value = String(state.menuIndex + 1);
  }

  function executeMenuChoice(choiceNum) {
    const items = getMenuItems();
    const item = items.find(el => Number(el.dataset.choice) === Number(choiceNum));
    if (!item) return;

    const action = item.dataset.action;
    const view = item.dataset.view;
    if (action === 'backup') {
      flashMenu('EXPORTING VINYL.DAT BACKUP FILE (VVD_BACKUP.JSON)...');
      window.location.href = '/api/backup';
      return;
    }
    if (action === 'logout') {
      doLogout();
      return;
    }
    if (view) {
      showView(view);
    }
  }

  function flashMenu(msg) {
    const el = $('menu-flash');
    el.textContent = msg;
    el.classList.remove('hidden');
    setTimeout(() => el.classList.add('hidden'), 4000);
  }

  // --- Auth ---
  async function checkAuth() {
    try {
      const status = await api('/api/auth/status');
      state.authenticated = Boolean(status.authenticated);
      state.currency = status.configured?.currency || 'USD';
      if (status.configured?.storeName) {
        applyStoreName(status.configured.storeName);
      }
      applyLogo(status.configured?.logoUrl || '');
      $('menu-discogs-badge').textContent = status.configured?.discogs
        ? `USER: @${(status.configured.username || 'OK').slice(0, 10)}`
        : 'DISCOGS: NO KEY';

      if (state.authenticated) {
        showView('menu');
      } else {
        showView('login');
      }
    } catch (_) {
      showView('login');
    }
  }

  async function doLogout() {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    state.authenticated = false;
    $('login-password').value = '';
    showView('login');
  }

  // --- Stats ---
  async function refreshStats() {
    try {
      const stats = await api('/api/stats');
      state.stats = stats;
      state.currency = stats.currency || 'USD';
      if (stats.storeName) {
        applyStoreName(stats.storeName);
      }
      if (stats.logoUrl !== undefined) {
        applyLogo(stats.logoUrl);
      }
      $('menu-stat-recs').textContent = String(stats.totalRecords || 0);
      $('menu-stat-val').textContent = formatMoney(stats.totalSuggestedValue || 0, state.currency);
    } catch (_) {}
  }

  // --- Collection Query Table ---
  async function loadCollection() {
    const params = new URLSearchParams();
    const search = $('q-search').value.trim();
    const genre = $('q-genre').value;
    const vinylType = $('q-vinyl-type').value;
    const itemStatus = $('q-status').value;
    const cleaned = $('q-cleaned').value;
    const sort = $('q-sort').value;
    if (search) params.set('search', search);
    if (genre) params.set('genre', genre);
    if (vinylType) params.set('vinyl_type', vinylType);
    if (itemStatus) params.set('item_status', itemStatus);
    if (cleaned) params.set('cleaned', cleaned);
    if (sort) params.set('sort', sort);

    try {
      const data = await api(`/api/collection?${params.toString()}`);
      state.albums = data.albums || [];
      if (state.selectedRow >= state.albums.length) {
        state.selectedRow = Math.max(0, state.albums.length - 1);
      }
      populateGenreFilter(state.albums);
      renderCollectionTable();
    } catch (err) {
      $('collection-tbody').innerHTML = `<tr><td colspan="14" class="dos-empty">ERROR: ${esc(err.message)}</td></tr>`;
    }
  }

  function populateGenreFilter(albums) {
    const select = $('q-genre');
    const current = select.value;
    const genres = new Set();
    albums.forEach(a => (a.genres || []).forEach(g => genres.add(g)));
    if (select.options.length <= 1 && genres.size > 0) {
      Array.from(genres).sort().forEach(g => {
        const opt = document.createElement('option');
        opt.value = g;
        opt.textContent = g.toUpperCase();
        select.appendChild(opt);
      });
      select.value = current;
    }
  }

  function renderCollectionTable() {
    const tbody = $('collection-tbody');
    const albums = state.albums;

    let sumVal = 0;
    let sumLow = 0;
    let sumCost = 0;
    let sumSale = 0;
    let sumForSale = 0;
    albums.forEach(a => {
      const val = a.market_suggested_price ?? a.market_lowest_price;
      if (typeof val === 'number') sumVal += val;
      if (typeof a.market_lowest_price === 'number') sumLow += a.market_lowest_price;
      if (typeof a.purchase_cost === 'number') sumCost += a.purchase_cost;
      if (typeof a.sale_price === 'number') sumSale += a.sale_price;
      if (typeof a.market_num_for_sale === 'number') sumForSale += a.market_num_for_sale;
    });

    $('strip-count').textContent = String(albums.length);
    $('strip-value').textContent = formatMoney(sumVal);
    $('strip-lowest').textContent = formatMoney(sumLow);
    $('strip-cost').textContent = formatMoney(sumCost);
    $('strip-sale').textContent = formatMoney(sumSale);
    $('strip-forsale').textContent = sumForSale.toLocaleString();

    if (albums.length === 0) {
      tbody.innerHTML = '<tr><td colspan="14" class="dos-empty">NO RECORDS FOUND. PRESS F2 TO ADD OR OPTION 3 TO PULL FROM DISCOGS.</td></tr>';
      updateBulkSelectionUI();
      return;
    }

    const shortFmt = (vt) => {
      if (vt === '45 Single') return '45';
      if (vt === '10" Single') return '10"';
      if (vt === '12" Single') return '12"';
      if (vt === '78 RPM') return '78';
      if (vt === 'Other') return 'OTH';
      return 'LP 33';
    };

    tbody.innerHTML = albums.map((a, idx) => {
      const cur = a.market_currency || state.currency;
      const val = a.market_suggested_price ?? a.market_lowest_price;
      const selectedClass = idx === state.selectedRow ? 'selected' : '';
      const forSaleTxt = a.market_num_for_sale !== null && a.market_num_for_sale !== undefined
        ? `${a.market_num_for_sale}`
        : '---';
      const syncTxt = a.discogs_synced ? 'YES' : 'NO';
      const typeTxt = (a.item_status || 'Used').toUpperCase();
      const clnTxt = (a.cleaned || 'No').toUpperCase();
      const fmtTxt = shortFmt(a.vinyl_type);
      const checkedAttr = state.selectedIds.has(a.id) ? 'checked' : '';

      return `
        <tr class="${selectedClass}" data-row-idx="${idx}" data-id="${a.id}">
          <td class="col-chk"><input type="checkbox" class="row-bulk-chk" data-id="${a.id}" ${checkedAttr}></td>
          <td class="col-num">${String(idx + 1).padStart(3, '0')}</td>
          <td class="col-artist">${esc(a.artist)}</td>
          <td class="col-title">${esc(a.title)}</td>
          <td class="col-year">${a.year || '----'}</td>
          <td class="col-cond txt-cyan">${fmtTxt}</td>
          <td class="col-cond ${typeTxt === 'NEW' ? 'txt-green' : 'txt-yellow'}">${typeTxt}</td>
          <td class="col-cond ${clnTxt === 'YES' ? 'txt-cyan' : 'txt-dim'}">${clnTxt}</td>
          <td class="col-cond">${esc(a.condition || 'VG+')}</td>
          <td class="col-forsale txt-cyan">${forSaleTxt}</td>
          <td class="col-val txt-green">${formatMoney(val, cur)}</td>
          <td class="col-cost txt-yellow">${formatMoney(a.purchase_cost, cur)}</td>
          <td class="col-cost txt-green">${formatMoney(a.sale_price, cur)}</td>
          <td class="col-sync">${syncTxt}</td>
        </tr>
      `;
    }).join('');

    updateBulkSelectionUI();
  }

  // --- Bulk Edit Helpers ---
  function updateBulkSelectionUI() {
    const count = state.selectedIds.size;
    if ($('btn-toggle-bulk')) $('btn-toggle-bulk').textContent = `[F3 BULK EDIT (${count})]`;
    if ($('bulk-selected-count')) $('bulk-selected-count').textContent = String(count);
    const selectAllChk = $('q-select-all-chk');
    if (selectAllChk) {
      selectAllChk.checked = state.albums.length > 0 && state.albums.every(a => state.selectedIds.has(a.id));
    }
  }

  function toggleBulkPanel(forceShow = null) {
    const panel = $('bulk-edit-panel');
    if (!panel) return;
    if (forceShow === true) panel.classList.remove('hidden');
    else if (forceShow === false) panel.classList.add('hidden');
    else panel.classList.toggle('hidden');
    updateBulkSelectionUI();
  }

  async function applyBulkEdit(e) {
    e.preventDefault();
    const statusEl = $('bulk-status-inline');
    const ids = Array.from(state.selectedIds);
    if (ids.length === 0) {
      statusEl.textContent = 'SELECT AT LEAST ONE RECORD USING THE CHECKBOXES FIRST.';
      return;
    }

    const updates = {};
    const fields = [
      ['item_status', 'bulk-item-status'],
      ['cleaned', 'bulk-cleaned'],
      ['condition', 'bulk-condition'],
      ['sleeve_condition', 'bulk-sleeve-condition'],
      ['inner_sleeve_missing', 'bulk-inner-missing'],
      ['vinyl_type', 'bulk-vinyl-type'],
      ['rating', 'bulk-rating']
    ];
    for (const [key, domId] of fields) {
      const val = $(domId).value;
      if (val !== '') updates[key] = key === 'rating' ? parseInt(val, 10) : val;
    }
    if ($('bulk-cost').value !== '') updates.purchase_cost = Number($('bulk-cost').value);
    if ($('bulk-sale-price').value !== '') updates.sale_price = Number($('bulk-sale-price').value);

    if (Object.keys(updates).length === 0) {
      statusEl.textContent = 'SELECT AT LEAST ONE FIELD TO CHANGE.';
      return;
    }

    const syncToDiscogs = Boolean($('bulk-sync-discogs').checked);
    const btn = $('btn-bulk-apply');
    btn.disabled = true;
    statusEl.textContent = `UPDATING ${ids.length} RECORD(S)${syncToDiscogs ? ' & SYNCING TO DISCOGS' : ''}...`;

    try {
      const res = await api('/api/collection/bulk', {
        method: 'PUT',
        body: JSON.stringify({ ids, updates, syncToDiscogs })
      });
      statusEl.textContent = `UPDATED ${res.updatedCount} RECORD(S)${res.discogsSyncedCount ? ` (${res.discogsSyncedCount} SYNCED TO DISCOGS)` : ''}.`;
      // Reset form inputs
      fields.forEach(([, domId]) => { $(domId).value = ''; });
      $('bulk-cost').value = '';
      $('bulk-sale-price').value = '';
      state.selectedIds.clear();
      await loadCollection();
    } catch (err) {
      statusEl.textContent = `ERROR: ${err.message}`;
    } finally {
      btn.disabled = false;
    }
  }

  function selectTableRow(idx) {
    if (!state.albums.length) return;
    state.selectedRow = Math.max(0, Math.min(state.albums.length - 1, idx));
    const rows = document.querySelectorAll('#collection-tbody tr');
    rows.forEach((tr, i) => {
      tr.classList.toggle('selected', i === state.selectedRow);
      if (i === state.selectedRow) {
        tr.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  // --- Record File Card (Detail) ---
  async function openAlbumDetail(album) {
    state.currentAlbum = album;
    showView('detail');
    renderAlbumDetail(album);

    if (album.discogs_id && (!Array.isArray(album.tracklist) || album.tracklist.length === 0)) {
      $('detail-tracklist').textContent = 'SYNCING TRACKLIST FROM DISCOGS...';
      try {
        const res = await api(`/api/collection/${album.id}`);
        if (res.album && state.currentAlbum?.id === album.id) {
          state.currentAlbum = res.album;
          renderAlbumDetail(res.album);
        }
      } catch (_) {
        if (state.currentAlbum?.id === album.id) {
          $('detail-tracklist').textContent = 'NO TRACKLIST AVAILABLE ON DISCOGS.';
        }
      }
    }
  }

  function renderAlbumDetail(a) {
    $('detail-header-title').textContent = `:: RECORD #${String(a.id).padStart(4, '0')} — ${a.artist.toUpperCase()} - ${a.title.toUpperCase()} ::`;
    const cur = a.market_currency || state.currency;

    const coverSrc = a.local_cover || a.cover_url;
    $('detail-cover-wrap').innerHTML = coverSrc
      ? `<img src="${esc(coverSrc)}" alt="Cover">`
      : '<div class="dos-no-cover">NO COVER<br>IMAGE</div>';

    const metaRows = [
      ['ARTIST', a.artist],
      ['TITLE', a.title],
      ['YEAR', a.year || 'UNKNOWN'],
      ['LABEL', a.label || '---'],
      ['CAT #', a.catno || '---'],
      ['COUNTRY', a.country || '---'],
      ['DISC TYPE', (a.vinyl_type || 'LP / 33 1/3').toUpperCase()],
      ['FORMAT', (a.formats || []).join(', ') || 'VINYL'],
      ['GENRE', [...(a.genres || []), ...(a.styles || [])].slice(0, 4).join(' / ') || '---'],
      ['STOCK', `${(a.item_status || 'Used').toUpperCase()}  |  CLEANED: ${(a.cleaned || 'No').toUpperCase()}`],
      ['SLEEVE', `${(a.sleeve_condition || 'VG+').toUpperCase()}  |  INNER MISSING: ${(a.inner_sleeve_missing || 'No').toUpperCase()}`],
      ['DISCOGS ID', a.discogs_id || 'NONE'],
      ['SYNCED', a.discogs_synced ? 'YES (DISCOGS COLLECTION)' : 'LOCAL ONLY']
    ];
    $('detail-meta-list').innerHTML = metaRows.map(([k, v]) => `
      <div class="dos-meta-row">
        <span class="dos-meta-key">${esc(k)}:</span>
        <span>${esc(v)}</span>
      </div>
    `).join('');

    if (Array.isArray(a.tracklist) && a.tracklist.length > 0) {
      $('detail-tracklist').innerHTML = a.tracklist.map(t => `
        <div class="dos-track-row">
          <span><strong class="txt-cyan">${esc(t.position || '-')}</strong> ${esc(t.title)}</span>
          <span class="txt-dim">${esc(t.duration || '')}</span>
        </div>
      `).join('');
    } else {
      $('detail-tracklist').textContent = 'NO TRACKLIST STORED FOR THIS PRESSING.';
    }

    const estVal = a.market_suggested_price ?? a.market_lowest_price;
    let gainStr = '---';
    let gainClass = 'txt-dim';
    if (typeof estVal === 'number' && typeof a.purchase_cost === 'number') {
      const diff = estVal - a.purchase_cost;
      gainStr = `${diff >= 0 ? '+' : ''}${formatMoney(diff, cur)}`;
      gainClass = diff >= 0 ? 'txt-green' : 'txt-red';
    }

    $('detail-market-hero').innerHTML = `
      <div>
        <div class="dos-mkt-stat-label">DISCOGS VALUE (${esc(a.condition || 'VG+')})</div>
        <div class="dos-mkt-stat-val txt-green">${formatMoney(estVal, cur)}</div>
      </div>
      <div>
        <div class="dos-mkt-stat-label">COPIES FOR SALE ON DISCOGS</div>
        <div class="dos-mkt-stat-val txt-cyan">${formatForSale(a.market_num_for_sale)}</div>
      </div>
      <div>
        <div class="dos-mkt-stat-label">LOWEST MARKETPLACE PRICE</div>
        <div class="dos-mkt-stat-val">${formatMoney(a.market_lowest_price, cur)}</div>
      </div>
      <div>
        <div class="dos-mkt-stat-label">LOCAL SALE PRICE / COST PAID</div>
        <div class="dos-mkt-stat-val ${gainClass}">${formatMoney(a.sale_price, cur)} <span class="txt-dim">/</span> ${formatMoney(a.purchase_cost, cur)} (${gainStr})</div>
      </div>
    `;

    const suggestions = a.market_price_suggestions || {};
    $('detail-price-grid').innerHTML = CONDITION_ORDER.map(({ code, key }) => {
      const entry = suggestions[key];
      const active = (a.condition || 'VG+') === code ? 'active-cond' : '';
      const priceText = entry && typeof entry.value === 'number'
        ? formatMoney(entry.value, entry.currency || cur)
        : '---';
      return `
        <div class="dos-price-cell ${active}">
          <div>${code}</div>
          <div>${priceText}</div>
        </div>
      `;
    }).join('');

    $('edit-condition').value = a.condition || 'VG+';
    $('edit-sleeve-condition').value = a.sleeve_condition || 'VG+';
    $('edit-inner-missing').value = a.inner_sleeve_missing === 'Yes' ? 'Yes' : 'No';
    $('edit-vinyl-type').value = a.vinyl_type || 'LP / 33 1/3';
    $('edit-item-status').value = a.item_status === 'New' ? 'New' : 'Used';
    $('edit-cleaned').value = a.cleaned === 'Yes' ? 'Yes' : 'No';
    $('edit-cost').value = a.purchase_cost !== null && a.purchase_cost !== undefined ? a.purchase_cost : '';
    $('edit-sale-price').value = a.sale_price !== null && a.sale_price !== undefined ? a.sale_price : '';
    $('edit-rating').value = String(a.rating || 0);
    $('edit-year').value = a.year || '';
    $('edit-notes').value = a.notes || '';

    const link = $('btn-detail-discogs-link');
    if (a.discogs_url) {
      link.href = a.discogs_url;
      link.classList.remove('hidden');
    } else {
      link.classList.add('hidden');
    }

    $('detail-status').classList.add('hidden');
  }

  function showDetailStatus(msg) {
    const el = $('detail-status');
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  async function saveAlbumDetail(e) {
    if (e) e.preventDefault();
    const a = state.currentAlbum;
    if (!a) return;

    showDetailStatus('SAVING TO VINYL.DAT & SYNCING RATING/COND/NOTES TO DISCOGS...');
    try {
      const payload = {
        condition: $('edit-condition').value,
        sleeve_condition: $('edit-sleeve-condition').value,
        inner_sleeve_missing: $('edit-inner-missing').value,
        vinyl_type: $('edit-vinyl-type').value,
        item_status: $('edit-item-status').value,
        cleaned: $('edit-cleaned').value,
        purchase_cost: $('edit-cost').value === '' ? null : Number($('edit-cost').value),
        sale_price: $('edit-sale-price').value === '' ? null : Number($('edit-sale-price').value),
        rating: parseInt($('edit-rating').value, 10) || 0,
        year: $('edit-year').value ? parseInt($('edit-year').value, 10) : a.year,
        notes: $('edit-notes').value
      };
      const res = await api(`/api/collection/${a.id}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      state.currentAlbum = res.album;
      showView('query');
    } catch (err) {
      showDetailStatus(`ERROR: ${err.message}`);
    }
  }

  async function refreshSingleAlbumMarket() {
    const a = state.currentAlbum;
    if (!a) return;
    showDetailStatus('QUERYING DISCOGS MARKETPLACE STATS & PRICE GUIDE...');
    try {
      const res = await api(`/api/collection/${a.id}/refresh-market`, { method: 'POST' });
      state.currentAlbum = res.album;
      renderAlbumDetail(res.album);
      showDetailStatus('DISCOGS MARKETPLACE VALUATION & FOR-SALE COUNT UPDATED.');
    } catch (err) {
      showDetailStatus(`ERROR: ${err.message}`);
    }
  }

  async function syncSingleAlbumDiscogs() {
    const a = state.currentAlbum;
    if (!a) return;
    showDetailStatus('SYNCING PRESSING TO REMOTE DISCOGS COLLECTION...');
    try {
      const res = await api(`/api/collection/${a.id}/sync-discogs`, { method: 'POST' });
      state.currentAlbum = res.album;
      renderAlbumDetail(res.album);
      showDetailStatus('SYNCED TO DISCOGS COLLECTION + MARKET DATA REFRESHED.');
    } catch (err) {
      showDetailStatus(`ERROR: ${err.message}`);
    }
  }

  async function deleteSingleAlbum() {
    const a = state.currentAlbum;
    if (!a) return;
    if (!window.confirm(`DELETE "${a.artist} - ${a.title}" FROM LOCAL DATABASE AND DISCOGS COLLECTION?`)) {
      return;
    }
    try {
      await api(`/api/collection/${a.id}`, { method: 'DELETE' });
      state.currentAlbum = null;
      showView('query');
    } catch (err) {
      showDetailStatus(`ERROR: ${err.message}`);
    }
  }

  // --- Add / Search Discogs ---
  async function runDiscogsSearch(e) {
    e.preventDefault();
    const params = new URLSearchParams();
    const q = $('s-q').value.trim();
    const artist = $('s-artist').value.trim();
    const title = $('s-title').value.trim();
    const catno = $('s-catno').value.trim();
    const barcode = $('s-barcode').value.trim();

    if (!q && !artist && !title && !catno && !barcode) {
      $('search-status-inline').textContent = 'ENTER AT LEAST ONE SEARCH FIELD.';
      return;
    }

    if (q) params.set('q', q);
    if (artist) params.set('artist', artist);
    if (title) params.set('title', title);
    if (catno) params.set('catno', catno);
    if (barcode) params.set('barcode', barcode);

    $('search-status-inline').textContent = 'SEARCHING DISCOGS DATABASE...';
    $('search-results-tbody').innerHTML = '<tr><td colspan="6" class="dos-empty">QUERYING API.DISCOGS.COM...</td></tr>';

    try {
      const data = await api(`/api/scan/search?${params.toString()}`);
      state.searchResults = data.results || [];
      $('search-status-inline').textContent = `FOUND ${state.searchResults.length} PRESSING(S) (${(data.source || 'discogs').toUpperCase()})`;

      if (state.searchResults.length === 0) {
        $('search-results-tbody').innerHTML = '<tr><td colspan="6" class="dos-empty">NO MATCHING RELEASES FOUND.</td></tr>';
        return;
      }

      $('search-results-tbody').innerHTML = state.searchResults.map((r, idx) => `
        <tr>
          <td>${esc(r.artist)}</td>
          <td>${esc(r.title)}</td>
          <td class="col-year">${r.year || '----'}</td>
          <td>${esc([r.label, r.catno].filter(Boolean).join(' / ') || '---')}</td>
          <td>${esc(r.country || '---')}</td>
          <td>
            ${r.in_collection
              ? '<span class="txt-green">[ IN CRATE ]</span>'
              : `<button type="button" class="dos-btn dos-btn-primary btn-add-result" data-idx="${idx}">[ + ADD &amp; SYNC ]</button>`}
          </td>
        </tr>
      `).join('');
    } catch (err) {
      $('search-status-inline').textContent = `ERROR: ${err.message}`;
      $('search-results-tbody').innerHTML = `<tr><td colspan="6" class="dos-empty">ERROR: ${esc(err.message)}</td></tr>`;
    }
  }

  async function addSearchResult(idx, btn) {
    const candidate = state.searchResults[idx];
    if (!candidate) return;
    btn.disabled = true;
    btn.textContent = '[ FETCHING... ]';
    $('search-status-inline').textContent = `CATALOGING "${candidate.artist} - ${candidate.title}" + FETCHING MARKET VALUE...`;

    try {
      const res = await api('/api/collection', {
        method: 'POST',
        body: JSON.stringify(candidate)
      });
      const val = res.album?.market_suggested_price ?? res.album?.market_lowest_price;
      const fs = res.album?.market_num_for_sale;
      btn.outerHTML = '<span class="txt-green">[ ADDED OK ]</span>';
      $('search-status-inline').textContent = `ADDED! VALUE: ${formatMoney(val)} | FOR SALE: ${formatForSale(fs)} | DISCOGS SYNC: ${res.discogsSync?.synced ? 'OK' : 'LOCAL ONLY'}`;
    } catch (err) {
      btn.disabled = false;
      btn.textContent = '[ + ADD & SYNC ]';
      $('search-status-inline').textContent = `ERROR: ${err.message}`;
    }
  }

  // --- Discogs Collection Import ---
  async function runDiscogsImport() {
    const log = $('sync-terminal-log');
    const btn = $('btn-run-import');
    btn.disabled = true;
    log.textContent = 'C:\\VVD> CONNECTING TO API.DISCOGS.COM...\nC:\\VVD> DOWNLOADING COLLECTION PAGES & COVER ART...\n';

    try {
      const res = await api('/api/collection/import-discogs', { method: 'POST' });
      log.textContent += `C:\\VVD> AUTHENTICATED USER : @${res.username}\n`;
      log.textContent += `C:\\VVD> TOTAL RELEASE COUNT: ${res.totalFetched}\n`;
      log.textContent += `C:\\VVD> NEW RECORDS ADDED  : ${res.importedCount}\n`;
      log.textContent += `C:\\VVD> EXISTING UPDATED   : ${res.updatedCount}\n`;
      if (res.collectionValue) {
        log.textContent += `C:\\VVD> DISCOGS OFFICIAL COLLECTION VALUE:\n`;
        log.textContent += `        MIN: ${res.collectionValue.minimum || '---'}  |  MED: ${res.collectionValue.median || '---'}  |  MAX: ${res.collectionValue.maximum || '---'}\n`;
      }
      log.textContent += `C:\\VVD> IMPORT COMPLETE. USE OPTION 4 TO FETCH PER-RECORD MARKET VALUE & FOR-SALE COUNTS.\n`;
    } catch (err) {
      log.textContent += `C:\\VVD> ERROR: ${err.message}\n`;
    } finally {
      btn.disabled = false;
    }
  }

  async function runDiscogsPush(mode) {
    const log = $('sync-terminal-log');
    const btns = [$('btn-run-import'), $('btn-push-unsynced'), $('btn-push-all')];
    btns.forEach(b => { if (b) b.disabled = true; });

    const label = mode === 'all'
      ? 'PUSHING ALL MEDIA GRADES, SLEEVE GRADES, RATINGS & NOTES TO DISCOGS...'
      : 'PUSHING UNSYNCED LOCAL RECORDS TO DISCOGS...';
    log.textContent = `C:\\VVD> ${label}\nC:\\VVD> (LOCAL-ONLY FIELDS LIKE SALE PRICE, COST, NEW/USED & CLEANED ARE NOT SENT)\n`;

    try {
      const res = await api('/api/collection/push-discogs', {
        method: 'POST',
        body: JSON.stringify({ mode })
      });
      log.textContent += `C:\\VVD> AUTHENTICATED USER : @${res.username}\n`;
      log.textContent += `C:\\VVD> RECORDS PROCESSED  : ${res.totalProcessed}\n`;
      log.textContent += `C:\\VVD> ADDED TO DISCOGS   : ${res.addedToDiscogs}\n`;
      log.textContent += `C:\\VVD> GRADES/NOTES PUSHED: ${res.fieldsUpdated}\n`;
      log.textContent += `C:\\VVD> FAILED             : ${res.failed}\n`;
      if (Array.isArray(res.errors) && res.errors.length > 0) {
        log.textContent += `C:\\VVD> NOTES/WARNINGS:\n`;
        res.errors.forEach(e => { log.textContent += `        - ${e}\n`; });
      }
      log.textContent += `C:\\VVD> PUSH COMPLETE.\n`;
    } catch (err) {
      log.textContent += `C:\\VVD> ERROR: ${err.message}\n`;
    } finally {
      btns.forEach(b => { if (b) b.disabled = false; });
    }
  }

  // --- Batch Market Value Sync ---
  async function startMarketSync(onlyMissing) {
    try {
      const res = await api('/api/collection/refresh-market', {
        method: 'POST',
        body: JSON.stringify({ onlyMissing })
      });
      renderMarketStatus(res.status);
      scheduleMarketPoll();
    } catch (err) {
      $('market-progress-detail').textContent = `ERROR: ${err.message}`;
    }
  }

  function scheduleMarketPoll() {
    if (state.marketPollTimer) clearTimeout(state.marketPollTimer);
    state.marketPollTimer = setTimeout(pollMarketSyncStatus, 1500);
  }

  async function pollMarketSyncStatus() {
    try {
      const st = await api('/api/collection/market-sync-status');
      renderMarketStatus(st);
      if (st.running) {
        scheduleMarketPoll();
      }
    } catch (_) {}
  }

  function renderMarketStatus(st) {
    if (!st) return;
    const total = st.total || 0;
    const done = st.completed || 0;
    const pct = total > 0 ? Math.round((done / total) * 100) : (st.running ? 0 : 100);
    const barWidth = 30;
    const filled = total > 0 ? Math.round((done / total) * barWidth) : 0;
    const bar = `[${'█'.repeat(filled)}${'░'.repeat(barWidth - filled)}] ${total > 0 ? pct + '%' : 'IDLE'}`;

    $('market-progress-bar').textContent = bar;
    if (st.running) {
      $('market-progress-detail').textContent =
        `SCANNING ${done}/${total} (UPDATED: ${st.updated}, FAILED: ${st.failed}) — ${st.currentTitle || '...'}`;
    } else if (st.finishedAt) {
      $('market-progress-detail').textContent =
        `COMPLETE: ${st.updated}/${total} RECORDS UPDATED (${st.failed} FAILED). LAST RUN: ${new Date(st.finishedAt).toLocaleTimeString()}`;
    } else {
      $('market-progress-detail').textContent = 'STATUS: IDLE — SELECT AN OPTION ABOVE TO FETCH DISCOGS MARKET PRICES & FOR-SALE COUNTS.';
    }
  }

  // --- Valuation & Inventory Report ---
  async function loadReport() {
    try {
      const s = await api('/api/stats');
      state.stats = s;
      const cur = s.currency || state.currency;
      const gain = s.totalSuggestedValue - s.totalPurchaseCost;
      const dcv = s.discogsCollectionValue || {};

      $('report-kpis').innerHTML = `
        <div class="dos-kpi-card">
          <div class="dos-kpi-label">EST. COLLECTION VALUE</div>
          <div class="dos-kpi-value txt-green">${formatMoney(s.totalSuggestedValue, cur)}</div>
          <div class="dos-kpi-sub">${s.valuedCount}/${s.totalRecords} RECORDS VALUED</div>
        </div>
        <div class="dos-kpi-card">
          <div class="dos-kpi-label">LOWEST MARKETPLACE TOTAL</div>
          <div class="dos-kpi-value">${formatMoney(s.totalLowestValue, cur)}</div>
          <div class="dos-kpi-sub">${s.totalForSaleCopies.toLocaleString()} COPIES ON DISCOGS</div>
        </div>
        <div class="dos-kpi-card">
          <div class="dos-kpi-label">TOTAL COST PAID / GAIN</div>
          <div class="dos-kpi-value txt-yellow">${formatMoney(s.totalPurchaseCost, cur)}</div>
          <div class="dos-kpi-sub">${s.costTrackedCount > 0 ? `NET: ${gain >= 0 ? '+' : ''}${formatMoney(gain, cur)}` : 'ENTER COSTS IN RECORD CARDS'}</div>
        </div>
        <div class="dos-kpi-card">
          <div class="dos-kpi-label">LOCAL SALE PRICE TOTAL</div>
          <div class="dos-kpi-value txt-green">${formatMoney(s.totalSalePrice, cur)}</div>
          <div class="dos-kpi-sub">${s.salePricedCount || 0} RECORDS PRICED (LOCAL)</div>
        </div>
        <div class="dos-kpi-card">
          <div class="dos-kpi-label">DISCOGS OFFICIAL VALUE</div>
          <div class="dos-kpi-value txt-cyan">${esc(dcv.median || '---')}</div>
          <div class="dos-kpi-sub">MIN: ${esc(dcv.minimum || '--')} | MAX: ${esc(dcv.maximum || '--')}</div>
        </div>
      `;

      const renderMiniRows = (list) => {
        if (!list || list.length === 0) {
          return '<tr><td colspan="4" class="dos-empty">NO MARKET DATA YET — RUN OPTION 4.</td></tr>';
        }
        return list.map(a => {
          const val = a.market_suggested_price ?? a.market_lowest_price;
          return `
            <tr data-report-id="${a.id}">
              <td>${esc(a.artist)} - ${esc(a.title)}</td>
              <td class="col-cond">${esc(a.condition || 'VG+')}</td>
              <td class="col-forsale txt-cyan">${formatForSale(a.market_num_for_sale)}</td>
              <td class="col-val txt-green">${formatMoney(val, a.market_currency || cur)}</td>
            </tr>
          `;
        }).join('');
      };

      $('report-top-value').innerHTML = renderMiniRows(s.mostValuable);
      $('report-rarest').innerHTML = (s.rarest && s.rarest.length > 0)
        ? s.rarest.map(a => {
            const val = a.market_suggested_price ?? a.market_lowest_price;
            return `
              <tr data-report-id="${a.id}">
                <td>${esc(a.artist)} - ${esc(a.title)}</td>
                <td class="col-year">${a.year || '----'}</td>
                <td class="col-forsale txt-yellow">${formatForSale(a.market_num_for_sale)}</td>
                <td class="col-val txt-green">${formatMoney(val, a.market_currency || cur)}</td>
              </tr>
            `;
          }).join('')
        : '<tr><td colspan="4" class="dos-empty">NO MARKET DATA YET — RUN OPTION 4.</td></tr>';
    } catch (err) {
      $('report-kpis').innerHTML = `<div class="dos-error-line">ERROR: ${esc(err.message)}</div>`;
    }
  }

  // --- Marketplace Search inside Valuation Report ---
  async function runMarketplaceSearch(e) {
    e.preventDefault();
    const q = $('mkt-q').value.trim();
    if (!q) {
      $('mkt-search-status').textContent = 'ENTER A SEARCH TERM.';
      return;
    }

    $('mkt-search-status').textContent = 'SEARCHING DISCOGS MARKETPLACE...';
    $('mkt-search-tbody').innerHTML = '<tr><td colspan="7" class="dos-empty">QUERYING API.DISCOGS.COM...</td></tr>';

    try {
      const data = await api(`/api/marketplace/search?q=${encodeURIComponent(q)}`);
      const results = data.results || [];
      $('mkt-search-status').textContent = `FOUND ${results.length} RELEASE(S) — CLICK [CHECK PRICE] FOR LIVE MARKET STATS`;

      if (results.length === 0) {
        $('mkt-search-tbody').innerHTML = '<tr><td colspan="7" class="dos-empty">NO RELEASES FOUND ON DISCOGS.</td></tr>';
        return;
      }

      $('mkt-search-tbody').innerHTML = results.map(r => `
        <tr data-mkt-release="${r.discogs_id}">
          <td>${esc(r.artist)} - ${esc(r.title)}</td>
          <td class="col-year">${r.year || '----'}</td>
          <td>${esc([r.label, r.catno].filter(Boolean).join(' / ') || '---')}</td>
          <td class="col-forsale txt-cyan" data-col="forsale">---</td>
          <td class="col-val" data-col="lowest">---</td>
          <td class="col-val txt-green" data-col="vgplus">---</td>
          <td>
            <button type="button" class="dos-btn dos-btn-primary btn-check-mkt" data-release-id="${r.discogs_id}">[CHECK PRICE]</button>
            <a class="dos-btn" href="${esc(r.marketplace_url)}" target="_blank" rel="noopener">[BUY/SELL]</a>
          </td>
        </tr>
      `).join('');
    } catch (err) {
      $('mkt-search-status').textContent = `ERROR: ${err.message}`;
      $('mkt-search-tbody').innerHTML = `<tr><td colspan="7" class="dos-empty">ERROR: ${esc(err.message)}</td></tr>`;
    }
  }

  async function checkMarketplaceRelease(releaseId, btn) {
    const tr = btn.closest('tr');
    btn.disabled = true;
    btn.textContent = '[LOADING...]';
    try {
      const m = await api(`/api/marketplace/release/${releaseId}`);
      const cur = m.currency || state.currency;
      const vgPlus = m.price_suggestions?.['Very Good Plus (VG+)']?.value ?? null;
      tr.querySelector('[data-col="forsale"]').textContent = formatForSale(m.num_for_sale);
      tr.querySelector('[data-col="lowest"]').textContent = formatMoney(m.lowest_price, cur);
      tr.querySelector('[data-col="vgplus"]').textContent = formatMoney(vgPlus, cur);
      btn.textContent = '[REFRESH]';
    } catch (err) {
      btn.textContent = '[RETRY]';
      $('mkt-search-status').textContent = `LOOKUP ERROR: ${err.message}`;
    } finally {
      btn.disabled = false;
    }
  }

  // --- Settings & Logo ---
  async function loadSettings() {
    $('settings-status').classList.add('hidden');
    try {
      const cfg = await api('/api/settings');
      $('cfg-store-name').value = cfg.STORE_NAME || 'VINTAGE VINYL RECORD SHOP';
      applyLogo(cfg.logoUrl || '');
      $('cfg-discogs-token').value = cfg.discogsTokenMasked || '';
      $('cfg-folder-id').value = cfg.DISCOGS_FOLDER_ID || '1';
      $('cfg-currency').value = cfg.DISCOGS_CURRENCY || 'USD';
      $('cfg-password').value = '';
      $('cfg-discogs-user').textContent = cfg.DISCOGS_USERNAME
        ? `CONNECTED ACCOUNT: @${cfg.DISCOGS_USERNAME}`
        : 'ACCOUNT: NOT CONNECTED';
    } catch (_) {}
  }

  async function saveSettings(e) {
    e.preventDefault();
    const statusEl = $('settings-status');
    statusEl.textContent = 'WRITING CONFIG.SYS...';
    statusEl.classList.remove('hidden');

    try {
      const payload = {
        STORE_NAME: $('cfg-store-name').value.trim(),
        DISCOGS_TOKEN: $('cfg-discogs-token').value.trim(),
        DISCOGS_FOLDER_ID: $('cfg-folder-id').value.trim(),
        DISCOGS_CURRENCY: $('cfg-currency').value,
        APP_PASSWORD: $('cfg-password').value
      };
      const res = await api('/api/settings', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      $('cfg-password').value = '';
      if (payload.STORE_NAME) {
        applyStoreName(payload.STORE_NAME);
      }
      if (res.discogsError) {
        statusEl.textContent = `SAVED, BUT DISCOGS WARNING: ${res.discogsError}`;
      } else {
        statusEl.textContent = res.discogsUsername
          ? `CONFIGURATION SAVED. CONNECTED AS @${res.discogsUsername}.`
          : 'CONFIGURATION SAVED.';
        if (res.discogsUsername) {
          $('cfg-discogs-user').textContent = `CONNECTED ACCOUNT: @${res.discogsUsername}`;
        }
      }
    } catch (err) {
      statusEl.textContent = `ERROR: ${err.message}`;
    }
  }

  async function uploadLogo() {
    const fileInput = $('cfg-logo-file');
    const file = fileInput?.files?.[0];
    const statusEl = $('settings-status');
    if (!file) {
      statusEl.textContent = 'SELECT AN IMAGE FILE FIRST.';
      statusEl.classList.remove('hidden');
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      statusEl.textContent = 'LOGO FILE TOO LARGE (MAX 3MB).';
      statusEl.classList.remove('hidden');
      return;
    }

    statusEl.textContent = 'UPLOADING STORE LOGO...';
    statusEl.classList.remove('hidden');

    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await api('/api/settings/logo', {
          method: 'POST',
          body: JSON.stringify({ dataUrl: reader.result })
        });
        applyLogo(res.logoUrl);
        fileInput.value = '';
        statusEl.textContent = 'STORE LOGO UPLOADED AND ACTIVE ON STARTUP MENU.';
      } catch (err) {
        statusEl.textContent = `LOGO UPLOAD FAILED: ${err.message}`;
      }
    };
    reader.readAsDataURL(file);
  }

  async function removeLogo() {
    const statusEl = $('settings-status');
    statusEl.textContent = 'REMOVING STORE LOGO...';
    statusEl.classList.remove('hidden');
    try {
      await api('/api/settings/logo', { method: 'DELETE' });
      applyLogo('');
      statusEl.textContent = 'STORE LOGO REMOVED (REVERTED TO PLACEHOLDER).';
    } catch (err) {
      statusEl.textContent = `ERROR: ${err.message}`;
    }
  }

  async function testDiscogsToken() {
    const statusEl = $('settings-status');
    statusEl.textContent = 'TESTING DISCOGS PERSONAL ACCESS TOKEN...';
    statusEl.classList.remove('hidden');
    try {
      const res = await api('/api/settings/test-discogs', {
        method: 'POST',
        body: JSON.stringify({ DISCOGS_TOKEN: $('cfg-discogs-token').value.trim() })
      });
      $('cfg-discogs-user').textContent = `CONNECTED ACCOUNT: @${res.username}`;
      statusEl.textContent = `SUCCESS! AUTHENTICATED AS @${res.username}.`;
    } catch (err) {
      statusEl.textContent = `TOKEN TEST FAILED: ${err.message}`;
    }
  }

  // --- Global Keyboard Controls ---
  function handleKeydown(e) {
    const tag = (e.target?.tagName || '').toUpperCase();
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    if (e.key === 'F7' && state.authenticated) {
      e.preventDefault();
      showView('menu');
      return;
    }

    if (e.key === 'F1' && state.authenticated) {
      e.preventDefault();
      showView('query');
      return;
    }

    if (e.key === 'Escape' && state.authenticated) {
      e.preventDefault();
      if (state.view === 'detail') {
        showView('query');
      } else if (state.view !== 'menu') {
        showView('menu');
      }
      return;
    }

    if (state.view === 'menu') {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        updateMenuSelection(state.menuIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        updateMenuSelection(state.menuIndex - 1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const val = parseInt($('menu-choice-input').value, 10) || (state.menuIndex + 1);
        executeMenuChoice(val);
      } else if (/^[1-8]$/.test(e.key) && e.target !== $('menu-choice-input')) {
        e.preventDefault();
        updateMenuSelection(parseInt(e.key, 10) - 1);
        executeMenuChoice(parseInt(e.key, 10));
      }
      return;
    }

    if (state.view === 'query') {
      if (e.key === 'F2') {
        e.preventDefault();
        showView('add');
      } else if (e.key === 'F3') {
        e.preventDefault();
        toggleBulkPanel();
      } else if (e.key === 'F4') {
        e.preventDefault();
        showView('market');
      } else if (!isTyping && e.key === 'ArrowDown') {
        e.preventDefault();
        selectTableRow(state.selectedRow + 1);
      } else if (!isTyping && e.key === 'ArrowUp') {
        e.preventDefault();
        selectTableRow(state.selectedRow - 1);
      } else if (!isTyping && e.key === 'Enter' && state.albums[state.selectedRow]) {
        e.preventDefault();
        openAlbumDetail(state.albums[state.selectedRow]);
      }
      return;
    }

    if (state.view === 'detail') {
      if (e.key === 'F2') {
        e.preventDefault();
        saveAlbumDetail();
      } else if (e.key === 'F5') {
        e.preventDefault();
        refreshSingleAlbumMarket();
      } else if (e.key === 'F6') {
        e.preventDefault();
        syncSingleAlbumDiscogs();
      }
      return;
    }

    if (state.view === 'report' && e.key === 'F5') {
      e.preventDefault();
      loadReport();
    }
  }

  // --- Wire Up Events ---
  function init() {
    updateClock();
    setInterval(updateClock, 15000);

    $('btn-f7-top').addEventListener('click', () => {
      if (state.authenticated) showView('menu');
    });
    $('btn-side-query').addEventListener('click', () => showView('query'));

    document.querySelectorAll('[data-nav]').forEach(btn => {
      btn.addEventListener('click', () => showView(btn.dataset.nav));
    });

    $('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('login-error').classList.add('hidden');
      try {
        await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ password: $('login-password').value })
        });
        state.authenticated = true;
        showView('menu');
      } catch (err) {
        $('login-error').textContent = err.message;
        $('login-error').classList.remove('hidden');
      }
    });

    getMenuItems().forEach((el, idx) => {
      el.addEventListener('mouseenter', () => updateMenuSelection(idx));
      el.addEventListener('click', () => {
        updateMenuSelection(idx);
        executeMenuChoice(el.dataset.choice);
      });
    });

    $('menu-choice-input').addEventListener('input', (e) => {
      const n = parseInt(e.target.value, 10);
      if (n >= 1 && n <= 8) {
        updateMenuSelection(n - 1);
      }
    });

    let searchDebounce = null;
    $('q-search').addEventListener('input', () => {
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(loadCollection, 200);
    });
    $('q-genre').addEventListener('change', loadCollection);
    $('q-vinyl-type').addEventListener('change', loadCollection);
    $('q-status').addEventListener('change', loadCollection);
    $('q-cleaned').addEventListener('change', loadCollection);
    $('q-sort').addEventListener('change', loadCollection);

    $('collection-tbody').addEventListener('click', (e) => {
      if (e.target.classList.contains('row-bulk-chk') || e.target.closest('.col-chk')) {
        const chk = e.target.classList.contains('row-bulk-chk')
          ? e.target
          : e.target.closest('.col-chk')?.querySelector('.row-bulk-chk');
        if (chk) {
          if (e.target !== chk) chk.checked = !chk.checked;
          const id = parseInt(chk.dataset.id, 10);
          if (chk.checked) state.selectedIds.add(id);
          else state.selectedIds.delete(id);
          updateBulkSelectionUI();
        }
        return;
      }
      const tr = e.target.closest('tr[data-row-idx]');
      if (!tr) return;
      const idx = parseInt(tr.dataset.rowIdx, 10);
      selectTableRow(idx);
      if (state.albums[idx]) {
        openAlbumDetail(state.albums[idx]);
      }
    });

    // Bulk edit controls
    $('btn-toggle-bulk').addEventListener('click', () => toggleBulkPanel());
    $('btn-bulk-close').addEventListener('click', () => toggleBulkPanel(false));
    $('bulk-edit-panel').addEventListener('submit', applyBulkEdit);
    $('q-select-all-chk').addEventListener('change', (e) => {
      if (e.target.checked) {
        state.albums.forEach(a => state.selectedIds.add(a.id));
      } else {
        state.albums.forEach(a => state.selectedIds.delete(a.id));
      }
      renderCollectionTable();
    });
    $('btn-bulk-select-all').addEventListener('click', () => {
      state.albums.forEach(a => state.selectedIds.add(a.id));
      renderCollectionTable();
    });
    $('btn-bulk-clear').addEventListener('click', () => {
      state.selectedIds.clear();
      $('bulk-status-inline').textContent = '';
      renderCollectionTable();
    });

    $('detail-edit-form').addEventListener('submit', saveAlbumDetail);
    $('btn-detail-refresh-mkt').addEventListener('click', refreshSingleAlbumMarket);
    $('btn-detail-sync').addEventListener('click', syncSingleAlbumDiscogs);
    $('btn-detail-delete').addEventListener('click', deleteSingleAlbum);
    $('btn-detail-back').addEventListener('click', () => showView('query'));

    $('search-form').addEventListener('submit', runDiscogsSearch);
    $('btn-search-clear').addEventListener('click', () => {
      ['s-q', 's-artist', 's-title', 's-catno', 's-barcode'].forEach(id => { $(id).value = ''; });
      $('search-status-inline').textContent = '';
      $('s-q').focus();
    });
    $('search-results-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('.btn-add-result');
      if (!btn) return;
      addSearchResult(parseInt(btn.dataset.idx, 10), btn);
    });

    $('btn-run-import').addEventListener('click', runDiscogsImport);
    $('btn-push-unsynced').addEventListener('click', () => runDiscogsPush('unsynced'));
    $('btn-push-all').addEventListener('click', () => runDiscogsPush('all'));
    $('btn-market-missing').addEventListener('click', () => startMarketSync(true));
    $('btn-market-all').addEventListener('click', () => startMarketSync(false));

    $('btn-report-refresh').addEventListener('click', loadReport);
    $('mkt-search-form').addEventListener('submit', runMarketplaceSearch);
    $('mkt-search-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('.btn-check-mkt');
      if (!btn) return;
      checkMarketplaceRelease(btn.dataset.releaseId, btn);
    });
    ['report-top-value', 'report-rarest'].forEach(id => {
      $(id).addEventListener('click', async (e) => {
        const tr = e.target.closest('tr[data-report-id]');
        if (!tr) return;
        const targetId = parseInt(tr.dataset.reportId, 10);
        const list = [...(state.stats?.mostValuable || []), ...(state.stats?.rarest || [])];
        const album = list.find(a => a.id === targetId);
        if (album) openAlbumDetail(album);
      });
    });

    $('settings-form').addEventListener('submit', saveSettings);
    $('btn-test-discogs').addEventListener('click', testDiscogsToken);
    $('btn-upload-logo').addEventListener('click', uploadLogo);
    $('btn-remove-logo').addEventListener('click', removeLogo);

    document.addEventListener('keydown', handleKeydown);

    checkAuth();
  }

  init();
})();
