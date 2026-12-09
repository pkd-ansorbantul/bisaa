// ============================================================
// VIEW: rekap-absensi.js — v28.2.0 COMPLETE LOKASI PKD EDITION
// Dimuat oleh: js/router.js
// HTML: views/admin/rekap-absensi.html
// ============================================================

import {
  showToast,
  escapeHtml,
  formatDateTimeID,
  getLocalDateOnly,
  downloadCSV,
  callApi,
} from '../../js/core/api.js';
import { AdminModule } from '../../js/modules/admin.js';
import {
  getEl,
  debounce,
  setBtnLoading,
  createViewContext,
  ensureChartJS,
  captureFocusState,
  restoreFocusState,
  cleanupBootstrapArtifacts,
  computeListHash,
  SEARCH_DEBOUNCE,
} from '../../js/core/view-helpers.js';

const STATUS_MAP = {
  hadir: { label: 'Hadir', color: '#16a34a', bg: 'bg-success' },
  izin:  { label: 'Izin',  color: '#f59e0b', bg: 'bg-warning text-dark' },
  sakit: { label: 'Sakit', color: '#0891b2', bg: 'bg-info text-dark' },
  alpha: { label: 'Alpha', color: '#dc2626', bg: 'bg-danger' },
};

const PALETTE = [
  '#4e73df', '#1cc88a', '#36b9cc', '#f6c23e',
  '#e74a3b', '#858796', '#6f42c1', '#20c997',
];

function normalizeKey(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function extractLokasi(obj) {
  if (!obj || typeof obj !== 'object') return '';
  return String(obj.lokasi_pkd || obj.lokasiPkd || obj.utusan || '').trim();
}

function normalizeStatus(status) {
  const s = String(status || '').toLowerCase().trim();
  if (!s) return 'hadir';
  if (s === 'hadir' || s === 'present') return 'hadir';
  if (s === 'izin' || s === 'permission') return 'izin';
  if (s === 'sakit' || s === 'sick') return 'sakit';
  if (s === 'alpha' || s === 'absen' || s === 'absent') return 'alpha';
  return 'hadir';
}

function formatDateTimeRange(startStr, endStr) {
  if (!startStr) return '-';
  try {
    const start = new Date(startStr);
    if (isNaN(start.getTime())) return String(startStr);
    const pad = n => String(n).padStart(2, '0');
    const dateStr = `${pad(start.getDate())}/${pad(start.getMonth() + 1)}/${start.getFullYear()}`;
    const startTime = `${pad(start.getHours())}:${pad(start.getMinutes())}`;
    let endTime = '';
    if (endStr) {
      const end = new Date(endStr);
      if (!isNaN(end.getTime())) {
        endTime = ` - ${pad(end.getHours())}:${pad(end.getMinutes())}`;
      }
    }
    return `${dateStr} ${startTime}${endTime}`;
  } catch {
    return String(startStr);
  }
}

const ctx = createViewContext(
  {
    absensiList: [],
    sesiList: [],
    pesertaList: [],
    pesertaLokasiById: {},
    pesertaLokasiByName: {},
    filteredList: [],
    searchQuery: '',
    filterSesi: '',
    filterLokasi: '',
    filterTanggal: '',
    sortColumn: 'nama',
    sortDirection: 'asc',
    currentPage: 1,
    itemsPerPage: 15,
    lastAbsensiHash: '',
    lastSesiHash: '',
    lastChartHash: '',
    isProcessing: false,
  },
  {
    watchTypes: ['all', 'multiple', 'manual-refresh', 'absensi', 'peserta'],
    onDataChange: () => {
      if (!ctx.mounted || ctx.state.isProcessing) return;
      try {
        refreshFromCache();
      } catch (e) {
        console.warn('[RekapAbsensiView] Re-render error:', e);
      }
    },
  }
);

let statusChartInstance = null;
let sesiChartInstance = null;
let printIframe = null;
let chartRenderSeq = 0;

function setCacheStatus(status) {
  if (!ctx.mounted) return;
  const el = getEl('cacheStatus');
  if (!el) return;
  el.textContent = status;
  const cls =
    status === 'Live'
      ? 'live'
      : status === 'Offline' || status === 'Error'
      ? 'offline'
      : '';
  el.className = 'cache-status' + (cls ? ' ' + cls : '');
}

function getNamaSesi(sesiId, sesiList) {
  const list = Array.isArray(sesiList) ? sesiList : ctx.state.sesiList;
  const s = list.find(x => String(x.id) === String(sesiId));
  return s ? s.nama || '(Sesi)' : '(Sesi tidak diketahui)';
}

function getLokasiPKD(item) {
  if (!item || typeof item !== 'object') return '-';
  const direct = extractLokasi(item);
  if (direct) return direct;

  if (item.pesertaId !== undefined && item.pesertaId !== null && String(item.pesertaId).trim() !== '') {
    const byId = ctx.state.pesertaLokasiById[String(item.pesertaId).trim()];
    if (byId) return byId;
  }

  if (item.nama) {
    const byName = ctx.state.pesertaLokasiByName[normalizeKey(item.nama)];
    if (byName) return byName;
  }

  return '-';
}

function hasActiveFilter() {
  return Boolean(
    ctx.state.filterSesi ||
      ctx.state.filterLokasi ||
      ctx.state.filterTanggal ||
      (ctx.state.searchQuery && ctx.state.searchQuery.trim() !== '')
  );
}

function computeChartHash() {
  return [
    ctx.state.absensiList.length,
    ctx.state.filteredList.length,
    ctx.state.sesiList.length,
    ctx.state.pesertaList.length,
    ctx.state.filterSesi || '',
    ctx.state.filterLokasi || '',
    ctx.state.filterTanggal || '',
    (ctx.state.searchQuery || '').trim().toLowerCase(),
    ctx.state.sortColumn || '',
    ctx.state.sortDirection || '',
  ].join('|');
}

function buildPesertaLokasiMaps(pesertaArr) {
  const byId = {};
  const byName = {};
  const arr = Array.isArray(pesertaArr) ? pesertaArr : [];

  arr.forEach(p => {
    const loc = extractLokasi(p);
    if (!loc) return;
    if (p && p.id !== undefined && p.id !== null && String(p.id).trim() !== '') {
      byId[String(p.id).trim()] = loc;
    }
    const nk = normalizeKey(p?.nama_lengkap || p?.nama);
    if (nk && !byName[nk]) {
      byName[nk] = loc;
    }
  });

  ctx.state.pesertaList = arr;
  ctx.state.pesertaLokasiById = byId;
  ctx.state.pesertaLokasiByName = byName;
}

async function syncPesertaLokasi(force = false) {
  try {
    if (typeof AdminModule.getPesertaList === 'function') {
      const existing = AdminModule.getPesertaList();
      if (Array.isArray(existing) && existing.length > 0 && !force) {
        buildPesertaLokasiMaps(existing);
        return;
      }
    }
    const res = await callApi('getPesertaList', {}, 'GET');
    const list =
      res && Array.isArray(res.data)
        ? res.data
        : Array.isArray(res)
        ? res
        : null;

    if (list && list.length > 0) {
      buildPesertaLokasiMaps(list);
    } else if (typeof AdminModule.getPesertaList === 'function') {
      buildPesertaLokasiMaps(AdminModule.getPesertaList() || []);
    }
  } catch (e) {
    console.warn('[RekapAbsensiView] syncPesertaLokasi:', e?.message || e);
  }
}

export async function mount() {
  if (ctx.mounted) return unmount;
  ctx.mounted = true;
  ctx.saving = false;
  ctx.refreshing = false;
  ctx.state.isProcessing = false;
  chartRenderSeq++;

  Object.assign(ctx.state, {
    absensiList: [],
    sesiList: [],
    pesertaList: [],
    pesertaLokasiById: {},
    pesertaLokasiByName: {},
    filteredList: [],
    searchQuery: '',
    filterSesi: '',
    filterLokasi: '',
    filterTanggal: '',
    sortColumn: 'nama',
    sortDirection: 'asc',
    currentPage: 1,
    lastAbsensiHash: '',
    lastSesiHash: '',
    lastChartHash: '',
  });

  ['filterSesi', 'filterLokasi', 'filterTanggal', 'searchInput'].forEach(id => {
    const el = getEl(id);
    if (el) el.value = '';
  });

  destroyCharts();
  ensureChartJS().catch(e => {
    console.warn('[RekapAbsensiView] Chart.js unavailable:', e?.message || e);
  });

  const cachedAbsen = typeof AdminModule.getAbsensiList === 'function' ? (AdminModule.getAbsensiList() || []) : [];
  const cachedSesi = typeof AdminModule.getSesiList === 'function' ? (AdminModule.getSesiList() || []) : [];
  if (typeof AdminModule.getPesertaList === 'function') {
    buildPesertaLokasiMaps(AdminModule.getPesertaList() || []);
  }

  if (cachedAbsen.length > 0 || cachedSesi.length > 0) {
    ctx.state.absensiList = cachedAbsen.map(a => ({ ...a }));
    ctx.state.sesiList = cachedSesi.map(s => ({ ...s }));
    ctx.state.lastAbsensiHash = computeListHash(ctx.state.absensiList);
    ctx.state.lastSesiHash = computeListHash(ctx.state.sesiList, ['id', 'nama']);
    renderSesiFilter();
    renderLokasiFilter();
    applyFiltersAndSort();
    setCacheStatus('Live');
  } else {
    renderSkeletonTable();
    renderStats();
  }

  bindEvents();
  await ctx.subscribeToData();

  syncPesertaLokasi(false).then(() => {
    if (!ctx.mounted) return;
    ctx.state.lastChartHash = '';
    renderLokasiFilter();
    applyFiltersAndSort();
  });

  if (cachedAbsen.length === 0 && cachedSesi.length === 0) {
    await loadData(false);
  } else {
    renderCharts().catch(e => console.warn('[RekapAbsensiView] Chart error:', e));
  }

  return unmount;
}

export function unmount() {
  if (!ctx.mounted) return;
  ctx.mounted = false;
  chartRenderSeq++;
  destroyCharts();
  if (printIframe) {
    try {
      printIframe.remove();
    } catch {
      /* silent */
    }
    printIframe = null;
  }
  ctx.cleanup();
  cleanupBootstrapArtifacts();
}

function destroyCharts() {
  if (statusChartInstance) {
    try {
      statusChartInstance.destroy();
    } catch {
      /* silent */
    }
    statusChartInstance = null;
  }
  if (sesiChartInstance) {
    try {
      sesiChartInstance.destroy();
    } catch {
      /* silent */
    }
    sesiChartInstance = null;
  }
}

function refreshFromCache() {
  if (!ctx.mounted) return;
  const freshAbsen = typeof AdminModule.getAbsensiList === 'function' ? (AdminModule.getAbsensiList() || []) : [];
  const freshSesi = typeof AdminModule.getSesiList === 'function' ? (AdminModule.getSesiList() || []) : [];

  const absenHash = computeListHash(freshAbsen);
  const sesiHash = computeListHash(freshSesi, ['id', 'nama']);

  const absenChanged = absenHash !== ctx.state.lastAbsensiHash;
  const sesiChanged = sesiHash !== ctx.state.lastSesiHash;

  if (!absenChanged && !sesiChanged) {
    renderLokasiFilter();
    return;
  }

  if (absenChanged) {
    ctx.state.absensiList = freshAbsen.map(a => ({ ...a }));
    ctx.state.lastAbsensiHash = absenHash;
  }
  if (sesiChanged) {
    ctx.state.sesiList = freshSesi.map(s => ({ ...s }));
    ctx.state.lastSesiHash = sesiHash;
    renderSesiFilter();
  }

  renderLokasiFilter();
  applyFiltersAndSort();
  setCacheStatus('Live');
}

function syncFilterInputsToState() {
  const filterSesiEl = getEl('filterSesi');
  const filterLokasiEl = getEl('filterLokasi');
  const filterTanggalEl = getEl('filterTanggal');
  const searchEl = getEl('searchInput');

  ctx.state.filterSesi = filterSesiEl ? filterSesiEl.value : '';
  ctx.state.filterLokasi = filterLokasiEl ? filterLokasiEl.value : '';
  ctx.state.filterTanggal = filterTanggalEl ? filterTanggalEl.value : '';
  if (searchEl) ctx.state.searchQuery = searchEl.value;
}

function bindEvents() {
  const filterSesiEl = getEl('filterSesi');
  const filterLokasiEl = getEl('filterLokasi');
  const filterTanggalEl = getEl('filterTanggal');
  const searchEl = getEl('searchInput');

  ctx.on(filterSesiEl, 'change', () => {
    ctx.state.filterSesi = filterSesiEl ? filterSesiEl.value : '';
    ctx.state.currentPage = 1;
    applyFiltersAndSort();
  });

  ctx.on(filterLokasiEl, 'change', () => {
    ctx.state.filterLokasi = filterLokasiEl ? filterLokasiEl.value : '';
    ctx.state.currentPage = 1;
    applyFiltersAndSort();
  });

  ctx.on(filterTanggalEl, 'change', () => {
    ctx.state.filterTanggal = filterTanggalEl ? filterTanggalEl.value : '';
    ctx.state.currentPage = 1;
    applyFiltersAndSort();
  });

  ctx.on(getEl('applyFilterBtn'), 'click', () => {
    syncFilterInputsToState();
    ctx.state.currentPage = 1;
    applyFiltersAndSort();
  });

  ctx.on(getEl('resetFilterBtn'), 'click', () => {
    if (filterSesiEl) filterSesiEl.value = '';
    if (filterLokasiEl) filterLokasiEl.value = '';
    if (filterTanggalEl) filterTanggalEl.value = '';
    if (searchEl) searchEl.value = '';

    ctx.state.filterSesi = '';
    ctx.state.filterLokasi = '';
    ctx.state.filterTanggal = '';
    ctx.state.searchQuery = '';
    ctx.state.currentPage = 1;
    applyFiltersAndSort();
    showToast('Filter direset', 'info');
  });

  ctx.on(getEl('lokasiMenuBtn'), 'click', openRekapLokasiModal);

  ctx.on(getEl('clearRekapLokasiModalBtn'), 'click', () => {
    if (filterLokasiEl) filterLokasiEl.value = '';
    ctx.state.filterLokasi = '';
    ctx.state.currentPage = 1;
    applyFiltersAndSort();
    ctx.getModal('rekapLokasiModal')?.hide();
  });

  const modalContent = getEl('rekapLokasiContent');
  if (modalContent) {
    ctx.on(modalContent, 'click', e => {
      const btn = e.target.closest('[data-select-lokasi]');
      if (!btn) return;
      const locVal = btn.dataset.selectLokasi || '';
      if (filterLokasiEl) filterLokasiEl.value = locVal;
      ctx.state.filterLokasi = locVal;
      ctx.state.currentPage = 1;
      applyFiltersAndSort();
      ctx.getModal('rekapLokasiModal')?.hide();
      showToast(
        locVal ? `Filter Lokasi PKD: ${locVal}` : 'Menampilkan semua Lokasi PKD',
        'info'
      );
    });
  }

  ctx.on(
    searchEl,
    'input',
    debounce(e => {
      ctx.state.searchQuery = e?.target ? e.target.value : '';
      ctx.state.currentPage = 1;
      applyFiltersAndSort();
    }, SEARCH_DEBOUNCE)
  );

  ctx.on(getEl('refreshDataBtn'), 'click', handleRefresh);
  ctx.on(getEl('exportDataBtn'), 'click', exportCSV);
  ctx.on(getEl('printBtn'), 'click', printRekap);

  const container = getEl('rekapTableContainer');
  if (container) {
    ctx.on(container, 'click', e => {
      const sortHeader = e.target.closest('[data-sort]');
      if (sortHeader) {
        e.preventDefault();
        handleSort(sortHeader.dataset.sort);
        return;
      }
      const pageBtn = e.target.closest('[data-page]');
      if (pageBtn) {
        e.preventDefault();
        const page = parseInt(pageBtn.dataset.page, 10);
        if (!isNaN(page)) goToPage(page);
      }
    });

    ctx.on(container, 'keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const sortHeader = e.target.closest('[data-sort]');
      if (!sortHeader) return;
      e.preventDefault();
      handleSort(sortHeader.dataset.sort);
    });
  }
}

function getAllLokasiList() {
  const set = new Set();
  ctx.state.absensiList.forEach(item => {
    const loc = getLokasiPKD(item);
    if (loc && loc !== '-') set.add(loc);
  });
  (ctx.state.pesertaList || []).forEach(p => {
    const loc = extractLokasi(p);
    if (loc) set.add(loc);
  });
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
}

function renderLokasiFilter() {
  if (!ctx.mounted) return;
  const sel = getEl('filterLokasi');
  if (!sel) return;

  const list = getAllLokasiList();
  let cur = ctx.state.filterLokasi || sel.value || '';

  // Jika filter aktif tapi tidak ada lagi di daftar lokasi, pertahankan agar tidak hilang diam-diam
  const optionsSet = new Set(list);
  if (cur && !optionsSet.has(cur)) {
    list.unshift(cur);
  }

  let html = '<option value="">Semua Lokasi PKD</option>';
  list.forEach(loc => {
    const selected = String(cur) === String(loc) ? ' selected' : '';
    html += `<option value="${escapeHtml(loc)}"${selected}>${escapeHtml(loc)}</option>`;
  });
  sel.innerHTML = html;
}

function openRekapLokasiModal() {
  const content = getEl('rekapLokasiContent');
  if (!content) return;

  const summary = {};
  ctx.state.absensiList.forEach(item => {
    const loc = getLokasiPKD(item);
    if (!summary[loc]) {
      summary[loc] = { total: 0, hadir: 0, izin: 0, sakit: 0, alpha: 0 };
    }
    summary[loc].total++;
    const st = normalizeStatus(item.status);
    summary[loc][st] = (summary[loc][st] || 0) + 1;
  });

  const locs = Object.keys(summary).sort((a, b) => a.localeCompare(b, 'id'));
  if (locs.length === 0) {
    content.innerHTML =
      '<div class="alert alert-info mb-0">Belum ada data rekap per Lokasi PKD.</div>';
  } else {
    content.innerHTML = `
      <div class="table-responsive">
        <table class="table table-hover align-middle mb-0">
          <thead class="table-light">
            <tr>
              <th>#</th>
              <th>Lokasi PKD</th>
              <th class="text-center">Total</th>
              <th class="text-center">Hadir</th>
              <th class="text-center">Izin/Sakit/Alpha</th>
              <th class="text-end">Aksi</th>
            </tr>
          </thead>
          <tbody>
            ${locs
              .map((loc, idx) => {
                const r = summary[loc];
                const nonHadir = (r.izin || 0) + (r.sakit || 0) + (r.alpha || 0);
                const isSelected = ctx.state.filterLokasi === loc;
                return `
                  <tr class="${isSelected ? 'table-active' : ''}">
                    <td>${idx + 1}</td>
                    <td><strong>${escapeHtml(loc)}</strong></td>
                    <td class="text-center"><span class="badge bg-primary">${r.total}</span></td>
                    <td class="text-center"><span class="badge bg-success">${r.hadir || 0}</span></td>
                    <td class="text-center"><span class="badge bg-secondary">${nonHadir}</span></td>
                    <td class="text-end">
                      <button type="button" class="btn btn-sm ${
                        isSelected ? 'btn-primary' : 'btn-outline-primary'
                      } rounded-pill px-3"
                              data-select-lokasi="${escapeHtml(loc)}">
                        <i class="bi bi-funnel me-1" aria-hidden="true"></i>${isSelected ? 'Terfilter' : 'Filter'}
                      </button>
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  ctx.getModal('rekapLokasiModal')?.show();
}

async function loadData(forceRefresh = false) {
  try {
    const state = typeof AdminModule.getState === 'function' ? AdminModule.getState() : {};
    if (!state.lastSync || forceRefresh) {
      await AdminModule.loadAllData(forceRefresh);
    }
    await syncPesertaLokasi(forceRefresh);
    if (!ctx.mounted) return;
    refreshFromCache();
    renderCharts().catch(() => {});
  } catch (e) {
    console.error('[RekapAbsensiView] load error:', e);
    if (!ctx.mounted) return;
    const c = getEl('rekapTableContainer');
    if (c && ctx.state.absensiList.length === 0) {
      c.innerHTML = `<div class="alert alert-danger text-center">
        Gagal memuat data: ${escapeHtml(e?.message || 'Terjadi kesalahan')}
      </div>`;
    }
    setCacheStatus('Error');
  }
}

async function handleRefresh(e) {
  if (ctx.saving || ctx.state.isProcessing) return;
  const btn = e?.currentTarget || getEl('refreshDataBtn');
  ctx.saving = true;
  ctx.state.isProcessing = true;
  const restore = setBtnLoading(btn, true, '');

  try {
    ctx.state.lastChartHash = '';
    await AdminModule.loadAllData(true);
    await syncPesertaLokasi(true);
    if (!ctx.mounted) return;
    refreshFromCache();
    renderCharts().catch(() => {});
    showToast('Data disegarkan', 'success');
  } catch (err) {
    if (ctx.mounted) {
      showToast('Gagal menyegarkan: ' + (err?.message || ''), 'error');
    }
  } finally {
    restore();
    ctx.saving = false;
    ctx.state.isProcessing = false;
  }
}

function renderSkeletonTable() {
  const c = getEl('rekapTableContainer');
  if (!c) return;
  const cells = Array(7)
    .fill(0)
    .map(() => '<th><div class="skeleton-box" style="height:20px;width:70px;"></div></th>')
    .join('');
  const rows = Array(5)
    .fill(0)
    .map(
      () =>
        `<tr>${Array(7)
          .fill(0)
          .map(() => '<td><div class="skeleton-box" style="height:20px;width:90px;"></div></td>')
          .join('')}</tr>`
    )
    .join('');
  c.innerHTML = `
    <div class="table-responsive">
      <table class="table table-hover align-middle">
        <thead class="table-light"><tr>${cells}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function renderSesiFilter() {
  if (!ctx.mounted) return;
  const sel = getEl('filterSesi');
  if (!sel) return;
  const cur = ctx.state.filterSesi || sel.value || '';
  sel.innerHTML = '<option value="">Semua Sesi</option>';
  (ctx.state.sesiList || []).forEach(s => {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = `${s.nama || 'Sesi'} — ${formatDateTimeRange(s.waktu_mulai, s.waktu_selesai)}`;
    if (cur !== '' && String(cur) === String(s.id)) opt.selected = true;
    sel.appendChild(opt);
  });
}

function getFiltered() {
  let arr = (ctx.state.absensiList || []).slice();

  if (ctx.state.searchQuery && ctx.state.searchQuery.trim() !== '') {
    const q = ctx.state.searchQuery.toLowerCase().trim();
    arr = arr.filter(
      item =>
        String(item.nama || '').toLowerCase().includes(q) ||
        String(getLokasiPKD(item)).toLowerCase().includes(q) ||
        String(item.namaSesi || getNamaSesi(item.sesiId) || '').toLowerCase().includes(q) ||
        String(item.catatan || '').toLowerCase().includes(q)
    );
  }

  if (ctx.state.filterSesi !== '') {
    arr = arr.filter(item => String(item.sesiId) === String(ctx.state.filterSesi));
  }

  if (ctx.state.filterLokasi !== '') {
    arr = arr.filter(item => getLokasiPKD(item) === ctx.state.filterLokasi);
  }

  if (ctx.state.filterTanggal !== '') {
    arr = arr.filter(item => getLocalDateOnly(item.timestamp) === ctx.state.filterTanggal);
  }

  if (ctx.state.sortColumn) {
    arr.sort((a, b) => {
      let va, vb;
      if (ctx.state.sortColumn === 'timestamp') {
        va = new Date(a.timestamp || 0).getTime() || 0;
        vb = new Date(b.timestamp || 0).getTime() || 0;
      } else if (ctx.state.sortColumn === 'namaSesi') {
        va = String(a.namaSesi || getNamaSesi(a.sesiId)).toLowerCase();
        vb = String(b.namaSesi || getNamaSesi(b.sesiId)).toLowerCase();
      } else if (ctx.state.sortColumn === 'lokasi_pkd') {
        va = String(getLokasiPKD(a)).toLowerCase();
        vb = String(getLokasiPKD(b)).toLowerCase();
      } else if (ctx.state.sortColumn === 'status') {
        va = normalizeStatus(a.status);
        vb = normalizeStatus(b.status);
      } else {
        va = String(a[ctx.state.sortColumn] || '').toLowerCase();
        vb = String(b[ctx.state.sortColumn] || '').toLowerCase();
      }
      if (va < vb) return ctx.state.sortDirection === 'asc' ? -1 : 1;
      if (va > vb) return ctx.state.sortDirection === 'asc' ? 1 : -1;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });
  }

  return arr;
}

function getSummarySourceList() {
  return hasActiveFilter() ? ctx.state.filteredList : ctx.state.absensiList;
}

function computeStatusCounts(list) {
  let hadir = 0,
    izin = 0,
    sakit = 0,
    alpha = 0;
  (list || []).forEach(item => {
    const s = normalizeStatus(item.status);
    if (s === 'hadir') hadir++;
    else if (s === 'izin') izin++;
    else if (s === 'sakit') sakit++;
    else if (s === 'alpha') alpha++;
  });
  return { hadir, izin, sakit, alpha };
}

function applyFiltersAndSort() {
  if (!ctx.mounted) return;
  ctx.state.filteredList = getFiltered();
  const totalPages = Math.max(1, Math.ceil(ctx.state.filteredList.length / ctx.state.itemsPerPage));
  if (ctx.state.currentPage > totalPages) ctx.state.currentPage = totalPages;
  if (ctx.state.currentPage < 1) ctx.state.currentPage = 1;

  renderStats();
  renderTable();
  renderCharts().catch(() => {});
}

function renderStats() {
  if (!ctx.mounted) return;
  const stats = computeStatusCounts(getSummarySourceList());

  const setText = (id, val) => {
    const el = getEl(id);
    if (el) el.textContent = String(val);
  };
  setText('statHadir', stats.hadir);
  setText('statIzin', stats.izin);
  setText('statSakit', stats.sakit);
  setText('statAlpha', stats.alpha);
}

async function renderCharts() {
  if (!ctx.mounted) return;
  const seq = ++chartRenderSeq;

  try {
    await ensureChartJS();
  } catch {
    return;
  }

  if (!ctx.mounted || seq !== chartRenderSeq || typeof Chart === 'undefined') return;

  const chartHash = computeChartHash();
  if (chartHash === ctx.state.lastChartHash && statusChartInstance && sesiChartInstance) {
    return;
  }

  const stats = computeStatusCounts(getSummarySourceList());
  renderStatusChart(stats);
  renderSesiChart();
  ctx.state.lastChartHash = chartHash;
}

function renderStatusChart(stats) {
  const canvas = getEl('statusChart');
  if (!canvas || typeof canvas.getContext !== 'function') return;
  if (statusChartInstance) {
    try {
      statusChartInstance.destroy();
    } catch {
      /* silent */
    }
    statusChartInstance = null;
  }

  const total = stats.hadir + stats.izin + stats.sakit + stats.alpha;
  try {
    statusChartInstance = new Chart(canvas.getContext('2d'), {
      type: 'doughnut',
      data:
        total === 0
          ? {
              labels: ['Belum ada data'],
              datasets: [{ data: [1], backgroundColor: ['#e2e8f0'], borderWidth: 0 }],
            }
          : {
              labels: ['Hadir', 'Izin', 'Sakit', 'Alpha'],
              datasets: [
                {
                  data: [stats.hadir, stats.izin, stats.sakit, stats.alpha],
                  backgroundColor: [
                    STATUS_MAP.hadir.color,
                    STATUS_MAP.izin.color,
                    STATUS_MAP.sakit.color,
                    STATUS_MAP.alpha.color,
                  ],
                  borderWidth: 2,
                  borderColor: '#fff',
                },
              ],
            },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: total === 0 ? 0 : 400 },
        plugins: {
          legend: {
            display: total > 0,
            position: 'bottom',
            labels: { boxWidth: 12, font: { size: 11 } },
          },
          tooltip: { enabled: total > 0 },
        },
      },
    });
  } catch (e) {
    console.error('[RekapAbsensiView] statusChart error:', e);
  }
}

function renderSesiChart() {
  const canvas = getEl('sesiChart');
  if (!canvas || typeof canvas.getContext !== 'function') return;
  if (sesiChartInstance) {
    try {
      sesiChartInstance.destroy();
    } catch {
      /* silent */
    }
    sesiChartInstance = null;
  }

  const list = getSummarySourceList();
  const counts = {};

  list.forEach(item => {
    const keyLabel = ctx.state.filterLokasi
      ? getNamaSesi(item.sesiId)
      : `${getLokasiPKD(item)} • ${getNamaSesi(item.sesiId)}`;
    counts[keyLabel] = (counts[keyLabel] || 0) + 1;
  });

  const labels = Object.keys(counts);
  const data = labels.map(k => counts[k]);
  const colors = labels.map((_, idx) => PALETTE[idx % PALETTE.length]);

  if (data.length === 0) {
    labels.push('Belum ada data');
    data.push(0);
    colors.push('#e2e8f0');
  }

  try {
    sesiChartInstance = new Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Jumlah Kehadiran',
            data,
            backgroundColor: colors,
            borderRadius: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 400 },
        plugins: { legend: { display: false } },
        scales: {
          y: { beginAtZero: true, ticks: { stepSize: 1, precision: 0 } },
          x: { ticks: { font: { size: 10 }, maxRotation: 45, minRotation: 25 } },
        },
      },
    });
  } catch (e) {
    console.error('[RekapAbsensiView] sesiChart error:', e);
  }
}

function renderTable() {
  if (!ctx.mounted) return;
  const c = getEl('rekapTableContainer');
  if (!c) return;

  const savedFocus = captureFocusState('searchInput');
  const totalItems = ctx.state.filteredList.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / ctx.state.itemsPerPage));
  if (ctx.state.currentPage > totalPages) ctx.state.currentPage = totalPages;
  if (ctx.state.currentPage < 1) ctx.state.currentPage = 1;

  const start = (ctx.state.currentPage - 1) * ctx.state.itemsPerPage;
  const end = Math.min(start + ctx.state.itemsPerPage, totalItems);
  const pageData = ctx.state.filteredList.slice(start, end);

  const arrow = col => {
    if (ctx.state.sortColumn !== col) return '↕';
    return ctx.state.sortDirection === 'asc' ? '↑' : '↓';
  };

  let html = `<div class="table-responsive"><table class="table table-hover align-middle">
    <thead class="table-light"><tr>
      <th style="width:50px;">#</th>
      <th data-sort="nama" role="button" tabindex="0" style="cursor:pointer;">Peserta ${arrow('nama')}</th>
      <th data-sort="lokasi_pkd" role="button" tabindex="0" style="cursor:pointer;">Lokasi PKD ${arrow('lokasi_pkd')}</th>
      <th data-sort="namaSesi" role="button" tabindex="0" style="cursor:pointer;">Sesi ${arrow('namaSesi')}</th>
      <th data-sort="timestamp" role="button" tabindex="0" style="cursor:pointer;">Waktu Absen ${arrow('timestamp')}</th>
      <th data-sort="status" role="button" tabindex="0" style="cursor:pointer;">Status ${arrow('status')}</th>
      <th>Keterangan</th>
    </tr></thead><tbody>`;

  if (pageData.length === 0) {
    html += `<tr><td colspan="7" class="text-center py-5 text-muted">
      <i class="bi bi-inbox fs-4 d-block mb-2" aria-hidden="true"></i>
      Tidak ada data rekap${hasActiveFilter() ? ' untuk filter ini' : ''}.
    </td></tr>`;
  } else {
    pageData.forEach((item, i) => {
      const globalIdx = start + i + 1;
      const namaSesi = item.namaSesi || getNamaSesi(item.sesiId);
      const lokasiPKD = getLokasiPKD(item);
      const statusKey = normalizeStatus(item.status);
      const statusInfo = STATUS_MAP[statusKey] || STATUS_MAP.hadir;
      const sesi = (ctx.state.sesiList || []).find(s => String(s.id) === String(item.sesiId));

      let sesiDisplay = escapeHtml(namaSesi);
      if (sesi) {
        sesiDisplay += `<br><small class="text-muted">${escapeHtml(
          formatDateTimeRange(sesi.waktu_mulai, sesi.waktu_selesai)
        )}</small>`;
      }

      html += `<tr>
        <td>${globalIdx}</td>
        <td><strong>${escapeHtml(item.nama || '-')}</strong></td>
        <td><span class="badge bg-light text-dark border">${escapeHtml(lokasiPKD)}</span></td>
        <td>${sesiDisplay}</td>
        <td><small>${escapeHtml(formatDateTimeID(item.timestamp))}</small></td>
        <td><span class="badge ${statusInfo.bg}">${escapeHtml(statusInfo.label)}</span></td>
        <td><small class="text-muted">${escapeHtml(item.catatan || '-')}</small></td>
      </tr>`;
    });
  }

  html += `</tbody></table></div>`;

  html += `<div class="d-flex justify-content-between align-items-center mt-3 flex-wrap gap-2">
    <div class="small text-muted">Menampilkan ${pageData.length > 0 ? start + 1 : 0} - ${end} dari ${totalItems} data</div>
    <div class="btn-group">`;

  const maxButtons = 7;
  let startPage = Math.max(1, ctx.state.currentPage - Math.floor(maxButtons / 2));
  let endPage = Math.min(totalPages, startPage + maxButtons - 1);
  if (endPage - startPage + 1 < maxButtons) {
    startPage = Math.max(1, endPage - maxButtons + 1);
  }

  if (startPage > 1) {
    html += `<button type="button" class="btn btn-sm btn-outline-secondary" data-page="1">1</button>`;
    if (startPage > 2) {
      html += `<button type="button" class="btn btn-sm btn-outline-secondary" disabled>…</button>`;
    }
  }
  for (let i = startPage; i <= endPage; i++) {
    html += `<button type="button" class="btn btn-sm ${
      i === ctx.state.currentPage ? 'btn-primary' : 'btn-outline-secondary'
    }" data-page="${i}">${i}</button>`;
  }
  if (endPage < totalPages) {
    if (endPage < totalPages - 1) {
      html += `<button type="button" class="btn btn-sm btn-outline-secondary" disabled>…</button>`;
    }
    html += `<button type="button" class="btn btn-sm btn-outline-secondary" data-page="${totalPages}">${totalPages}</button>`;
  }
  html += `</div></div>`;

  c.innerHTML = html;
  restoreFocusState('searchInput', savedFocus);
}

function handleSort(col) {
  if (!col) return;
  if (ctx.state.sortColumn === col) {
    ctx.state.sortDirection = ctx.state.sortDirection === 'asc' ? 'desc' : 'asc';
  } else {
    ctx.state.sortColumn = col;
    ctx.state.sortDirection = 'asc';
  }
  ctx.state.currentPage = 1;
  applyFiltersAndSort();
}

function goToPage(page) {
  const totalPages = Math.max(1, Math.ceil(ctx.state.filteredList.length / ctx.state.itemsPerPage));
  if (page < 1 || page > totalPages) return;
  ctx.state.currentPage = page;
  renderTable();
  getEl('rekapTableContainer')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function exportCSV() {
  const data = hasActiveFilter() ? ctx.state.filteredList : ctx.state.absensiList;
  if (!Array.isArray(data) || data.length === 0) {
    showToast('Tidak ada data untuk diekspor', 'info');
    return;
  }

  const headers = [
    'No',
    'Nama Peserta',
    'Lokasi PKD',
    'Sesi',
    'ID Sesi',
    'Waktu Absen',
    'Status',
    'Keterangan',
  ];
  const rows = data.map((item, i) => {
    const namaSesi = item.namaSesi || getNamaSesi(item.sesiId);
    return [
      i + 1,
      item.nama || '',
      getLokasiPKD(item),
      namaSesi,
      item.sesiId || '',
      formatDateTimeID(item.timestamp),
      STATUS_MAP[normalizeStatus(item.status)]?.label || 'Hadir',
      item.catatan || '',
    ];
  });

  const fileName = `rekap_absensi_${getLocalDateOnly(new Date())}.csv`;
  if (downloadCSV(rows, headers, fileName)) {
    showToast(`Berhasil mengekspor ${data.length} data`, 'success');
  } else {
    showToast('Gagal ekspor data', 'error');
  }
}

function printRekap() {
  const list = hasActiveFilter() ? ctx.state.filteredList : ctx.state.absensiList;
  if (!Array.isArray(list) || list.length === 0) {
    showToast('Tidak ada data untuk dicetak', 'info');
    return;
  }

  const counts = computeStatusCounts(list);
  const filterInfo = [];
  if (ctx.state.filterSesi) filterInfo.push(`Sesi: ${getNamaSesi(ctx.state.filterSesi)}`);
  if (ctx.state.filterLokasi) filterInfo.push(`Lokasi PKD: ${ctx.state.filterLokasi}`);
  if (ctx.state.filterTanggal) filterInfo.push(`Tanggal: ${ctx.state.filterTanggal}`);
  if (ctx.state.searchQuery && ctx.state.searchQuery.trim() !== '') {
    filterInfo.push(`Pencarian: "${ctx.state.searchQuery.trim()}"`);
  }

  const rowsHtml = list
    .map((item, i) => {
      const namaSesi = item.namaSesi || getNamaSesi(item.sesiId);
      const statusLabel = STATUS_MAP[normalizeStatus(item.status)]?.label || 'Hadir';
      return `<tr>
        <td style="text-align:center;">${i + 1}</td>
        <td>${escapeHtml(item.nama || '-')}</td>
        <td>${escapeHtml(getLokasiPKD(item))}</td>
        <td>${escapeHtml(namaSesi)}</td>
        <td>${escapeHtml(formatDateTimeID(item.timestamp))}</td>
        <td style="text-align:center;">${escapeHtml(statusLabel)}</td>
        <td>${escapeHtml(item.catatan || '-')}</td>
      </tr>`;
    })
    .join('');

  const htmlContent = `<!DOCTYPE html>
    <html><head><meta charset="UTF-8">
    <title>Rekap Absensi — PKD GP Ansor Bantul</title>
    <style>
      body { font-family: Arial, sans-serif; padding: 20px; color: #0f172a; }
      h1 { font-size: 1.5rem; margin: 0 0 6px; }
      .subtitle { color: #64748b; font-size: 0.9rem; margin-bottom: 16px; }
      .summary { display: flex; gap: 12px; margin-bottom: 16px; flex-wrap: wrap; }
      .summary div { background: #f1f5f9; padding: 8px 16px; border-radius: 8px; font-size: 0.85rem; }
      .summary strong { color: #2563eb; }
      table { width: 100%; border-collapse: collapse; margin-top: 12px; }
      th, td { border: 1px solid #cbd5e1; padding: 6px 8px; font-size: 0.8rem; text-align: left; }
      th { background: #e2e8f0; font-weight: 600; }
      .filter-info { font-size: 0.8rem; color: #475569; margin-bottom: 8px; }
      @media print { body { padding: 0; } }
    </style></head>
    <body>
      <h1>Rekap Absensi</h1>
      <div class="subtitle">PKD GP Ansor Kabupaten Bantul — Dicetak: ${escapeHtml(
        new Date().toLocaleString('id-ID')
      )}</div>
      ${
        filterInfo.length
          ? `<div class="filter-info"><strong>Filter:</strong> ${filterInfo
              .map(escapeHtml)
              .join(' • ')}</div>`
          : ''
      }
      <div class="summary">
        <div>Hadir: <strong>${counts.hadir}</strong></div>
        <div>Izin: <strong>${counts.izin}</strong></div>
        <div>Sakit: <strong>${counts.sakit}</strong></div>
        <div>Alpha: <strong>${counts.alpha}</strong></div>
        <div>Total: <strong>${list.length}</strong></div>
      </div>
      <table>
        <thead><tr>
          <th style="width:40px;">#</th><th>Peserta</th><th>Lokasi PKD</th><th>Sesi</th>
          <th>Waktu Absen</th><th style="width:80px;">Status</th><th>Keterangan</th>
        </tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </body></html>`;

  let printWindow = null;
  try {
    printWindow = window.open('', '_blank', 'width=900,height=700');
  } catch {
    printWindow = null;
  }

  if (!printWindow || printWindow.closed || typeof printWindow.closed === 'undefined') {
    showToast('Popup diblokir. Menggunakan metode cetak alternatif...', 'info');
    printViaIframe(htmlContent);
    return;
  }

  try {
    printWindow.document.open();
    printWindow.document.write(htmlContent);
    printWindow.document.close();
    setTimeout(() => {
      try {
        printWindow.focus();
        printWindow.print();
      } catch (e) {
        showToast('Gagal mencetak: ' + (e?.message || ''), 'error');
      }
    }, 300);
  } catch (e) {
    showToast('Gagal mencetak: ' + (e?.message || ''), 'error');
  }
}

function printViaIframe(htmlContent) {
  if (printIframe) {
    try {
      printIframe.remove();
    } catch {
      /* silent */
    }
    printIframe = null;
  }

  printIframe = document.createElement('iframe');
  printIframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(printIframe);

  try {
    const doc = printIframe.contentWindow.document;
    doc.open();
    doc.write(htmlContent);
    doc.close();

    setTimeout(() => {
      try {
        printIframe?.contentWindow?.focus();
        printIframe?.contentWindow?.print();
      } catch (e) {
        showToast('Gagal mencetak: ' + (e?.message || ''), 'error');
      }
      setTimeout(() => {
        if (printIframe) {
          try {
            printIframe.remove();
          } catch {
            /* silent */
          }
          printIframe = null;
        }
      }, 1000);
    }, 300);
  } catch (e) {
    showToast('Gagal mencetak: ' + (e?.message || ''), 'error');
  }
}

export default { mount, unmount };