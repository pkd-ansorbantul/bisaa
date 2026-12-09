// ============================================================
// VIEW: angkatan-pkd.js — v28.5.0 ANGKATAN GALERI EDITION
// Dimuat oleh: js/router.js
// HTML: views/admin/angkatan-pkd.html
// ============================================================
// CHANGELOG v28.5.0 (dari v28.1.0):
//   ✅ NEW: Tab Galeri (upload/delete/lightbox, maks 5 gambar)
//   ✅ NEW: currentAngkatanId tracking dari detail response
//   ✅ NEW: loadAngkatanImages + renderTabGaleri
//   ✅ NEW: upload flow dengan preview + validasi client (5MB, MIME)
//   ✅ NEW: delete gambar dengan konfirmasi
//   ✅ NEW: lightbox preview + download link
//   ✅ NEW: refresh galeri setelah upload/delete (tanpa reload detail)
//   ✅ FIX: fileToDataURL + formatBytes helpers
//   ✅ FIX: badgeTabGaleri update dinamis
//   ✅ FIX: state.gambarList + currentAngkatanId reset di mount/backToHub
//   ✅ KEEP: Semua 7 tab original v28.1.0 (zero regression)
//   ✅ KEEP: Bootstrap.Tab API, race token, cache hash, focus preservation
//   ✅ KEEP: Event delegation table, modal dispose, aria labels
// ============================================================

import { AdminModule } from '../../js/modules/admin.js';
import {
  callApi,
  showToast,
  escapeHtml,
  formatDateID,
  formatDateTimeID,
  getAngkatanDetail as apiGetAngkatanDetail,
} from '../../js/core/api.js';
import {
  getEl,
  debounce,
  setBtnLoading,
  createViewContext,
  computeListHash,
  captureFocusState,
  restoreFocusState,
  cleanupBootstrapArtifacts,
  SEARCH_DEBOUNCE,
} from '../../js/core/view-helpers.js';

// ============================================================
//   CONSTANTS
// ============================================================
const TAB_IDS = ['tabPeserta', 'tabAbsensi', 'tabPretest', 'tabPosttest',
                 'tabSkrining', 'tabSertifikat', 'tabRTL', 'tabGaleri'];

const TAB_BTN_IDS = ['tabPesertaBtn', 'tabAbsensiBtn', 'tabPretestBtn',
                     'tabPosttestBtn', 'tabSkriningBtn', 'tabSertifikatBtn',
                     'tabRTLBtn', 'tabGaleriBtn'];

const TAB_CONTAINER_IDS = {
  tabPeserta:    'tabPesertaContainer',
  tabAbsensi:    'tabAbsensiContainer',
  tabPretest:    'tabPretestContainer',
  tabPosttest:   'tabPosttestContainer',
  tabSkrining:   'tabSkriningContainer',
  tabSertifikat: 'tabSertifikatContainer',
  tabRTL:        'tabRTLContainer',
  tabGaleri:     'tabGaleriContainer',
};

const BADGE_IDS = {
  peserta:    'badgeTabPeserta',
  absensi:    'badgeTabAbsensi',
  pretest:    'badgeTabPretest',
  posttest:   'badgeTabPosttest',
  skrining:   'badgeTabSkrining',
  sertifikat: 'badgeTabSertifikat',
  rtl:        'badgeTabRTL',
  galeri:     'badgeTabGaleri',
};

const MAX_GAMBAR         = 5;
const MAX_GAMBAR_BYTES   = 5 * 1024 * 1024; // 5 MB
const ALLOWED_IMAGE_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

// ============================================================
//   CONTEXT
// ============================================================
const ctx = createViewContext(
  {
    angkatanList: [],
    filteredList: [],
    searchQuery: '',
    currentView: 'hub',           // 'hub' | 'detail'
    currentAngkatan: null,        // nama angkatan aktif
    currentAngkatanId: null,      // ID numerik angkatan aktif (untuk galeri)
    detailData: null,
    gambarList: [],               // cache gambar angkatan aktif
    isLoadingDetail: false,
    isRefreshing: false,
    isSaving: false,
    isUploadingGambar: false,
    lastHash: '',
    pendingDeleteId: null,
    detailToken: 0,
    listToken: 0,
  },
  {
    watchTypes: ['all', 'multiple', 'manual-refresh', 'angkatan'],
    onDataChange: (type) => {
      if (!ctx.mounted) return;

      // Guard — jangan refresh saat saving/refreshing (putus infinite loop)
      if (ctx.state.isSaving || ctx.state.isRefreshing) {
        console.log(`[AngkatanPKDView] ⚡ Data changed (${type}) — skip (saving/refreshing)`);
        return;
      }

      console.log(`[AngkatanPKDView] ⚡ Data changed (${type}) → refresh list`);

      refreshListFromModule(true).catch(() => {});

      if (ctx.state.currentView === 'detail' && ctx.state.currentAngkatan) {
        loadDetail(ctx.state.currentAngkatan, true).catch(() => {});
      }
    },
  }
);

// ============================================================
//   MOUNT
// ============================================================
export async function mount(params = {}) {
  if (ctx.mounted) {
    console.warn('[AngkatanPKDView] Sudah mounted, skip');
    return unmount;
  }
  ctx.mounted = true;
  ctx.saving = false;
  ctx.refreshing = false;
  console.log('[AngkatanPKDView] 🚀 mounted');

  // Reset state
  Object.assign(ctx.state, {
    angkatanList: [],
    filteredList: [],
    searchQuery: '',
    currentView: 'hub',
    currentAngkatan: null,
    currentAngkatanId: null,
    detailData: null,
    gambarList: [],
    isLoadingDetail: false,
    isRefreshing: false,
    isSaving: false,
    isUploadingGambar: false,
    lastHash: '',
    pendingDeleteId: null,
    detailToken: 0,
    listToken: 0,
  });

  // Reset UI
  const searchEl = getEl('searchAngkatanInput');
  if (searchEl) searchEl.value = '';
  hideClearButton();

  // Bind events SEBELUM render
  bindEvents();

  // ⚡ STEP 1: Instant render dari cache
  const cached = AdminModule.getAngkatanPKDList() || [];
  console.log(`[AngkatanPKDView] 📦 Cache check: ${cached.length} angkatan`);

  if (cached.length > 0) {
    console.log('[AngkatanPKDView] ⚡ Rendering from cache');
    ctx.state.angkatanList = cached.map(a => ({ ...a }));
    ctx.state.lastHash = computeListHash(cached, ['id', 'nama', 'tahun', 'status']);
    renderHub();
    setCacheStatus('Cache', 'success');
  } else {
    console.log('[AngkatanPKDView] ⚠️ Cache kosong, render empty state');
    renderHub();
    setCacheStatus('Memuat...', 'info');
  }

  // ⚡ STEP 2: Subscribe
  await ctx.subscribeToData();
  console.log('[AngkatanPKDView] ✅ Subscribed to AdminModule');

  // ⚡ STEP 3: Background refresh
  await refreshListFromModule(false);

  // ⚡ STEP 4: Query param ?angkatan=Nama
  const query = (params && params.query) ? params.query : {};
  if (query.angkatan) {
    const nama = decodeURIComponent(String(query.angkatan));
    console.log(`[AngkatanPKDView] 🎯 Auto-open detail: ${nama}`);
    setTimeout(() => openDetail(nama), 250);
  }

  console.log('[AngkatanPKDView] ✅ Mount complete');
  return unmount;
}

// ============================================================
//   UNMOUNT
// ============================================================
export function unmount() {
  if (!ctx.mounted) return;
  ctx.mounted = false;
  console.log('[AngkatanPKDView] 🛑 unmounted');
  ctx.cleanup();
  cleanupBootstrapArtifacts();
}

// ============================================================
//   HELPERS — File → dataURL & formatBytes
// ============================================================
function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Gagal membaca file'));
    reader.readAsDataURL(file);
  });
}

function formatBytes(bytes) {
  if (!bytes || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0, n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return n.toFixed(1) + ' ' + units[i];
}

// ============================================================
//   BIND EVENTS
// ============================================================
function bindEvents() {
  // ============ HUB ============
  ctx.on(getEl('refreshAngkatanBtn'), 'click', handleRefresh);
  ctx.on(getEl('addAngkatanBtn'), 'click', openAddModal);

  // Search dengan debounce
  const searchEl = getEl('searchAngkatanInput');
  if (searchEl) {
    ctx.on(searchEl, 'input', debounce(function (e) {
      ctx.state.searchQuery = e.target.value;
      if (e.target.value.trim()) showClearButton();
      else hideClearButton();
      applyFilter();
    }, SEARCH_DEBOUNCE));
  }

  // Clear search
  ctx.on(getEl('clearSearchBtn'), 'click', function () {
    const sEl = getEl('searchAngkatanInput');
    if (sEl) sEl.value = '';
    ctx.state.searchQuery = '';
    hideClearButton();
    applyFilter();
  });

  // Grid delegation
  const grid = getEl('angkatanGridContainer');
  if (grid) {
    ctx.on(grid, 'click', (e) => {
      // Delete button
      const delBtn = e.target.closest('[data-delete-angkatan]');
      if (delBtn) {
        e.preventDefault();
        e.stopPropagation();
        confirmDelete(delBtn.dataset.deleteAngkatan, delBtn.dataset.nama);
        return;
      }

      // Card click → open detail
      const card = e.target.closest('[data-angkatan-nama]');
      if (card) {
        e.preventDefault();
        openDetail(card.dataset.angkatanNama);
        return;
      }

      // CTA "Tambah Angkatan" di empty state
      const addBtn = e.target.closest('[data-action="add-angkatan"]');
      if (addBtn) {
        e.preventDefault();
        openAddModal();
        return;
      }
    });

    // Keyboard accessibility
    ctx.on(grid, 'keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('[data-angkatan-nama]');
      if (!card) return;
      e.preventDefault();
      openDetail(card.dataset.angkatanNama);
    });
  }

  // ============ DETAIL ============
  ctx.on(getEl('backToHubBtn'), 'click', backToHub);
  ctx.on(getEl('breadcrumbHub'), 'click', (e) => {
    e.preventDefault();
    backToHub();
  });

  // ============ MODAL: TAMBAH ============
  ctx.on(getEl('saveAngkatanBtn'), 'click', saveNewAngkatan);

  // ============ MODAL: HAPUS ============
  ctx.on(getEl('confirmDeleteAngkatanBtn'), 'click', executeDelete);

  // ============ MODAL: UPLOAD GAMBAR ============
  ctx.on(getEl('saveGambarBtn'), 'click', saveNewGambar);

  // Live preview saat pilih file
  const fileInput = getEl('gambarFileInput');
  if (fileInput) {
    ctx.on(fileInput, 'change', async (e) => {
      const file = e.target.files && e.target.files[0];
      const preview = getEl('gambarPreviewContainer');
      if (!preview) return;

      if (!file) {
        preview.innerHTML = '';
        return;
      }

      // Validasi ukuran
      if (file.size > MAX_GAMBAR_BYTES) {
        preview.innerHTML = `<div class="alert alert-danger small mb-0">
          <i class="bi bi-x-circle me-1" aria-hidden="true"></i>
          Ukuran file <strong>${formatBytes(file.size)}</strong> melebihi 5 MB</div>`;
        e.target.value = '';
        return;
      }

      // Validasi format
      if (!ALLOWED_IMAGE_MIMES.includes(file.type)) {
        preview.innerHTML = `<div class="alert alert-danger small mb-0">
          <i class="bi bi-x-circle me-1" aria-hidden="true"></i>
          Format <strong>${escapeHtml(file.type || 'unknown')}</strong> tidak didukung.
          Gunakan JPG / PNG / WEBP.</div>`;
        e.target.value = '';
        return;
      }

      try {
        const dataURL = await fileToDataURL(file);
        preview.innerHTML = `
          <img src="${dataURL}" alt="Preview"
               class="img-fluid rounded shadow-sm" style="max-height:220px;">
          <div class="small text-muted mt-2">
            ${escapeHtml(file.name)} · ${formatBytes(file.size)}
          </div>`;
      } catch (err) {
        preview.innerHTML = `<div class="alert alert-danger small mb-0">
          <i class="bi bi-x-circle me-1" aria-hidden="true"></i>
          ${escapeHtml(err.message || 'Gagal membaca file')}</div>`;
      }
    });
  }

  // ============ ROUTE REUSED — force refresh ============
  ctx.on(window, 'route:reused', (e) => {
    const detail = e?.detail;
    if (!detail || !detail.path) return;
    if (detail.path === '#/admin/angkatan-pkd') {
      console.log('[AngkatanPKDView] 🔄 Route reused — refreshing');
      refreshListFromModule(true).catch(() => {});
    }
  });
}

function showClearButton() {
  const btn = getEl('clearSearchBtn');
  if (btn) btn.classList.remove('d-none');
}

function hideClearButton() {
  const btn = getEl('clearSearchBtn');
  if (btn) btn.classList.add('d-none');
}

// ============================================================
//   CACHE STATUS
// ============================================================
function setCacheStatus(status, type = 'info') {
  const el = getEl('cacheStatus');
  if (!el) return;
  el.textContent = status;
  const cls =
    type === 'success' || status === 'Live' ? 'live' :
    type === 'danger' || status === 'Error' ? 'offline' :
    '';
  el.className = 'cache-status' + (cls ? ' ' + cls : '');
}

// ============================================================
//   REFRESH LIST
// ============================================================
async function refreshListFromModule(silent = true) {
  const myToken = ++ctx.state.listToken;

  if (!silent) {
    ctx.state.isRefreshing = true;
    setCacheStatus('Memuat...', 'info');
  }

  try {
    let fresh = AdminModule.getAngkatanPKDList() || [];

    if (fresh.length === 0 || !silent) {
      console.log('[AngkatanPKDView] 🔄 Fetching fresh from server...');
      try {
        await AdminModule.refreshAngkatanPKD();
        fresh = AdminModule.getAngkatanPKDList() || [];
        console.log(`[AngkatanPKDView] ✅ Fetched: ${fresh.length} angkatan`);
      } catch (fetchErr) {
        console.warn('[AngkatanPKDView] ⚠️ Fetch failed, using cache:', fetchErr.message);
      }
    }

    if (myToken !== ctx.state.listToken) {
      console.log('[AngkatanPKDView] List refresh cancelled (token mismatch)');
      return;
    }
    if (!ctx.mounted) return;

    const freshHash = computeListHash(fresh, ['id', 'nama', 'tahun', 'status', 'totalPeserta', 'totalGambar']);

    if (freshHash === ctx.state.lastHash && ctx.state.angkatanList.length > 0) {
      console.log('[AngkatanPKDView] No change, skip re-render');
      setCacheStatus('Live', 'success');
      return;
    }

    ctx.state.angkatanList = fresh.map(a => ({ ...a }));
    ctx.state.lastHash = freshHash;

    if (ctx.state.currentView === 'hub') {
      renderHub();
    } else {
      renderStats();
    }

    setCacheStatus('Live', 'success');
    console.log(`[AngkatanPKDView] ✅ Rendered ${fresh.length} angkatan`);

  } catch (e) {
    if (myToken !== ctx.state.listToken) return;
    console.error('[AngkatanPKDView] refreshListFromModule error:', e);
    setCacheStatus('Error', 'danger');

    if (ctx.state.angkatanList.length === 0) {
      renderErrorState(e.message);
    }
  } finally {
    if (!silent) {
      ctx.state.isRefreshing = false;
    }
  }
}

// ============================================================
//   FILTER & RENDER HUB
// ============================================================
function applyFilter() {
  const q = String(ctx.state.searchQuery || '').toLowerCase().trim();
  ctx.state.filteredList = !q
    ? ctx.state.angkatanList.slice()
    : ctx.state.angkatanList.filter(a =>
        String(a.nama || '').toLowerCase().includes(q) ||
        String(a.tahun || '').includes(q)
      );

  renderStats();
  renderGrid();
}

function renderHub() {
  applyFilter();
}

// ============================================================
//   RENDER: STATS
// ============================================================
function renderStats() {
  const list = ctx.state.angkatanList;
  let totalPeserta = 0, totalApproved = 0, totalPending = 0;

  list.forEach(a => {
    totalPeserta  += parseInt(a.totalPeserta) || 0;
    totalApproved += parseInt(a.totalApproved) || 0;
    totalPending  += parseInt(a.totalPending) || 0;
  });

  const setText = (id, val) => {
    const el = getEl(id);
    if (el) el.textContent = val;
  };

  setText('statTotalAngkatan', list.length);
  setText('statTotalPesertaAll', totalPeserta);
  setText('statTotalApprovedAll', totalApproved);
  setText('statTotalPendingAll', totalPending);
}

// ============================================================
//   RENDER: GRID
// ============================================================
function renderGrid() {
  const c = getEl('angkatanGridContainer');
  if (!c) return;

  const savedFocus = captureFocusState('searchAngkatanInput');
  const list = ctx.state.filteredList;

  // ============================================
  // EMPTY STATE
  // ============================================
  if (list.length === 0) {
    if (ctx.state.searchQuery) {
      // Search no results
      c.innerHTML = `
        <div class="col-12">
          <div class="alert alert-info text-center">
            <i class="bi bi-search fs-4 d-block mb-2" aria-hidden="true"></i>
            Tidak ada angkatan sesuai pencarian
            "<strong>${escapeHtml(ctx.state.searchQuery)}</strong>".
            <div class="mt-2">
              <button type="button" class="btn btn-sm btn-outline-secondary"
                      data-action="clear-search">
                <i class="bi bi-x-circle me-1" aria-hidden="true"></i>Hapus Pencarian
              </button>
            </div>
          </div>
        </div>`;

      c.querySelector('[data-action="clear-search"]')?.addEventListener('click', () => {
        const sEl = getEl('searchAngkatanInput');
        if (sEl) sEl.value = '';
        ctx.state.searchQuery = '';
        hideClearButton();
        applyFilter();
      });
    } else {
      // No data at all
      c.innerHTML = `
        <div class="col-12">
          <div class="glass-card text-center" style="padding:3rem 2rem;">
            <div class="stat-icon-box blue mx-auto mb-3"
                 style="width:80px;height:80px;font-size:2.5rem;">
              <i class="bi bi-mortarboard-fill" aria-hidden="true"></i>
            </div>
            <h5 class="fw-bold mb-2">Belum Ada Angkatan PKD</h5>
            <p class="text-muted mb-4" style="max-width:400px;margin:0 auto;">
              Mulai dengan membuat angkatan PKD pertama. Setiap angkatan
              punya data peserta, absensi, pretest, posttest, skrining,
              sertifikat, RTL, dan galeri kegiatan yang terpisah.
            </p>
            <button type="button" class="btn btn-primary rounded-pill px-4"
                    data-action="add-angkatan">
              <i class="bi bi-plus-circle me-1" aria-hidden="true"></i>
              Tambah Angkatan Pertama
            </button>
          </div>
        </div>`;
    }

    restoreFocusState('searchAngkatanInput', savedFocus);
    return;
  }

  // ============================================
  // RENDER CARDS
  // ============================================
  let html = '';
  list.forEach(a => {
    const totalPeserta  = parseInt(a.totalPeserta) || 0;
    const totalApproved = parseInt(a.totalApproved) || 0;
    const totalPending  = parseInt(a.totalPending) || 0;
    const totalRejected = parseInt(a.totalRejected) || 0;
    const totalGambar   = parseInt(a.totalGambar) || 0;
    const safeNama = escapeHtml(a.nama || '-');
    const tahun = a.tahun || '-';
    const status = String(a.status || 'aktif').toLowerCase();

    const statusBadgeClass =
      status === 'selesai' ? 'bg-success' :
      status === 'arsip'   ? 'bg-secondary' :
      'bg-primary';

    const statusLabel =
      status === 'selesai' ? '✅ Selesai' :
      status === 'arsip'   ? '📦 Arsip' :
      '🔄 Aktif';

    html += `
      <div class="col-md-6 col-xl-4">
        <div class="glass-card h-100 d-flex flex-column"
             style="padding:1.25rem;cursor:pointer;"
             data-angkatan-nama="${safeNama}"
             role="button"
             tabindex="0"
             aria-label="Buka detail angkatan ${safeNama}">

          <!-- Header -->
          <div class="d-flex align-items-start gap-2 mb-3">
            <div class="stat-icon-box blue" style="flex-shrink:0;">
              <i class="bi bi-mortarboard-fill" aria-hidden="true"></i>
            </div>
            <div class="flex-grow-1" style="min-width:0;">
              <h6 class="fw-bold mb-1" style="word-break:break-word;">${safeNama}</h6>
              <div class="small text-muted">
                <i class="bi bi-calendar me-1" aria-hidden="true"></i>Tahun ${escapeHtml(String(tahun))}
                <span class="badge ${statusBadgeClass} ms-2">${statusLabel}</span>
              </div>
            </div>
            <button type="button" class="btn btn-sm btn-outline-danger"
                    data-delete-angkatan="${escapeHtml(String(a.id))}"
                    data-nama="${safeNama}"
                    title="Hapus angkatan"
                    aria-label="Hapus angkatan ${safeNama}">
              <i class="bi bi-trash" aria-hidden="true"></i>
            </button>
          </div>

          <!-- Stats mini -->
          <div class="row g-2 mb-3">
            <div class="col-4">
              <div class="text-center p-2 rounded-3" style="background:rgba(22,163,74,0.1);">
                <div class="fw-bold text-success" style="font-size:1.1rem;">${totalApproved}</div>
                <div style="font-size:0.65rem;text-transform:uppercase;color:#64748b;">Approved</div>
              </div>
            </div>
            <div class="col-4">
              <div class="text-center p-2 rounded-3" style="background:rgba(245,158,11,0.1);">
                <div class="fw-bold text-warning" style="font-size:1.1rem;">${totalPending}</div>
                <div style="font-size:0.65rem;text-transform:uppercase;color:#64748b;">Pending</div>
              </div>
            </div>
            <div class="col-4">
              <div class="text-center p-2 rounded-3" style="background:rgba(220,38,38,0.1);">
                <div class="fw-bold text-danger" style="font-size:1.1rem;">${totalRejected}</div>
                <div style="font-size:0.65rem;text-transform:uppercase;color:#64748b;">Rejected</div>
              </div>
            </div>
          </div>

          <!-- Footer -->
          <div class="mt-auto pt-2 border-top d-flex justify-content-between align-items-center flex-wrap gap-1">
            <div class="small fw-semibold text-primary">
              <i class="bi bi-people-fill me-1" aria-hidden="true"></i>${totalPeserta} peserta
            </div>
            <div class="small fw-semibold text-secondary" title="Jumlah gambar galeri">
              <i class="bi bi-images me-1" aria-hidden="true"></i>${totalGambar}/${MAX_GAMBAR} foto
            </div>
            <div class="small text-primary fw-semibold ms-auto">
              Detail <i class="bi bi-arrow-right ms-1" aria-hidden="true"></i>
            </div>
          </div>
        </div>
      </div>`;
  });

  c.innerHTML = html;
  restoreFocusState('searchAngkatanInput', savedFocus);
}

// ============================================================
//   RENDER: ERROR STATE
// ============================================================
function renderErrorState(msg) {
  const c = getEl('angkatanGridContainer');
  if (!c) return;

  c.innerHTML = `
    <div class="col-12">
      <div class="alert alert-danger text-center">
        <i class="bi bi-exclamation-triangle-fill fs-4 d-block mb-2" aria-hidden="true"></i>
        <strong>Gagal memuat data</strong>
        <div class="small mt-1">${escapeHtml(msg)}</div>
        <div class="mt-3">
          <button type="button" class="btn btn-sm btn-danger" data-action="retry-load">
            <i class="bi bi-arrow-clockwise me-1" aria-hidden="true"></i>Coba Lagi
          </button>
        </div>
      </div>
    </div>`;

  c.querySelector('[data-action="retry-load"]')?.addEventListener('click', () => {
    refreshListFromModule(false).catch(() => {});
  });
}

// ============================================================
//   OPEN DETAIL
// ============================================================
async function openDetail(nama) {
  if (!nama) return;

  console.log(`[AngkatanPKDView] 📂 Open detail: ${nama}`);

  ctx.state.currentView = 'detail';
  ctx.state.currentAngkatan = String(nama);
  ctx.state.currentAngkatanId = null;   // reset — set setelah detail load
  ctx.state.gambarList = [];
  ctx.state.isLoadingDetail = true;

  const myToken = ++ctx.state.detailToken;

  // Toggle views
  const hubView = getEl('angkatanHubView');
  const detailView = getEl('angkatanDetailView');
  if (hubView) hubView.style.display = 'none';
  if (detailView) detailView.style.display = 'block';

  // Set header info dari cache list (instant)
  const angkatanInfo = ctx.state.angkatanList.find(a =>
    String(a.nama || '').trim() === String(nama).trim()
  );
  if (angkatanInfo && angkatanInfo.id != null) {
    ctx.state.currentAngkatanId = angkatanInfo.id;
  }
  updateDetailHeader(angkatanInfo, nama);

  // Update URL hash
  try {
    const newHash = `#/admin/angkatan-pkd?angkatan=${encodeURIComponent(nama)}`;
    if (window.location.hash !== newHash) {
      history.replaceState(null, '', newHash);
    }
  } catch (e) { /* silent */ }

  // Show loading di semua tab
  showAllTabLoading();

  // Fetch detail
  await loadDetail(nama, false, myToken);
}

// ============================================================
//   LOAD DETAIL
// ============================================================
async function loadDetail(nama, silent = false, myToken = null) {
  if (!nama) return;

  if (myToken === null) {
    myToken = ++ctx.state.detailToken;
  }

  try {
    const res = await apiGetAngkatanDetail(nama);

    if (myToken !== ctx.state.detailToken) {
      console.log('[AngkatanPKDView] Detail load cancelled (token mismatch)');
      return;
    }

    if (!ctx.mounted) return;

    if (!res || !res.success) {
      throw new Error(res?.error || 'Gagal memuat detail angkatan');
    }

    const data = res.data || {};
    ctx.state.detailData = data;
    ctx.state.isLoadingDetail = false;

    // Set ID numerik angkatan (dipakai untuk galeri)
    if (data.angkatan && data.angkatan.id != null) {
      ctx.state.currentAngkatanId = data.angkatan.id;
    }

    // Cache gambarList dari detail (bisa langsung render)
    ctx.state.gambarList = Array.isArray(data.gambar) ? data.gambar.slice() : [];

    // Update header
    updateDetailHeader(data.angkatan, nama);

    // Render all tabs
    renderAllTabs(data);
    updateTabBadges(data);

    if (!silent) {
      try {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (e) { /* silent */ }
    }

    console.log('[AngkatanPKDView] ✅ Detail loaded:', nama, data.stats);

    // Jika detail tidak menyertakan data.gambar (backend lama),
    // fetch on-demand. Kalau sudah ada, skip.
    if (!Array.isArray(data.gambar) && ctx.state.currentAngkatanId) {
      loadAngkatanImages(ctx.state.currentAngkatanId).catch(() => {});
    }

  } catch (e) {
    if (myToken !== ctx.state.detailToken) return;

    console.error('[AngkatanPKDView] loadDetail error:', e);
    ctx.state.isLoadingDetail = false;

    showAllTabError(e.message, nama);
  }
}

// ============================================================
//   UPDATE DETAIL HEADER
// ============================================================
function updateDetailHeader(info, fallbackNama) {
  const nameEl = getEl('detailAngkatanNama');
  const yearEl = getEl('detailAngkatanTahun');
  const statusEl = getEl('detailAngkatanStatus');
  const breadcrumbEl = getEl('breadcrumbAngkatan');

  const nama = (info && info.nama) ? info.nama : fallbackNama;
  const tahun = (info && info.tahun) ? info.tahun : '-';
  const status = (info && info.status) ? String(info.status).toLowerCase() : 'aktif';

  if (nameEl) nameEl.textContent = nama || '-';
  if (yearEl) yearEl.textContent = tahun;

  if (statusEl) {
    statusEl.textContent =
      status === 'selesai' ? 'Selesai' :
      status === 'arsip'   ? 'Arsip' : 'Aktif';

    statusEl.className = 'badge ' +
      (status === 'selesai' ? 'bg-success' :
       status === 'arsip'   ? 'bg-secondary' : 'bg-primary');
  }

  if (breadcrumbEl) breadcrumbEl.textContent = nama || '-';
}

// ============================================================
//   TAB LOADING / ERROR HELPERS
// ============================================================
function showAllTabLoading() {
  const loadingHtml = `
    <div class="text-center py-5">
      <div class="spinner-border text-primary" role="status">
        <span class="visually-hidden">Memuat...</span>
      </div>
      <p class="mt-2 text-muted small">Memuat data...</p>
    </div>`;

  Object.values(TAB_CONTAINER_IDS).forEach(id => {
    const el = getEl(id);
    if (el) el.innerHTML = loadingHtml;
  });

  Object.values(BADGE_IDS).forEach(id => {
    const el = getEl(id);
    if (el) el.textContent = '0';
  });

  ['detailStatPeserta', 'detailStatApproved', 'detailStatPending'].forEach(id => {
    const el = getEl(id);
    if (el) el.textContent = '0';
  });
}

function showAllTabError(msg, nama) {
  const errorHtml = `
    <div class="alert alert-danger text-center mb-0">
      <i class="bi bi-exclamation-triangle-fill me-2" aria-hidden="true"></i>
      Gagal memuat: ${escapeHtml(msg)}
      <div class="mt-2">
        <button type="button" class="btn btn-sm btn-outline-danger" data-action="retry-detail">
          <i class="bi bi-arrow-clockwise me-1" aria-hidden="true"></i>Coba Lagi
        </button>
      </div>
    </div>`;

  Object.values(TAB_CONTAINER_IDS).forEach(id => {
    const el = getEl(id);
    if (el) {
      el.innerHTML = errorHtml;
      el.querySelector('[data-action="retry-detail"]')?.addEventListener('click', () => {
        showAllTabLoading();
        loadDetail(nama, false).catch(() => {});
      });
    }
  });
}

// ============================================================
//   RENDER ALL TABS
// ============================================================
function renderAllTabs(data) {
  if (!data) return;

  renderTabPeserta(data.peserta || []);
  renderTabAbsensi(data.absensi || []);
  renderTabPretest(data.pretest || []);
  renderTabPosttest(data.posttest || []);
  renderTabSkrining(data.skrining || []);
  renderTabSertifikat(data.sertifikat || []);
  renderTabRTL(data.rtl || []);
  renderTabGaleri(data.gambar || []);

  const stats = data.stats || {};
  const setStat = (id, val) => {
    const el = getEl(id);
    if (el) el.textContent = String(val || 0);
  };
  setStat('detailStatPeserta', stats.totalPeserta);
  setStat('detailStatApproved', stats.totalApproved);
  setStat('detailStatPending', stats.totalPending);
}

// ============================================================
//   UPDATE TAB BADGES
// ============================================================
function updateTabBadges(data) {
  if (!data) return;

  const setBadge = (id, val) => {
    const el = getEl(id);
    if (el) el.textContent = String(val || 0);
  };

  setBadge(BADGE_IDS.peserta,    (data.peserta || []).length);
  setBadge(BADGE_IDS.absensi,    (data.absensi || []).length);
  setBadge(BADGE_IDS.pretest,    (data.pretest || []).length);
  setBadge(BADGE_IDS.posttest,   (data.posttest || []).length);
  setBadge(BADGE_IDS.skrining,   (data.skrining || []).length);
  setBadge(BADGE_IDS.sertifikat, (data.sertifikat || []).length);
  setBadge(BADGE_IDS.rtl,        (data.rtl || []).length);
  setBadge(BADGE_IDS.galeri,     (data.gambar || []).length);
}

// ============================================================
//   EMPTY STATE HELPER
// ============================================================
function emptyState(msg) {
  return `<div class="alert alert-info text-center mb-0">
    <i class="bi bi-inbox fs-4 d-block mb-2" aria-hidden="true"></i>
    ${escapeHtml(msg)}
  </div>`;
}

// ============================================================
//   RENDER TAB: PESERTA
// ============================================================
function renderTabPeserta(list) {
  const c = getEl(TAB_CONTAINER_IDS.tabPeserta);
  if (!c) return;

  if (list.length === 0) {
    c.innerHTML = emptyState('Belum ada peserta di angkatan ini.');
    return;
  }

  let html = `<table class="table table-hover align-middle mb-0">
    <thead class="table-light"><tr>
      <th style="width:50px;">#</th>
      <th>Nama</th>
      <th>No HP</th>
      <th>Email</th>
      <th>Utusan</th>
      <th>Status</th>
      <th style="width:80px;" class="text-center">Aksi</th>
    </tr></thead><tbody>`;

  list.forEach((item, i) => {
    const status = String(item.status || 'pending').toLowerCase();
    const badge = status === 'approved' || status === 'active' ? 'bg-success'
      : status === 'rejected' ? 'bg-danger'
      : status === 'alumni' ? 'bg-secondary'
      : 'bg-warning text-dark';
    const safeId = escapeHtml(String(item.id || ''));

    html += `<tr>
      <td>${i + 1}</td>
      <td><strong>${escapeHtml(item.nama_lengkap || '-')}</strong></td>
      <td>${escapeHtml(item.no_hp || '-')}</td>
      <td><small>${escapeHtml(item.email || '-')}</small></td>
      <td>${escapeHtml(item.utusan || '-')}</td>
      <td><span class="badge ${badge}">${escapeHtml(status)}</span></td>
      <td class="text-center">
        <button type="button" class="btn btn-sm btn-outline-info"
                data-detail-peserta="${safeId}"
                title="Lihat Detail"
                aria-label="Detail ${escapeHtml(item.nama_lengkap || '')}">
          <i class="bi bi-eye" aria-hidden="true"></i>
        </button>
      </td>
    </tr>`;
  });

  html += `</tbody></table>`;
  c.innerHTML = html;

  c.querySelectorAll('[data-detail-peserta]').forEach(btn => {
    btn.addEventListener('click', () => {
      showDetailPeserta(btn.dataset.detailPeserta);
    });
  });
}

// ============================================================
//   RENDER TAB: ABSENSI
// ============================================================
function renderTabAbsensi(list) {
  const c = getEl(TAB_CONTAINER_IDS.tabAbsensi);
  if (!c) return;

  if (list.length === 0) {
    c.innerHTML = emptyState('Belum ada absensi di angkatan ini.');
    return;
  }

  let html = `<table class="table table-hover align-middle mb-0">
    <thead class="table-light"><tr>
      <th style="width:50px;">#</th>
      <th>Nama</th>
      <th>Sesi</th>
      <th>Waktu Absen</th>
      <th style="width:100px;" class="text-center">TTD</th>
    </tr></thead><tbody>`;

  list.forEach((item, i) => {
    const sig = item.signatureDriveId
      ? `<a href="https://drive.google.com/file/d/${escapeHtml(item.signatureDriveId)}/view"
            target="_blank" rel="noopener noreferrer"
            class="btn btn-sm btn-outline-primary"
            aria-label="Lihat TTD">
           <i class="bi bi-eye" aria-hidden="true"></i>
         </a>`
      : '<span class="text-muted small">-</span>';

    const sesiDisplay = item.namaSesi
      ? escapeHtml(item.namaSesi)
      : `<code>${escapeHtml(String(item.sesiId || '-'))}</code>`;

    html += `<tr>
      <td>${i + 1}</td>
      <td><strong>${escapeHtml(item.nama || '-')}</strong></td>
      <td>${sesiDisplay}</td>
      <td><small>${escapeHtml(formatDateTimeID(item.timestamp))}</small></td>
      <td class="text-center">${sig}</td>
    </tr>`;
  });

  html += `</tbody></table>`;
  c.innerHTML = html;
}

// ============================================================
//   RENDER TAB: PRETEST
// ============================================================
function renderTabPretest(list) {
  const c = getEl(TAB_CONTAINER_IDS.tabPretest);
  if (!c) return;

  if (list.length === 0) {
    c.innerHTML = emptyState('Belum ada pretest di angkatan ini.');
    return;
  }

  let html = `<table class="table table-hover align-middle mb-0">
    <thead class="table-light"><tr>
      <th style="width:50px;">#</th>
      <th>Nama</th>
      <th>No HP</th>
      <th style="width:80px;">Skor</th>
      <th>Waktu</th>
    </tr></thead><tbody>`;

  list.forEach((item, i) => {
    html += `<tr>
      <td>${i + 1}</td>
      <td><strong>${escapeHtml(item.nama || '-')}</strong></td>
      <td>${escapeHtml(item.nohp || '-')}</td>
      <td><span class="badge bg-primary">${escapeHtml(String(item.score || 0))}</span></td>
      <td><small>${escapeHtml(formatDateTimeID(item.timestamp))}</small></td>
    </tr>`;
  });

  html += `</tbody></table>`;
  c.innerHTML = html;
}

// ============================================================
//   RENDER TAB: POSTTEST
// ============================================================
function renderTabPosttest(list) {
  const c = getEl(TAB_CONTAINER_IDS.tabPosttest);
  if (!c) return;

  if (list.length === 0) {
    c.innerHTML = emptyState('Belum ada posttest di angkatan ini.');
    return;
  }

  let html = `<table class="table table-hover align-middle mb-0">
    <thead class="table-light"><tr>
      <th style="width:50px;">#</th>
      <th>Nama</th>
      <th>No HP</th>
      <th style="width:80px;">Skor</th>
      <th>Waktu</th>
    </tr></thead><tbody>`;

  list.forEach((item, i) => {
    html += `<tr>
      <td>${i + 1}</td>
      <td><strong>${escapeHtml(item.nama || '-')}</strong></td>
      <td>${escapeHtml(item.nohp || '-')}</td>
      <td><span class="badge bg-primary">${escapeHtml(String(item.score || 0))}</span></td>
      <td><small>${escapeHtml(formatDateTimeID(item.timestamp))}</small></td>
    </tr>`;
  });

  html += `</tbody></table>`;
  c.innerHTML = html;
}

// ============================================================
//   RENDER TAB: SKRINING
// ============================================================
function renderTabSkrining(list) {
  const c = getEl(TAB_CONTAINER_IDS.tabSkrining);
  if (!c) return;

  if (list.length === 0) {
    c.innerHTML = emptyState('Belum ada skrining di angkatan ini.');
    return;
  }

  let html = `<table class="table table-hover align-middle mb-0">
    <thead class="table-light"><tr>
      <th style="width:50px;">#</th>
      <th>Nama</th>
      <th>Alamat</th>
      <th>Hasil</th>
      <th>Waktu</th>
    </tr></thead><tbody>`;

  list.forEach((item, i) => {
    html += `<tr>
      <td>${i + 1}</td>
      <td><strong>${escapeHtml(item.nama || '-')}</strong></td>
      <td>${escapeHtml(item.alamat || '-')}</td>
      <td><span class="badge bg-secondary">${escapeHtml(item.hasil || 'Belum')}</span></td>
      <td><small>${escapeHtml(formatDateTimeID(item.timestamp))}</small></td>
    </tr>`;
  });

  html += `</tbody></table>`;
  c.innerHTML = html;
}

// ============================================================
//   RENDER TAB: SERTIFIKAT
// ============================================================
function renderTabSertifikat(list) {
  const c = getEl(TAB_CONTAINER_IDS.tabSertifikat);
  if (!c) return;

  if (list.length === 0) {
    c.innerHTML = emptyState('Belum ada sertifikat di angkatan ini.');
    return;
  }

  let html = `<table class="table table-hover align-middle mb-0">
    <thead class="table-light"><tr>
      <th style="width:50px;">#</th>
      <th>Nama Peserta</th>
      <th>Nomor Sertifikat</th>
      <th>Tanggal</th>
      <th style="width:80px;" class="text-center">PDF</th>
    </tr></thead><tbody>`;

  list.forEach((item, i) => {
    html += `<tr>
      <td>${i + 1}</td>
      <td><strong>${escapeHtml(item.nama_peserta || '-')}</strong></td>
      <td><code class="small">${escapeHtml(item.nomor_sertifikat || '-')}</code></td>
      <td><small>${escapeHtml(formatDateID(item.createdAt))}</small></td>
      <td class="text-center">
        ${item.pdf_url ? `
          <a href="${escapeHtml(item.pdf_url)}" target="_blank" rel="noopener noreferrer"
             class="btn btn-sm btn-success"
             title="Download PDF"
             aria-label="Download PDF ${escapeHtml(item.nama_peserta || '')}">
            <i class="bi bi-download" aria-hidden="true"></i>
          </a>` : '<span class="text-muted small">-</span>'}
      </td>
    </tr>`;
  });

  html += `</tbody></table>`;
  c.innerHTML = html;
}

// ============================================================
//   RENDER TAB: RTL
// ============================================================
function renderTabRTL(list) {
  const c = getEl(TAB_CONTAINER_IDS.tabRTL);
  if (!c) return;

  if (list.length === 0) {
    c.innerHTML = emptyState('Belum ada tugas RTL di angkatan ini.');
    return;
  }

  let html = `<table class="table table-hover align-middle mb-0">
    <thead class="table-light"><tr>
      <th style="width:50px;">#</th>
      <th>Judul</th>
      <th>Peserta</th>
      <th>Deadline</th>
      <th>Status</th>
    </tr></thead><tbody>`;

  list.forEach((item, i) => {
    const done = String(item.status || '').toLowerCase() === 'selesai';
    html += `<tr>
      <td>${i + 1}</td>
      <td><strong>${escapeHtml(item.judul || '-')}</strong></td>
      <td>${escapeHtml(item.namaPeserta || 'Umum')}</td>
      <td><small>${escapeHtml(formatDateID(item.deadline))}</small></td>
      <td>
        <span class="badge ${done ? 'bg-success' : 'bg-warning text-dark'}">
          ${done ? '✅ Selesai' : '⏳ Pending'}
        </span>
      </td>
    </tr>`;
  });

  html += `</tbody></table>`;
  c.innerHTML = html;
}

// ============================================================
//   RENDER TAB: GALERI (NEW v28.5.0)
// ============================================================
function renderTabGaleri(list) {
  const c = getEl(TAB_CONTAINER_IDS.tabGaleri);
  if (!c) return;

  ctx.state.gambarList = Array.isArray(list) ? list.slice() : [];
  const count = ctx.state.gambarList.length;
  const canAdd = count < MAX_GAMBAR;

  let html = `
    <div class="p-3">
      <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <strong><i class="bi bi-images me-1" aria-hidden="true"></i>Galeri Kegiatan</strong>
          <span class="text-muted small ms-2">(${count}/${MAX_GAMBAR} gambar)</span>
        </div>
        <div class="d-flex gap-2 align-items-center">
          ${canAdd ? `
            <button type="button" class="btn btn-sm btn-primary rounded-pill"
                    data-action="upload-gambar" aria-label="Tambah gambar kegiatan">
              <i class="bi bi-plus-circle me-1" aria-hidden="true"></i>Tambah Gambar
            </button>` : `
            <span class="badge bg-warning text-dark">
              <i class="bi bi-info-circle me-1" aria-hidden="true"></i>
              Kuota penuh (${MAX_GAMBAR}/${MAX_GAMBAR})
            </span>`}
        </div>
      </div>`;

  if (count === 0) {
    html += `
      <div class="glass-card text-center" style="padding:2.5rem 1.5rem;">
        <div class="stat-icon-box blue mx-auto mb-3"
             style="width:70px;height:70px;font-size:2rem;">
          <i class="bi bi-images" aria-hidden="true"></i>
        </div>
        <h6 class="fw-bold mb-2">Belum Ada Gambar Kegiatan</h6>
        <p class="text-muted small mb-3" style="max-width:360px;margin:0 auto;">
          Unggah dokumentasi kegiatan angkatan ini (maks ${MAX_GAMBAR} gambar).
        </p>
        ${canAdd ? `
          <button type="button" class="btn btn-primary rounded-pill px-4"
                  data-action="upload-gambar">
            <i class="bi bi-plus-circle me-1" aria-hidden="true"></i>
            Upload Gambar Pertama
          </button>` : ''}
      </div>`;
  } else {
    html += '<div class="row g-3">';
    ctx.state.gambarList.forEach((img, i) => {
      const src = img.thumbnail || img.url || '';
      const fullSrc = img.url || img.thumbnail || '';
      const safeCaption = escapeHtml(img.caption || `Gambar ${i + 1}`);
      const safeId = escapeHtml(String(img.id || ''));
      const safeSrc = escapeHtml(src);
      const safeFull = escapeHtml(fullSrc);
      const safeDownload = escapeHtml(img.downloadUrl || fullSrc || src || '');

      html += `
        <div class="col-6 col-md-4 col-lg-3">
          <div class="position-relative rounded-3 overflow-hidden shadow-sm"
               style="aspect-ratio:4/3;background:#f1f5f9;">
            <img src="${safeSrc}"
                 alt="${safeCaption}"
                 loading="lazy"
                 class="w-100 h-100"
                 style="object-fit:cover;cursor:zoom-in;"
                 data-lightbox-src="${safeFull}"
                 data-lightbox-caption="${safeCaption}"
                 data-lightbox-download="${safeDownload}">
            <div class="position-absolute top-0 start-0 m-2">
              <span class="badge bg-dark bg-opacity-75">#${i + 1}</span>
            </div>
            <button type="button"
                    class="btn btn-sm btn-danger position-absolute top-0 end-0 m-2 rounded-circle"
                    style="width:32px;height:32px;padding:0;"
                    data-delete-gambar="${safeId}"
                    data-caption="${safeCaption}"
                    title="Hapus gambar"
                    aria-label="Hapus gambar ${safeCaption}">
              <i class="bi bi-trash" aria-hidden="true"></i>
            </button>
            <div class="position-absolute bottom-0 start-0 end-0 p-2"
                 style="background:linear-gradient(transparent,rgba(0,0,0,0.75));color:#fff;">
              <small class="d-block text-truncate">${safeCaption}</small>
            </div>
          </div>
        </div>`;
    });
    html += '</div>';
  }

  html += '</div>';
  c.innerHTML = html;

  // Bind events — delegation di container galeri
  c.querySelectorAll('[data-action="upload-gambar"]').forEach(btn =>
    btn.addEventListener('click', openUploadGambarModal)
  );
  c.querySelectorAll('[data-delete-gambar]').forEach(btn =>
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      confirmDeleteGambar(btn.dataset.deleteGambar, btn.dataset.caption);
    })
  );
  c.querySelectorAll('[data-lightbox-src]').forEach(img =>
    img.addEventListener('click', () => {
      openLightbox(
        img.dataset.lightboxSrc,
        img.dataset.lightboxCaption,
        img.dataset.lightboxDownload
      );
    })
  );

  // Badge update
  updateGaleriBadge(count);
}

// ============================================================
//   LIGHTBOX PREVIEW (NEW v28.5.0)
// ============================================================
function openLightbox(src, caption, downloadUrl) {
  const img = getEl('lightboxGambarImg');
  const title = getEl('lightboxGambarLabel');
  const dl = getEl('lightboxDownloadBtn');

  if (img) img.src = src || '';
  if (title) title.textContent = caption || 'Preview';
  if (dl) {
    if (downloadUrl) {
      dl.href = downloadUrl;
      dl.classList.remove('d-none');
    } else {
      dl.classList.add('d-none');
    }
  }
  ctx.getModal('lightboxGambarModal')?.show();
}

// ============================================================
//   MODAL: UPLOAD GAMBAR (NEW v28.5.0)
// ============================================================
function openUploadGambarModal() {
  if (ctx.state.gambarList.length >= MAX_GAMBAR) {
    showToast(`Maksimal ${MAX_GAMBAR} gambar. Hapus dulu salah satu.`, 'warning');
    return;
  }
  if (!ctx.state.currentAngkatanId) {
    showToast('Angkatan belum siap. Tunggu loading selesai.', 'error');
    return;
  }

  const fi = getEl('gambarFileInput');
  const ci = getEl('gambarCaptionInput');
  const pv = getEl('gambarPreviewContainer');
  if (fi) fi.value = '';
  if (ci) ci.value = '';
  if (pv) pv.innerHTML = '';

  ctx.getModal('uploadGambarModal')?.show();
}

async function saveNewGambar(e) {
  if (ctx.state.isUploadingGambar || ctx.state.isSaving) return;

  const angkatanId = ctx.state.currentAngkatanId;
  if (!angkatanId) {
    showToast('Angkatan ID tidak ditemukan', 'error');
    return;
  }
  if (ctx.state.gambarList.length >= MAX_GAMBAR) {
    showToast(`Maksimal ${MAX_GAMBAR} gambar tercapai`, 'warning');
    return;
  }

  const fileInput = getEl('gambarFileInput');
  const file = fileInput && fileInput.files && fileInput.files[0];
  if (!file) {
    showToast('Pilih gambar terlebih dahulu', 'error');
    return;
  }
  if (file.size > MAX_GAMBAR_BYTES) {
    showToast(`File ${formatBytes(file.size)} melebihi 5 MB`, 'error');
    return;
  }
  if (!ALLOWED_IMAGE_MIMES.includes(file.type)) {
    showToast('Format harus JPG / PNG / WEBP', 'error');
    return;
  }

  const caption = (getEl('gambarCaptionInput')?.value || '').trim();
  const btn = e?.currentTarget || getEl('saveGambarBtn');

  ctx.state.isUploadingGambar = true;
  const restore = setBtnLoading(btn, true, 'Mengunggah...');

  try {
    const dataURL = await fileToDataURL(file);
    const res = await callApi('uploadAngkatanImage', {
      angkatan_id: angkatanId,
      dataURL: dataURL,
      fileName: file.name,
      caption: caption,
    });

    if (!res || !res.success) {
      throw new Error(res?.error || 'Gagal mengunggah');
    }

    showToast('Gambar berhasil diunggah', 'success');
    ctx.getModal('uploadGambarModal')?.hide();

    // Refresh galeri + badge + hub card count
    await loadAngkatanImages(angkatanId);

    // Update cache detail juga (supaya kalau balik ke hub, count konsisten)
    if (ctx.state.detailData) {
      ctx.state.detailData.gambar = ctx.state.gambarList.slice();
    }

    // Refresh list hub (untuk update badge "totalGambar" di card)
    refreshListFromModule(true).catch(() => {});

  } catch (err) {
    console.error('[AngkatanPKDView] upload gambar error:', err);
    showToast('Gagal: ' + err.message, 'error');
  } finally {
    restore();
    ctx.state.isUploadingGambar = false;
  }
}

// ============================================================
//   DELETE GAMBAR (NEW v28.5.0)
// ============================================================
async function confirmDeleteGambar(id, caption) {
  if (!id) return;

  const label = caption ? `"${caption}"` : 'gambar ini';
  if (!confirm(`Yakin ingin menghapus ${label}?\nGambar akan dihapus permanen.`)) return;

  try {
    const res = await callApi('deleteAngkatanImage', { id: id });
    if (!res || !res.success) throw new Error(res?.error || 'Gagal hapus');
    showToast('Gambar dihapus', 'success');

    const aid = ctx.state.currentAngkatanId;
    if (aid) await loadAngkatanImages(aid);

    if (ctx.state.detailData) {
      ctx.state.detailData.gambar = ctx.state.gambarList.slice();
    }

    refreshListFromModule(true).catch(() => {});
  } catch (err) {
    console.error('[AngkatanPKDView] delete gambar error:', err);
    showToast('Gagal: ' + err.message, 'error');
  }
}

// ============================================================
//   LOAD & REFRESH GAMBAR (NEW v28.5.0)
// ============================================================
async function loadAngkatanImages(angkatanId) {
  if (!angkatanId) return;

  try {
    const res = await callApi('getAngkatanImages', { angkatan_id: angkatanId });

    if (!ctx.mounted) return;

    if (!res || !res.success) {
      console.warn('[AngkatanPKDView] getAngkatanImages failed:', res?.error);
      // Fallback: pakai cache existing (jangan render kosong)
      renderTabGaleri(ctx.state.gambarList || []);
      return;
    }

    const list = Array.isArray(res.data) ? res.data : [];
    renderTabGaleri(list);

    // Update detailData cache
    if (ctx.state.detailData) {
      ctx.state.detailData.gambar = list.slice();
    }
  } catch (err) {
    console.error('[AngkatanPKDView] loadAngkatanImages error:', err);
    // Fallback: render cache existing
    renderTabGaleri(ctx.state.gambarList || []);
  }
}

function updateGaleriBadge(count) {
  const el = getEl(BADGE_IDS.galeri);
  if (el) el.textContent = String(count || 0);
}

// ============================================================
//   BACK TO HUB
// ============================================================
function backToHub() {
  console.log('[AngkatanPKDView] ⬅️ Back to hub');

  ctx.state.currentView = 'hub';
  ctx.state.currentAngkatan = null;
  ctx.state.currentAngkatanId = null;
  ctx.state.detailData = null;
  ctx.state.gambarList = [];
  ctx.state.detailToken++;

  const hubView = getEl('angkatanHubView');
  const detailView = getEl('angkatanDetailView');
  if (hubView) hubView.style.display = 'block';
  if (detailView) detailView.style.display = 'none';

  try {
    history.replaceState(null, '', '#/admin/angkatan-pkd');
  } catch (e) { /* silent */ }

  try {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (e) { /* silent */ }

  renderHub();
}

// ============================================================
//   MODAL: TAMBAH ANGKATAN
// ============================================================
function openAddModal() {
  const setVal = (id, val) => {
    const el = getEl(id);
    if (el) el.value = val;
  };
  setVal('angkatanNama', '');
  setVal('angkatanTahun', new Date().getFullYear());
  setVal('angkatanStatus', 'aktif');

  ctx.getModal('addAngkatanModal')?.show();
}

async function saveNewAngkatan(e) {
  if (ctx.state.isSaving) return;

  const nama = (getEl('angkatanNama')?.value || '').trim();
  const tahun = parseInt(getEl('angkatanTahun')?.value) || new Date().getFullYear();
  const status = getEl('angkatanStatus')?.value || 'aktif';

  if (!nama) {
    showToast('Nama angkatan wajib diisi', 'error');
    getEl('angkatanNama')?.focus();
    return;
  }

  const isDupe = ctx.state.angkatanList.some(a =>
    String(a.nama || '').trim().toLowerCase() === nama.toLowerCase()
  );
  if (isDupe) {
    showToast('Nama angkatan sudah ada', 'warning');
    return;
  }

  const btn = e?.currentTarget || getEl('saveAngkatanBtn');

  ctx.state.isSaving = true;
  const restore = setBtnLoading(btn, true, 'Menyimpan...');

  try {
    const res = await AdminModule.addAngkatanPKD(nama, tahun, status, nama);

    if (res && res.success) {
      showToast('Angkatan berhasil ditambahkan', 'success');
      ctx.getModal('addAngkatanModal')?.hide();
      await refreshListFromModule(false);
    } else {
      throw new Error(res?.error || 'Gagal menyimpan');
    }
  } catch (err) {
    showToast('Gagal: ' + err.message, 'error');
  } finally {
    restore();
    ctx.state.isSaving = false;
  }
}

// ============================================================
//   MODAL: HAPUS ANGKATAN
// ============================================================
function confirmDelete(id, nama) {
  ctx.state.pendingDeleteId = id;

  const nameEl = getEl('deleteAngkatanNama');
  if (nameEl) nameEl.textContent = nama || '—';

  const idEl = getEl('deleteAngkatanId');
  if (idEl) idEl.value = id;

  ctx.getModal('deleteAngkatanModal')?.show();
}

async function executeDelete(e) {
  if (ctx.state.isSaving) return;

  const id = ctx.state.pendingDeleteId || getEl('deleteAngkatanId')?.value;
  if (!id) return;

  const btn = e?.currentTarget || getEl('confirmDeleteAngkatanBtn');

  ctx.state.isSaving = true;
  const restore = setBtnLoading(btn, true, 'Menghapus...');

  try {
    const res = await AdminModule.deleteAngkatanPKD(id);

    if (res && res.success) {
      showToast('Angkatan berhasil dihapus', 'success');
      ctx.getModal('deleteAngkatanModal')?.hide();
      await refreshListFromModule(false);
    } else {
      throw new Error(res?.error || 'Gagal menghapus');
    }
  } catch (err) {
    showToast('Gagal: ' + err.message, 'error');
  } finally {
    restore();
    ctx.state.isSaving = false;
    ctx.state.pendingDeleteId = null;
  }
}

// ============================================================
//   MODAL: DETAIL PESERTA
// ============================================================
function showDetailPeserta(id) {
  if (!ctx.state.detailData) return;

  const item = (ctx.state.detailData.peserta || []).find(p =>
    String(p.id) === String(id)
  );
  if (!item) {
    showToast('Data peserta tidak ditemukan', 'error');
    return;
  }

  const content = getEl('detailPesertaAngkatanContent');
  if (!content) return;

  const fields = [
    ['Nama Lengkap', item.nama_lengkap],
    ['No HP', item.no_hp],
    ['Email', item.email],
    ['Tempat/Tgl Lahir', item.tempat_tgl_lahir],
    ['Pekerjaan', item.pekerjaan],
    ['Pendidikan', item.pendidikan_terakhir],
    ['Alamat', item.alamat],
    ['Utusan', item.utusan],
    ['Angkatan PKD', item.lokasi_pkd],
    ['Pengalaman Organisasi', item.pengalaman_organisasi],
  ];

  let html = '<div class="list-group list-group-flush">';
  fields.forEach(([label, value]) => {
    if (!value) return;
    html += `<div class="list-group-item py-3">
      <div class="small text-muted text-uppercase" style="font-size:0.68rem;">${escapeHtml(label)}</div>
      <div class="fw-semibold" style="word-break:break-word;">${escapeHtml(String(value))}</div>
    </div>`;
  });

  const status = String(item.status || 'pending').toLowerCase();
  const badge = status === 'approved' || status === 'active' ? 'bg-success'
    : status === 'rejected' ? 'bg-danger'
    : status === 'alumni' ? 'bg-secondary'
    : 'bg-warning text-dark';
  html += `<div class="list-group-item py-3">
    <div class="small text-muted text-uppercase" style="font-size:0.68rem;">Status</div>
    <div><span class="badge ${badge}">${escapeHtml(status)}</span></div>
  </div>`;

  html += '</div>';
  content.innerHTML = html;

  ctx.getModal('detailPesertaAngkatanModal')?.show();
}

// ============================================================
//   REFRESH (manual)
// ============================================================
async function handleRefresh(e) {
  if (ctx.state.isSaving || ctx.state.isRefreshing) return;

  const btn = e?.currentTarget || getEl('refreshAngkatanBtn');

  ctx.state.isSaving = true;
  ctx.state.isRefreshing = true;

  const restore = setBtnLoading(btn, true, 'Memuat...');

  try {
    console.log('[AngkatanPKDView] 🔄 Manual refresh...');
    setCacheStatus('Memuat...', 'info');

    await AdminModule.loadAllData(true);
    await refreshListFromModule(false);

    // Refresh detail + galeri jika sedang di detail view
    if (ctx.state.currentView === 'detail' && ctx.state.currentAngkatan) {
      await loadDetail(ctx.state.currentAngkatan, true);
    }

    showToast('Data disegarkan', 'success');
    console.log('[AngkatanPKDView] ✅ Manual refresh complete');
  } catch (err) {
    showToast('Gagal menyegarkan: ' + err.message, 'error');
    setCacheStatus('Error', 'danger');
  } finally {
    restore();
    ctx.state.isSaving = false;
    ctx.state.isRefreshing = false;
  }
}

// ============================================================
//   EXPORT DEFAULT
// ============================================================
export default { mount, unmount };

console.log(
  '%c Angkatan PKD View v28.5.0 — Angkatan Galeri Edition ',
  'background:#2563eb;color:#fff;padding:2px 6px;border-radius:4px;font-weight:600;'
);