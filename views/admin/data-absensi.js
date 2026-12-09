// ============================================================
// VIEW: data-absensi.js — v29.1.0 FULL FIX A4 + SIGNPAD & QR TTD
// Dimuat oleh: js/router.js
// HTML: views/admin/data-absensi.html
// ============================================================

import {
  showToast,
  escapeHtml,
  formatDateTimeID,
  getLocalDateOnly,
  downloadCSV,
  callApi,
  deleteAbsensi,
} from '../../js/core/api.js';
import { AdminModule } from '../../js/modules/admin.js';
import { VoiceNotifier } from '../../js/core/voice-notifier.js';
import {
  getEl,
  debounce,
  setBtnLoading,
  createViewContext,
  captureFocusState,
  restoreFocusState,
  cleanupBootstrapArtifacts,
  computeListHash,
  SEARCH_DEBOUNCE,
} from '../../js/core/view-helpers.js';

const REALTIME_INTERVAL_MS = 10000;
const DEFAULT_SIGNER_NAME = 'Cahyo Galih Saputro';
const DEFAULT_SIGNER_ROLE = 'Koordinator Tim Instruktur PC GP Ansor Kabupaten Bantul';
const DEFAULT_TTD_KHUSUS =
  'TTD DIGITAL SAH — CAHYO GALIH SAPUTRO (KOORDINATOR TIM INSTRUKTUR PC GP ANSOR BANTUL)';
const INSTANSI_TITLE = 'Pimpinan Cabang Gerakan Pemuda Ansor Kabupaten Bantul';
const LOGO_ANSOR_SRC = '/bisaa/LOGOANSOR.webp';

function normalizeKey(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function extractLokasi(obj) {
  if (!obj || typeof obj !== 'object') return '';
  return String(obj.lokasi_pkd || obj.lokasiPkd || obj.lokasi || obj.utusan || '').trim();
}

function encodeBase64Url(obj) {
  try {
    const json = JSON.stringify(obj);
    const utf8Bytes = new TextEncoder().encode(json);
    let bin = '';
    utf8Bytes.forEach(b => {
      bin += String.fromCharCode(b);
    });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  } catch {
    return '';
  }
}

function decodeBase64Url(token) {
  try {
    let b64 = String(token || '').replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function buildVerifyPageUrl(ttdMeta) {
  const token = encodeBase64Url(ttdMeta);
  const baseUrl = `${window.location.origin}${window.location.pathname}`;
  return `${baseUrl}#/admin/data-absensi?verify_ttd=${encodeURIComponent(token)}`;
}

function buildQrImageFromUrl(targetUrl, size = 180) {
  const encoded = encodeURIComponent(String(targetUrl || '').trim());
  return `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&margin=4&data=${encoded}`;
}

function findPesertaByItem(item, pesertaList) {
  if (!item || !Array.isArray(pesertaList)) return null;
  if (item.pesertaId !== undefined && item.pesertaId !== null && String(item.pesertaId).trim() !== '') {
    const byId = pesertaList.find(p => String(p.id).trim() === String(item.pesertaId).trim());
    if (byId) return byId;
  }
  if (item.nama) {
    const nk = normalizeKey(item.nama);
    return pesertaList.find(p => normalizeKey(p?.nama_lengkap || p?.nama) === nk) || null;
  }
  return null;
}

function resolveAlamatPeserta(item, pesertaList) {
  const peserta = findPesertaByItem(item, pesertaList);
  const alamat = String(
    item?.alamat ||
    peserta?.alamat ||
    peserta?.domisili ||
    extractLokasi(item) ||
    extractLokasi(peserta) ||
    '-'
  ).trim();
  return alamat || '-';
}

function resolveTtdImageSrc(item) {
  if (!item || typeof item !== 'object') return '';
  const direct = String(
    item.signatureDataUrl ||
    item.tandaTanganUrl ||
    item.tanda_tangan_url ||
    item.signatureUrl ||
    item.signature ||
    ''
  ).trim();

  if (direct.startsWith('data:image/') || direct.startsWith('http://') || direct.startsWith('https://')) {
    return direct;
  }
  if (item.signatureDriveId) {
    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(String(item.signatureDriveId).trim())}&sz=w240`;
  }
  return '';
}

function formatReportDateTime(ts) {
  if (!ts) return '-';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return String(ts);
  const tgl = d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const jam = d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).replace(':', '.');
  return `${tgl} · ${jam}`;
}

function formatExportedNow(now = new Date()) {
  const tgl = now.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const jam = now.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).replace(':', '.');
  return `Diekspor: ${tgl} · ${jam}`;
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
    sortColumn: 'timestamp',
    sortDirection: 'desc',
    currentPage: 1,
    itemsPerPage: 15,
    pendingDeleteId: null,
    lastAbsensiHash: '',
    lastSesiHash: '',
    isRealtimeActive: false,
    realtimeTimer: null,
    realtimeToken: 0,
    isProcessing: false,
    signpadDataUrl: '',
    signpadHasStroke: false,
    signpadBound: false,
    ttdConfig: {
      signerName: DEFAULT_SIGNER_NAME,
      signerRole: DEFAULT_SIGNER_ROLE,
      docSubject: '',
      docNumber: '',
      ttdKhusus: DEFAULT_TTD_KHUSUS,
      signpadDataUrl: '',
    },
  },
  {
    watchTypes: ['all', 'multiple', 'manual-refresh', 'absensi', 'peserta'],
    onDataChange: () => {
      if (!ctx.mounted || ctx.state.isProcessing) return;
      try {
        refreshFromCache();
      } catch (e) {
        console.warn('[DataAbsensiView] Re-render error:', e);
      }
    },
  }
);

let visibilityHandler = null;
let signpadDrawing = false;
let signpadLastPt = null;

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

  if (
    item.pesertaId !== undefined &&
    item.pesertaId !== null &&
    String(item.pesertaId).trim() !== ''
  ) {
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

/* ============================================================
   SIGNPAD HELPER FUNCTIONS
   ============================================================ */
function getCanvasPoint(canvas, clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / (rect.width || 1);
  const scaleY = canvas.height / (rect.height || 1);
  return {
    x: (clientX - rect.left) * scaleX,
    y: (clientY - rect.top) * scaleY,
  };
}

function syncSignpadOutput() {
  const canvas = getEl('ttdSignpadCanvas');
  const previewImg = getEl('ttdSignpadPreviewImg');
  const emptyText = getEl('ttdSignpadEmptyText');
  if (!canvas) return;

  if (!ctx.state.signpadHasStroke) {
    ctx.state.signpadDataUrl = '';
    if (ctx.state.ttdConfig) ctx.state.ttdConfig.signpadDataUrl = '';
    if (previewImg) {
      previewImg.src = '';
      previewImg.classList.add('d-none');
    }
    if (emptyText) emptyText.classList.remove('d-none');
    return;
  }

  const dataUrl = canvas.toDataURL('image/png');
  ctx.state.signpadDataUrl = dataUrl;
  if (ctx.state.ttdConfig) ctx.state.ttdConfig.signpadDataUrl = dataUrl;

  if (previewImg) {
    previewImg.src = dataUrl;
    previewImg.classList.remove('d-none');
  }
  if (emptyText) emptyText.classList.add('d-none');
}

function clearSignpad() {
  const canvas = getEl('ttdSignpadCanvas');
  if (canvas) {
    const g = canvas.getContext('2d');
    if (g) g.clearRect(0, 0, canvas.width, canvas.height);
  }
  ctx.state.signpadHasStroke = false;
  ctx.state.signpadDataUrl = '';
  if (ctx.state.ttdConfig) ctx.state.ttdConfig.signpadDataUrl = '';
  syncSignpadOutput();
}

function initSignpadCanvas() {
  const canvas = getEl('ttdSignpadCanvas');
  if (!canvas) return;
  const g = canvas.getContext('2d');
  if (!g) return;

  g.strokeStyle = '#111827';
  g.lineWidth = 2.6;
  g.lineCap = 'round';
  g.lineJoin = 'round';

  if (ctx.state.signpadDataUrl) {
    const img = new Image();
    img.onload = () => {
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.drawImage(img, 0, 0, canvas.width, canvas.height);
      ctx.state.signpadHasStroke = true;
      syncSignpadOutput();
    };
    img.src = ctx.state.signpadDataUrl;
  } else {
    g.clearRect(0, 0, canvas.width, canvas.height);
    syncSignpadOutput();
  }

  if (ctx.state.signpadBound) return;
  ctx.state.signpadBound = true;

  const startDraw = (clientX, clientY) => {
    signpadDrawing = true;
    signpadLastPt = getCanvasPoint(canvas, clientX, clientY);
  };

  const moveDraw = (clientX, clientY) => {
    if (!signpadDrawing || !signpadLastPt) return;
    const pt = getCanvasPoint(canvas, clientX, clientY);
    g.beginPath();
    g.moveTo(signpadLastPt.x, signpadLastPt.y);
    g.lineTo(pt.x, pt.y);
    g.stroke();
    signpadLastPt = pt;
    ctx.state.signpadHasStroke = true;
  };

  const endDraw = () => {
    if (!signpadDrawing) return;
    signpadDrawing = false;
    signpadLastPt = null;
    syncSignpadOutput();
  };

  ctx.on(canvas, 'pointerdown', e => {
    e.preventDefault();
    canvas.setPointerCapture?.(e.pointerId);
    startDraw(e.clientX, e.clientY);
  });

  ctx.on(canvas, 'pointermove', e => {
    if (!signpadDrawing) return;
    e.preventDefault();
    moveDraw(e.clientX, e.clientY);
  });

  ctx.on(canvas, 'pointerup', endDraw);
  ctx.on(canvas, 'pointercancel', endDraw);
}

/* ============================================================
   TTD DIGITAL & VERIFICATION PAYLOAD
   ============================================================ */
function buildCurrentTtdPayload(rowsCount = null) {
  const sesiNama = ctx.state.filterSesi
    ? getNamaSesi(ctx.state.filterSesi, ctx.state.sesiList)
    : 'Semua Sesi';
  const lokasiNama = ctx.state.filterLokasi || 'Semua Lokasi PKD';
  const defaultSubject = `Laporan Absensi — ${sesiNama} (${lokasiNama})`;

  const cfg = ctx.state.ttdConfig || {};
  const signerName = (cfg.signerName || DEFAULT_SIGNER_NAME).trim();
  return {
    v: 1,
    status: 'DIKETAHUI',
    instansi: INSTANSI_TITLE,
    nama: signerName,
    jabatan: (cfg.signerRole || DEFAULT_SIGNER_ROLE).trim(),
    ttdKhusus: (cfg.ttdKhusus || `TTD DIGITAL SAH — ${signerName}`).trim(),
    hasSignpad: Boolean(ctx.state.signpadDataUrl),
    perihal: (cfg.docSubject || defaultSubject).trim(),
    nomor: (cfg.docNumber || '').trim(),
    sesi: sesiNama,
    lokasi: lokasiNama,
    total: rowsCount !== null ? rowsCount : getFiltered().length,
    tanggal: formatReportDateTime(new Date()),
  };
}

function renderVerifyMode(verifyToken) {
  const verifySection = getEl('ttdVerifySection');
  const mainSection = getEl('dataAbsensiMainSection');
  if (!verifySection) return false;

  const data = decodeBase64Url(verifyToken);
  if (mainSection) mainSection.classList.add('d-none');
  verifySection.classList.remove('d-none');

  if (!data || !data.nama) {
    verifySection.innerHTML = `
      <div class="ttd-verify-overlay">
        <div class="alert alert-danger rounded-4 p-4 text-center shadow-sm">
          <i class="bi bi-x-octagon fs-1 d-block mb-2" aria-hidden="true"></i>
          <h5 class="fw-bold">Kode QR TTD Tidak Valid</h5>
          <p class="small mb-3">Data tanda tangan digital tidak dapat dibaca atau tautan telah rusak.</p>
          <button type="button" class="btn btn-primary rounded-pill px-4" id="exitVerifyModeBtn">
            Buka Data Absensi
          </button>
        </div>
      </div>
    `;
  } else {
    const nama = escapeHtml(data.nama || DEFAULT_SIGNER_NAME);
    const jabatan = escapeHtml(data.jabatan || DEFAULT_SIGNER_ROLE);
    const instansi = escapeHtml(data.instansi || INSTANSI_TITLE);
    const ttdKhusus = escapeHtml(data.ttdKhusus || `TTD DIGITAL SAH — ${data.nama}`);
    const perihal = escapeHtml(data.perihal || '-');
    const nomor = data.nomor ? escapeHtml(data.nomor) : '-';
    const tanggal = escapeHtml(data.tanggal || '-');
    const total = data.total !== undefined ? `${escapeHtml(String(data.total))} Peserta` : '-';

    const signpadVerifyBlock =
      ctx.state.signpadDataUrl && normalizeKey(data.nama) === normalizeKey(ctx.state.ttdConfig.signerName)
        ? `<div class="mt-2"><img src="${escapeHtml(ctx.state.signpadDataUrl)}" alt="Goresan Signpad" style="max-height:56px;max-width:180px;object-fit:contain;background:#fff;padding:4px 10px;border-radius:8px;border:1px solid #a7f3d0;"></div>`
        : '';

    verifySection.innerHTML = `
      <div class="ttd-verify-overlay">
        <div class="ttd-verify-card">
          <div class="ttd-verify-banner">
            <img src="${LOGO_ANSOR_SRC}" alt="Logo GP Ansor" style="height:56px;" class="mb-2">
            <div>
              <span class="ttd-verify-badge">
                <i class="bi bi-patch-check-fill" aria-hidden="true"></i> TTD Digital Terverifikasi
              </span>
            </div>
            <h5 class="fw-bold mb-1">${instansi}</h5>
            <div class="small opacity-75">Sistem Verifikasi Pengesahan Digital PKD</div>
          </div>

          <div class="p-4">
            <div class="ttd-verify-statement mb-4">
              <i class="bi bi-check-circle-fill text-success me-1" aria-hidden="true"></i>
              Dokumen / Laporan ini <strong>SUDAH DIKETAHUI</strong> oleh<br>
              <span class="text-uppercase">${jabatan}</span>
              <div class="small mt-2 fw-normal text-success-emphasis">${ttdKhusus}</div>
              ${signpadVerifyBlock}
            </div>

            <div class="list-group list-group-flush border rounded-3 mb-4">
              <div class="list-group-item py-2.5 d-flex justify-content-between gap-3">
                <span class="text-muted small">Penanda Tangan</span>
                <strong class="text-end">${nama}</strong>
              </div>
              <div class="list-group-item py-2.5 d-flex justify-content-between gap-3">
                <span class="text-muted small">Jabatan</span>
                <span class="fw-semibold text-end">${jabatan}</span>
              </div>
              <div class="list-group-item py-2.5 d-flex justify-content-between gap-3">
                <span class="text-muted small">TTD Digital Khusus</span>
                <span class="fw-semibold text-end">${ttdKhusus}</span>
              </div>
              <div class="list-group-item py-2.5 d-flex justify-content-between gap-3">
                <span class="text-muted small">Perihal / Kegiatan</span>
                <span class="fw-semibold text-end">${perihal}</span>
              </div>
              <div class="list-group-item py-2.5 d-flex justify-content-between gap-3">
                <span class="text-muted small">Nomor Dokumen</span>
                <span class="text-end">${nomor}</span>
              </div>
              <div class="list-group-item py-2.5 d-flex justify-content-between gap-3">
                <span class="text-muted small">Jumlah Kehadiran</span>
                <span class="text-end">${total}</span>
              </div>
              <div class="list-group-item py-2.5 d-flex justify-content-between gap-3">
                <span class="text-muted small">Waktu Pengesahan</span>
                <span class="text-end">${tanggal}</span>
              </div>
            </div>

            <div class="text-center">
              <button type="button" class="btn btn-outline-primary rounded-pill px-4" id="exitVerifyModeBtn">
                <i class="bi bi-arrow-left me-1" aria-hidden="true"></i> Kembali ke Manajemen Data Absensi
              </button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  ctx.on(getEl('exitVerifyModeBtn'), 'click', () => {
    verifySection.classList.add('d-none');
    if (mainSection) mainSection.classList.remove('d-none');
    try {
      history.replaceState(null, '', `${window.location.pathname}#/admin/data-absensi`);
    } catch {
      window.location.hash = '#/admin/data-absensi';
    }
  });

  return true;
}

function updateVoiceButtonUI() {
  if (!ctx.mounted) return;
  const btn = getEl('toggleVoiceBtn');
  const icon = getEl('toggleVoiceIcon');
  const label = getEl('toggleVoiceLabel');
  if (!btn || !icon || !label) return;

  const supported =
    typeof VoiceNotifier?.isSupported === 'function' && VoiceNotifier.isSupported();

  if (!supported) {
    btn.disabled = true;
    btn.className = 'btn btn-outline-secondary';
    icon.className = 'bi bi-volume-mute-fill';
    label.textContent = 'N/A';
    btn.setAttribute('aria-pressed', 'false');
    return;
  }

  btn.disabled = false;
  const isEnabled =
    typeof VoiceNotifier?.isEnabled === 'function' && VoiceNotifier.isEnabled();
  btn.className = isEnabled ? 'btn btn-success' : 'btn btn-outline-secondary';
  icon.className = isEnabled ? 'bi bi-volume-up-fill' : 'bi bi-volume-mute-fill';
  label.textContent = isEnabled ? 'Suara ON' : 'Suara OFF';
  btn.setAttribute('aria-pressed', String(isEnabled));
}

function updateRealtimeButtonUI() {
  if (!ctx.mounted) return;
  const btn = getEl('toggleRealtimeBtn');
  const icon = getEl('toggleRealtimeIcon');
  const label = getEl('toggleRealtimeLabel');
  if (!btn || !icon || !label) return;

  btn.className = ctx.state.isRealtimeActive ? 'btn btn-info' : 'btn btn-outline-info';
  icon.className = 'bi bi-broadcast';
  label.textContent = ctx.state.isRealtimeActive ? 'Realtime ON' : 'Realtime OFF';
  btn.setAttribute('aria-pressed', String(ctx.state.isRealtimeActive));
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
    console.warn('[DataAbsensiView] syncPesertaLokasi:', e?.message || e);
  }
}

export async function mount(routeContext = {}) {
  if (ctx.mounted) return unmount;
  ctx.mounted = true;
  ctx.saving = false;
  ctx.refreshing = false;
  ctx.state.isProcessing = false;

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
    sortColumn: 'timestamp',
    sortDirection: 'desc',
    currentPage: 1,
    pendingDeleteId: null,
    lastAbsensiHash: '',
    lastSesiHash: '',
    isRealtimeActive: false,
    realtimeTimer: null,
    realtimeToken: 0,
    signpadDataUrl: '',
    signpadHasStroke: false,
    signpadBound: false,
    ttdConfig: {
      signerName: DEFAULT_SIGNER_NAME,
      signerRole: DEFAULT_SIGNER_ROLE,
      docSubject: '',
      docNumber: '',
      ttdKhusus: DEFAULT_TTD_KHUSUS,
      signpadDataUrl: '',
    },
  });

  const queryVerify =
    routeContext?.query?.verify_ttd ||
    new URLSearchParams((window.location.hash.split('?')[1] || '')).get('verify_ttd');

  if (queryVerify) {
    renderVerifyMode(queryVerify);
  }

  ['filterSesi', 'filterLokasi', 'filterTanggal', 'searchInput'].forEach(id => {
    const el = getEl(id);
    if (el) el.value = '';
  });

  try {
    VoiceNotifier?.reset?.();
  } catch {
    /* silent */
  }
  updateVoiceButtonUI();
  updateRealtimeButtonUI();

  const cachedAbsen =
    typeof AdminModule.getAbsensiList === 'function'
      ? AdminModule.getAbsensiList() || []
      : [];
  const cachedSesi =
    typeof AdminModule.getSesiList === 'function'
      ? AdminModule.getSesiList() || []
      : [];

  if (typeof AdminModule.getPesertaList === 'function') {
    buildPesertaLokasiMaps(AdminModule.getPesertaList() || []);
  }

  if (cachedAbsen.length > 0 || cachedSesi.length > 0) {
    ctx.state.absensiList = cachedAbsen.map(a => ({ ...a }));
    ctx.state.sesiList = cachedSesi.map(s => ({ ...s }));
    ctx.state.lastAbsensiHash = computeListHash(ctx.state.absensiList);
    ctx.state.lastSesiHash = computeListHash(ctx.state.sesiList, ['id', 'nama']);

    try {
      VoiceNotifier?.detectNewAbsen?.(ctx.state.absensiList, true);
    } catch {
      /* silent */
    }
    renderSesiFilter();
    renderLokasiFilter();
    applyFiltersAndSort();
    setCacheStatus('Live');
  } else {
    renderSkeleton();
    renderStats();
  }

  bindEvents();
  bindVisibilityHandler();
  await ctx.subscribeToData();

  syncPesertaLokasi(false).then(() => {
    if (!ctx.mounted) return;
    renderLokasiFilter();
    applyFiltersAndSort();
  });

  if (cachedAbsen.length === 0 && cachedSesi.length === 0) {
    await loadData(false);
  }

  return unmount;
}

export function unmount() {
  if (!ctx.mounted) return;
  ctx.mounted = false;

  stopRealtimeMode();
  if (visibilityHandler) {
    document.removeEventListener('visibilitychange', visibilityHandler);
    visibilityHandler = null;
  }
  ctx.cleanup();
  cleanupBootstrapArtifacts();
}

function bindVisibilityHandler() {
  if (visibilityHandler) return;
  visibilityHandler = () => {
    if (!ctx.mounted || !ctx.state.isRealtimeActive) return;
    if (!document.hidden && ctx.state.realtimeTimer && !ctx.saving && !ctx.state.isProcessing) {
      refreshAbsensi().catch(() => {});
    }
  };
  document.addEventListener('visibilitychange', visibilityHandler);
}

function startRealtimeMode() {
  if (ctx.state.realtimeTimer) {
    clearInterval(ctx.state.realtimeTimer);
    ctx.state.realtimeTimer = null;
  }
  const myToken = ++ctx.state.realtimeToken;
  ctx.state.isRealtimeActive = true;

  ctx.state.realtimeTimer = setInterval(async () => {
    if (myToken !== ctx.state.realtimeToken) {
      if (ctx.state.realtimeTimer) {
        clearInterval(ctx.state.realtimeTimer);
        ctx.state.realtimeTimer = null;
      }
      return;
    }
    if (!ctx.mounted || document.hidden || ctx.saving || ctx.state.isProcessing) return;
    try {
      await refreshAbsensi();
    } catch (e) {
      console.warn('[DataAbsensi] Realtime poll error:', e?.message || e);
    }
  }, REALTIME_INTERVAL_MS);
}

function stopRealtimeMode() {
  if (ctx.state.realtimeTimer) {
    clearInterval(ctx.state.realtimeTimer);
    ctx.state.realtimeTimer = null;
  }
  ctx.state.realtimeToken++;
  ctx.state.isRealtimeActive = false;
}

function handleToggleRealtime() {
  if (ctx.state.isRealtimeActive) {
    stopRealtimeMode();
    updateRealtimeButtonUI();
    showToast('Realtime mode NONAKTIF', 'info');
  } else {
    startRealtimeMode();
    updateRealtimeButtonUI();
    showToast('Realtime AKTIF — auto refresh tiap 10 detik', 'success');
  }
}

async function refreshAbsensi() {
  await AdminModule.loadAllData(true);
  await syncPesertaLokasi(true);
  if (!ctx.mounted) return;
  refreshFromCache();
}

function refreshFromCache() {
  if (!ctx.mounted) return;
  const freshAbsen =
    typeof AdminModule.getAbsensiList === 'function'
      ? AdminModule.getAbsensiList() || []
      : [];
  const freshSesi =
    typeof AdminModule.getSesiList === 'function'
      ? AdminModule.getSesiList() || []
      : [];

  const absenHash = computeListHash(freshAbsen);
  const sesiHash = computeListHash(freshSesi, ['id', 'nama']);

  const absenChanged = absenHash !== ctx.state.lastAbsensiHash;
  const sesiChanged = sesiHash !== ctx.state.lastSesiHash;

  if (!absenChanged && !sesiChanged) {
    renderLokasiFilter();
    return;
  }

  if (absenChanged) {
    let newAbsen = [];
    try {
      newAbsen = VoiceNotifier?.detectNewAbsen?.(freshAbsen, false) || [];
    } catch {
      newAbsen = [];
    }

    if (newAbsen.length > 0) {
      newAbsen.forEach(item => {
        const nama = String(item.nama || 'Peserta').trim();
        const sesiNama = item.namaSesi || getNamaSesi(item.sesiId, freshSesi);
        try {
          VoiceNotifier?.announceAbsen?.(nama, sesiNama);
        } catch {
          /* silent */
        }
      });

      if (newAbsen.length === 1) {
        const item = newAbsen[0];
        const sesiNama = item.namaSesi || getNamaSesi(item.sesiId, freshSesi);
        showToast(`${item.nama} — ${sesiNama}`, 'success');
      } else {
        showToast(`${newAbsen.length} absen baru masuk`, 'success');
      }
    }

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

function updateTtdDigitalPreview() {
  const nameInput = getEl('ttdSignerName');
  const roleInput = getEl('ttdSignerRole');
  const subjInput = getEl('ttdDocSubject');
  const numInput = getEl('ttdDocNumber');
  const khususInput = getEl('ttdKhususCahyoInput');

  ctx.state.ttdConfig.signerName = (nameInput?.value || DEFAULT_SIGNER_NAME).trim();
  ctx.state.ttdConfig.signerRole = (roleInput?.value || DEFAULT_SIGNER_ROLE).trim();
  ctx.state.ttdConfig.docSubject = (subjInput?.value || '').trim();
  ctx.state.ttdConfig.docNumber = (numInput?.value || '').trim();
  ctx.state.ttdConfig.ttdKhusus = (
    khususInput?.value || `TTD DIGITAL SAH — ${ctx.state.ttdConfig.signerName}`
  ).trim();

  const payload = buildCurrentTtdPayload();
  const verifyUrl = buildVerifyPageUrl(payload);
  const qrSrc = buildQrImageFromUrl(verifyUrl, 190);
  const khususQrSrc = buildQrImageFromUrl(
    JSON.stringify({
      ttdDigitalKhusus: payload.ttdKhusus,
      penandaTangan: payload.nama,
      jabatan: payload.jabatan,
      verifikasiUrl: verifyUrl,
    }),
    160
  );

  const imgEl = getEl('ttdDigitalQrPreview');
  const khususImgEl = getEl('ttdKhususQrImg');
  const khususSummaryEl = getEl('ttdKhususQrSummary');
  const nameLbl = getEl('ttdPreviewSignerLabel');
  const roleLbl = getEl('ttdPreviewRoleLabel');

  if (imgEl) imgEl.src = qrSrc;
  if (khususImgEl) khususImgEl.src = khususQrSrc;
  if (khususSummaryEl) khususSummaryEl.textContent = payload.ttdKhusus;
  if (nameLbl) nameLbl.textContent = payload.nama;
  if (roleLbl) roleLbl.textContent = payload.jabatan;

  return { payload, verifyUrl, qrSrc, khususQrSrc };
}

function openTtdDigitalModal() {
  if (!ctx.mounted) return;
  syncFilterInputsToState();

  const sesiNama = ctx.state.filterSesi
    ? getNamaSesi(ctx.state.filterSesi, ctx.state.sesiList)
    : 'Semua Sesi';
  const lokasiNama = ctx.state.filterLokasi || 'Semua Lokasi PKD';
  const autoSubject = `Laporan Absensi — ${sesiNama} (${lokasiNama})`;

  const nameInput = getEl('ttdSignerName');
  const roleInput = getEl('ttdSignerRole');
  const subjInput = getEl('ttdDocSubject');
  const numInput = getEl('ttdDocNumber');
  const khususInput = getEl('ttdKhususCahyoInput');

  if (nameInput) nameInput.value = ctx.state.ttdConfig.signerName || DEFAULT_SIGNER_NAME;
  if (roleInput) roleInput.value = ctx.state.ttdConfig.signerRole || DEFAULT_SIGNER_ROLE;
  if (subjInput) subjInput.value = ctx.state.ttdConfig.docSubject || autoSubject;
  if (numInput) numInput.value = ctx.state.ttdConfig.docNumber || '';
  if (khususInput) khususInput.value = ctx.state.ttdConfig.ttdKhusus || DEFAULT_TTD_KHUSUS;

  updateTtdDigitalPreview();
  ctx.getModal('ttdDigitalModal')?.show();

  setTimeout(() => {
    if (ctx.mounted) initSignpadCanvas();
  }, 120);
}

function openLaporanTtdModal() {
  if (!ctx.mounted) return;
  syncFilterInputsToState();
  const rows = getFiltered();
  const printArea = getEl('laporanTtdPrintArea');
  if (!printArea) return;

  const sesiNama = ctx.state.filterSesi
    ? getNamaSesi(ctx.state.filterSesi, ctx.state.sesiList)
    : 'SEMUA SESI';
  const lokasiNama = ctx.state.filterLokasi || 'SEMUA LOKASI PKD';

  const judulLaporan = `LAPORAN ABSENSI — ${sesiNama.toUpperCase()}${
    ctx.state.filterLokasi ? ` (${lokasiNama.toUpperCase()})` : ''
  }`;

  const subInstansi = ctx.state.filterLokasi
    ? `Lokasi PKD: ${escapeHtml(ctx.state.filterLokasi)}`
    : 'Daerah Istimewa Yogyakarta';

  const ttdPayload = buildCurrentTtdPayload(rows.length);
  const verifyUrl = buildVerifyPageUrl(ttdPayload);
  const qrImgSrc = buildQrImageFromUrl(verifyUrl, 180);

  const signpadImgHtml = ctx.state.signpadDataUrl
    ? `<div class="mt-1 mb-1"><img src="${escapeHtml(ctx.state.signpadDataUrl)}" alt="Tanda Tangan ${escapeHtml(ttdPayload.nama)}" style="max-height:46px;max-width:155px;object-fit:contain;display:inline-block;"></div>`
    : '';

  const bodyRowsHtml = rows.length
    ? rows
        .map((item, idx) => {
          const alamat = resolveAlamatPeserta(item, ctx.state.pesertaList);
          const waktu = formatReportDateTime(item.timestamp);
          const ttdSrc = resolveTtdImageSrc(item);
          const ttdHtml = ttdSrc
            ? `<img src="${escapeHtml(ttdSrc)}" alt="TTD ${escapeHtml(item.nama || '')}" class="laporan-ttd-img" loading="lazy">`
            : '<span class="text-muted small">-</span>';

          return `
            <tr>
              <td class="col-no">${idx + 1}</td>
              <td>${escapeHtml(item.nama || '-')}</td>
              <td>${escapeHtml(alamat)}</td>
              <td>${escapeHtml(waktu)}</td>
              <td class="col-ttd">${ttdHtml}</td>
            </tr>
          `;
        })
        .join('')
    : `
      <tr>
        <td colspan="5" class="text-center text-muted py-4">
          Tidak ada data absensi sesuai filter Sesi dan Lokasi PKD yang dipilih.
        </td>
      </tr>
    `;

  printArea.innerHTML = `
    <div class="laporan-ttd-header">
      <img src="${LOGO_ANSOR_SRC}" alt="Logo GP Ansor" class="laporan-ttd-logo">
      <div class="laporan-ttd-instansi">
        <div class="laporan-ttd-instansi-title">${escapeHtml(INSTANSI_TITLE)}</div>
        <div class="laporan-ttd-instansi-sub">${subInstansi}</div>
      </div>
    </div>

    <div class="laporan-ttd-title-wrap">
      <h4 class="laporan-ttd-title">${escapeHtml(judulLaporan)}</h4>
      <div class="laporan-ttd-exported">${escapeHtml(formatExportedNow())}</div>
    </div>

    <table class="laporan-ttd-table">
      <thead>
        <tr>
          <th class="col-no">No</th>
          <th>Nama</th>
          <th>Alamat</th>
          <th>Waktu</th>
          <th class="col-ttd">TTD</th>
        </tr>
      </thead>
      <tbody>
        ${bodyRowsHtml}
      </tbody>
    </table>

    <div class="laporan-ttd-sign-row">
      <div class="laporan-ttd-sign-box">
        <div class="laporan-ttd-sign-role">Mengetahui,<br>${escapeHtml(ttdPayload.jabatan)}</div>
        <div class="laporan-ttd-qr-wrap">
          <img src="${escapeHtml(qrImgSrc)}" alt="TTD Digital QR ${escapeHtml(ttdPayload.nama)}" class="laporan-ttd-qr-img">
        </div>
        ${signpadImgHtml}
        <div class="laporan-ttd-sign-name">${escapeHtml(ttdPayload.nama)}</div>
        <div class="laporan-ttd-sign-caption">${escapeHtml(ttdPayload.ttdKhusus)}</div>
      </div>
    </div>

    <div class="laporan-ttd-footer">
      <span>Total: ${rows.length} data</span>
      <span>Sistem Absensi Digital PC GP Ansor Kabupaten Bantul</span>
    </div>
  `;

  ctx.getModal('laporanTtdModal')?.show();
}

function bindEvents() {
  const filterSesiEl = getEl('filterSesi');
  const filterLokasiEl = getEl('filterLokasi');
  const filterTanggalEl = getEl('filterTanggal');
  const searchEl = getEl('searchInput');

  ctx.on(getEl('toggleVoiceBtn'), 'click', () => {
    if (!VoiceNotifier?.isSupported?.()) {
      showToast('Browser Anda tidak mendukung notifikasi suara', 'warning');
      return;
    }
    const newState = VoiceNotifier.toggle();
    updateVoiceButtonUI();
    if (newState) {
      VoiceNotifier.warmUp?.();
      showToast('Notifikasi suara AKTIF', 'success');
      setTimeout(() => {
        if (ctx.mounted) VoiceNotifier.testVoice?.();
      }, 500);
    } else {
      showToast('Notifikasi suara NONAKTIF', 'info');
    }
  });

  ctx.on(getEl('toggleRealtimeBtn'), 'click', handleToggleRealtime);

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

  ctx.on(getEl('lokasiMenuBtn'), 'click', openLokasiMenuModal);

  ctx.on(getEl('clearLokasiFilterModalBtn'), 'click', () => {
    if (filterLokasiEl) filterLokasiEl.value = '';
    ctx.state.filterLokasi = '';
    ctx.state.currentPage = 1;
    applyFiltersAndSort();
    ctx.getModal('lokasiMenuModal')?.hide();
  });

  const lokasiContent = getEl('lokasiMenuContent');
  if (lokasiContent) {
    ctx.on(lokasiContent, 'click', e => {
      const pickBtn = e.target.closest('[data-select-lokasi]');
      if (!pickBtn) return;
      const locVal = pickBtn.dataset.selectLokasi || '';
      if (filterLokasiEl) filterLokasiEl.value = locVal;
      ctx.state.filterLokasi = locVal;
      ctx.state.currentPage = 1;
      applyFiltersAndSort();
      ctx.getModal('lokasiMenuModal')?.hide();
      showToast(
        locVal ? `Filter Lokasi PKD: ${locVal}` : 'Menampilkan semua Lokasi PKD',
        'info'
      );
    });
  }

  // Laporan TTD, Signpad & Menu TTD Digital Khusus
  ctx.on(getEl('buatLaporanTtdBtn'), 'click', openLaporanTtdModal);
  ctx.on(getEl('cetakLaporanTtdBtn'), 'click', () => window.print());
  ctx.on(getEl('menuTtdDigitalBtn'), 'click', openTtdDigitalModal);
  ctx.on(getEl('clearSignpadBtn'), 'click', clearSignpad);
  ctx.on(getEl('editTtdFromReportBtn'), 'click', () => {
    ctx.getModal('laporanTtdModal')?.hide();
    openTtdDigitalModal();
  });

  [
    'ttdSignerName',
    'ttdSignerRole',
    'ttdDocSubject',
    'ttdDocNumber',
    'ttdKhususCahyoInput',
  ].forEach(id => {
    ctx.on(getEl(id), 'input', debounce(updateTtdDigitalPreview, 250));
  });

  ctx.on(getEl('copyTtdVerifyUrlBtn'), 'click', async () => {
    const { verifyUrl } = updateTtdDigitalPreview();
    try {
      await navigator.clipboard.writeText(verifyUrl);
      showToast('Link verifikasi TTD digital disalin', 'success');
    } catch {
      showToast('Gagal menyalin otomatis, silakan salin dari browser', 'warning');
    }
  });

  ctx.on(getEl('previewTtdVerifyPageBtn'), 'click', () => {
    const { payload } = updateTtdDigitalPreview();
    const token = encodeBase64Url(payload);
    ctx.getModal('ttdDigitalModal')?.hide();
    renderVerifyMode(token);
  });

  ctx.on(getEl('applyTtdToReportBtn'), 'click', () => {
    updateTtdDigitalPreview();
    ctx.getModal('ttdDigitalModal')?.hide();
    openLaporanTtdModal();
    showToast('TTD Digital & Signpad diterapkan ke laporan A4', 'success');
  });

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
  ctx.on(getEl('confirmDeleteBtn'), 'click', executeDelete);

  const container = getEl('absensiTableContainer');
  if (container) {
    ctx.on(container, 'click', e => {
      const sortHeader = e.target.closest('[data-sort]');
      if (sortHeader) {
        e.preventDefault();
        handleSort(sortHeader.dataset.sort);
        return;
      }
      const actionBtn = e.target.closest('[data-action]');
      if (actionBtn) {
        e.preventDefault();
        const action = actionBtn.dataset.action;
        const id = actionBtn.dataset.id;
        if (action === 'detail') viewAbsensiDetail(id);
        else if (action === 'delete') confirmDeleteAbsensi(id);
        else if (action === 'goto') {
          const page = parseInt(actionBtn.dataset.page, 10);
          if (!isNaN(page)) goToPage(page);
        }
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
  const cur = ctx.state.filterLokasi || sel.value || '';

  if (cur && !list.includes(cur)) {
    list.unshift(cur);
  }

  let html = '<option value="">Semua Lokasi PKD</option>';
  list.forEach(loc => {
    const selected = String(cur) === String(loc) ? ' selected' : '';
    html += `<option value="${escapeHtml(loc)}"${selected}>${escapeHtml(loc)}</option>`;
  });
  sel.innerHTML = html;
}

function openLokasiMenuModal() {
  const content = getEl('lokasiMenuContent');
  if (!content) return;

  const counts = {};
  ctx.state.absensiList.forEach(item => {
    const loc = getLokasiPKD(item);
    counts[loc] = (counts[loc] || 0) + 1;
  });

  const allLocs = Object.keys(counts).sort((a, b) => a.localeCompare(b, 'id'));
  if (allLocs.length === 0) {
    content.innerHTML =
      '<div class="alert alert-info mb-0">Belum ada data Lokasi PKD pada absensi.</div>';
  } else {
    content.innerHTML = `
      <div class="table-responsive">
        <table class="table table-hover align-middle mb-0">
          <thead class="table-light">
            <tr>
              <th>#</th>
              <th>Lokasi PKD</th>
              <th class="text-center">Jumlah Kehadiran</th>
              <th class="text-end">Aksi</th>
            </tr>
          </thead>
          <tbody>
            ${allLocs
              .map((loc, idx) => {
                const isSelected = ctx.state.filterLokasi === loc;
                return `
                  <tr class="${isSelected ? 'table-active' : ''}">
                    <td>${idx + 1}</td>
                    <td><strong>${escapeHtml(loc)}</strong></td>
                    <td class="text-center"><span class="badge bg-primary-subtle text-primary">${counts[loc]}</span></td>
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

  ctx.getModal('lokasiMenuModal')?.show();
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
  } catch (e) {
    console.error('[DataAbsensiView] load error:', e);
    if (!ctx.mounted) return;
    const c = getEl('absensiTableContainer');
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
    await refreshAbsensi();
    if (ctx.mounted) {
      showToast('Data disegarkan', 'success');
    }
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

function renderStats() {
  if (!ctx.mounted) return;
  const list = hasActiveFilter() ? ctx.state.filteredList : ctx.state.absensiList;
  const total = list.length;

  const pesertaSet = new Set();
  const lokasiSet = new Set();
  let todayCount = 0;
  const today = getLocalDateOnly(new Date());

  list.forEach(item => {
    if (item.nama) pesertaSet.add(String(item.nama).trim().toLowerCase());
    const loc = getLokasiPKD(item);
    if (loc && loc !== '-') lokasiSet.add(loc);
    if (getLocalDateOnly(item.timestamp) === today) todayCount++;
  });

  const setText = (id, val) => {
    const el = getEl(id);
    if (el) el.textContent = String(val);
  };
  setText('statTotal', total);
  setText('statPeserta', pesertaSet.size);
  setText('statLokasi', lokasiSet.size);
  setText('statHariIni', todayCount);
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
    opt.textContent = s.nama || 'Sesi ' + s.id;
    if (cur !== '' && String(cur) === String(s.id)) opt.selected = true;
    sel.appendChild(opt);
  });
}

function renderSkeleton() {
  const c = getEl('absensiTableContainer');
  if (!c) return;
  c.innerHTML = `
    <div class="table-responsive"><table class="table table-hover align-middle">
      <thead class="table-light"><tr>
        ${Array(7)
          .fill(0)
          .map(() => '<th><div class="skeleton-box" style="height:20px;width:70px;"></div></th>')
          .join('')}
      </tr></thead>
      <tbody>${Array(5)
        .fill(0)
        .map(
          () =>
            `<tr>${Array(7)
              .fill(0)
              .map(() => '<td><div class="skeleton-box" style="height:20px;width:90px;"></div></td>')
              .join('')}</tr>`
        )
        .join('')}</tbody>
    </table></div>`;
}

function getFiltered() {
  let arr = (ctx.state.absensiList || []).slice();

  if (ctx.state.searchQuery && ctx.state.searchQuery.trim() !== '') {
    const q = ctx.state.searchQuery.toLowerCase().trim();
    arr = arr.filter(
      item =>
        String(item.nama || '').toLowerCase().includes(q) ||
        String(getLokasiPKD(item)).toLowerCase().includes(q) ||
        String(item.namaSesi || getNamaSesi(item.sesiId) || '').toLowerCase().includes(q)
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

function applyFiltersAndSort() {
  if (!ctx.mounted) return;
  ctx.state.filteredList = getFiltered();
  const totalPages = Math.max(1, Math.ceil(ctx.state.filteredList.length / ctx.state.itemsPerPage));
  if (ctx.state.currentPage > totalPages) ctx.state.currentPage = totalPages;
  if (ctx.state.currentPage < 1) ctx.state.currentPage = 1;
  renderTable();
  renderStats();
}

function renderTable() {
  if (!ctx.mounted) return;
  const c = getEl('absensiTableContainer');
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

  let html = `<div class="table-responsive"><table class="table table-bordered table-hover table-sm align-middle">
    <thead class="table-light"><tr>
      <th style="width:50px;">#</th>
      <th style="cursor:pointer;" data-sort="nama" role="button" tabindex="0">Nama Peserta ${arrow('nama')}</th>
      <th style="cursor:pointer;" data-sort="lokasi_pkd" role="button" tabindex="0">Lokasi PKD ${arrow('lokasi_pkd')}</th>
      <th style="cursor:pointer;" data-sort="namaSesi" role="button" tabindex="0">Sesi ${arrow('namaSesi')}</th>
      <th style="cursor:pointer;" data-sort="timestamp" role="button" tabindex="0">Waktu Absen ${arrow('timestamp')}</th>
      <th style="width:130px;" class="text-center">Tanda Tangan</th>
      <th style="width:110px;" class="text-center">Aksi</th>
    </tr></thead><tbody>`;

  if (pageData.length === 0) {
    html += `<tr><td colspan="7" class="text-center py-5 text-muted">
      <i class="bi bi-inbox fs-4 d-block mb-2" aria-hidden="true"></i>
      Tidak ada data absensi${hasActiveFilter() ? ' untuk filter ini' : ''}.
    </td></tr>`;
  } else {
    pageData.forEach((item, i) => {
      const globalIdx = start + i + 1;
      const namaSesi = item.namaSesi || getNamaSesi(item.sesiId, ctx.state.sesiList);
      const lokasiPKD = getLokasiPKD(item);
      const safeId = escapeHtml(String(item.id || ''));
      const ttd = item.signatureDriveId
        ? `<a href="https://drive.google.com/file/d/${escapeHtml(item.signatureDriveId)}/view"
             target="_blank" rel="noopener noreferrer"
             class="btn btn-sm btn-outline-primary"
             aria-label="Lihat tanda tangan ${escapeHtml(item.nama || '')}">
             <i class="bi bi-eye" aria-hidden="true"></i> Lihat
           </a>`
        : '<span class="text-muted small">-</span>';

      html += `<tr>
        <td>${globalIdx}</td>
        <td><strong>${escapeHtml(item.nama || '-')}</strong></td>
        <td><span class="badge bg-light text-dark border">${escapeHtml(lokasiPKD)}</span></td>
        <td><small>${escapeHtml(namaSesi)}</small></td>
        <td><small>${escapeHtml(formatDateTimeID(item.timestamp))}</small></td>
        <td class="text-center">${ttd}</td>
        <td class="text-center">
          <button type="button" class="btn btn-sm btn-outline-info me-1"
                  data-action="detail" data-id="${safeId}"
                  title="Detail" aria-label="Lihat detail">
            <i class="bi bi-info-circle" aria-hidden="true"></i>
          </button>
          <button type="button" class="btn btn-sm btn-outline-danger"
                  data-action="delete" data-id="${safeId}"
                  title="Hapus" aria-label="Hapus data">
            <i class="bi bi-trash" aria-hidden="true"></i>
          </button>
        </td>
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
    html += `<button type="button" class="btn btn-sm btn-outline-secondary" data-action="goto" data-page="1">1</button>`;
    if (startPage > 2) {
      html += `<button type="button" class="btn btn-sm btn-outline-secondary" disabled>…</button>`;
    }
  }
  for (let i = startPage; i <= endPage; i++) {
    html += `<button type="button" class="btn btn-sm ${
      i === ctx.state.currentPage ? 'btn-primary' : 'btn-outline-secondary'
    }" data-action="goto" data-page="${i}">${i}</button>`;
  }
  if (endPage < totalPages) {
    if (endPage < totalPages - 1) {
      html += `<button type="button" class="btn btn-sm btn-outline-secondary" disabled>…</button>`;
    }
    html += `<button type="button" class="btn btn-sm btn-outline-secondary" data-action="goto" data-page="${totalPages}">${totalPages}</button>`;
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
  getEl('absensiTableContainer')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function viewAbsensiDetail(id) {
  const item = ctx.state.absensiList.find(x => String(x.id) === String(id));
  if (!item) {
    showToast('Data tidak ditemukan', 'error');
    return;
  }

  const namaSesi = item.namaSesi || getNamaSesi(item.sesiId, ctx.state.sesiList);
  const lokasiPKD = getLokasiPKD(item);
  const ttdLink = item.signatureDriveId
    ? `<a href="https://drive.google.com/file/d/${escapeHtml(item.signatureDriveId)}/view"
         target="_blank" rel="noopener noreferrer"
         class="btn btn-sm btn-outline-primary">
         <i class="bi bi-box-arrow-up-right" aria-hidden="true"></i> Buka TTD
       </a>`
    : '<span class="text-muted">Tidak ada tanda tangan</span>';

  const content = getEl('detailAbsensiContent');
  if (!content) return;
  content.innerHTML = `
    <div class="list-group list-group-flush">
      <div class="list-group-item py-3"><strong>Nama Peserta:</strong><br>${escapeHtml(item.nama || '-')}</div>
      <div class="list-group-item py-3"><strong>Lokasi PKD:</strong> ${escapeHtml(lokasiPKD)}</div>
      <div class="list-group-item py-3"><strong>ID Peserta:</strong> <code>${escapeHtml(String(item.pesertaId || '-'))}</code></div>
      <div class="list-group-item py-3"><strong>Sesi:</strong> ${escapeHtml(namaSesi)} <small class="text-muted">(ID: ${escapeHtml(String(item.sesiId || '-'))})</small></div>
      <div class="list-group-item py-3"><strong>Waktu Absen:</strong> ${escapeHtml(formatDateTimeID(item.timestamp))}</div>
      <div class="list-group-item py-3"><strong>ID Drive TTD:</strong><br><code class="small" style="word-break:break-all;">${escapeHtml(String(item.signatureDriveId || '-'))}</code></div>
      <div class="list-group-item py-3"><strong>Tanda Tangan:</strong><br>${ttdLink}</div>
    </div>`;

  ctx.getModal('detailAbsensiModal')?.show();
}

function confirmDeleteAbsensi(id) {
  const item = ctx.state.absensiList.find(x => String(x.id) === String(id));
  if (!item) {
    showToast('Data tidak ditemukan', 'error');
    return;
  }
  ctx.state.pendingDeleteId = id;
  const idEl = getEl('deleteAbsensiId');
  if (idEl) idEl.value = id;
  ctx.getModal('deleteConfirmModal')?.show();
}

async function executeDelete(e) {
  if (ctx.saving || ctx.state.isProcessing) return;
  const id = getEl('deleteAbsensiId')?.value || ctx.state.pendingDeleteId;
  if (!id) return;

  const item = ctx.state.absensiList.find(x => String(x.id) === String(id));
  if (!item) {
    showToast('Data tidak ditemukan', 'error');
    return;
  }

  const btn = e?.currentTarget || getEl('confirmDeleteBtn');
  ctx.saving = true;
  ctx.state.isProcessing = true;
  const restore = setBtnLoading(btn, true, 'Menghapus...');

  try {
    const payload = {
      id: id,
      _rowIndex: item._rowIndex || undefined,
      nama: item.nama || undefined,
      sesiId: item.sesiId || undefined,
      pesertaId: item.pesertaId || undefined,
    };
    const res = await deleteAbsensi(payload);
    if (res && res.success) {
      if (ctx.mounted) {
        showToast('Data absensi berhasil dihapus', 'success');
        ctx.getModal('deleteConfirmModal')?.hide();
      }
      await AdminModule.loadAllData(true);
      if (ctx.mounted) refreshFromCache();
    } else {
      throw new Error((res && res.error) || 'Gagal menghapus di server');
    }
  } catch (err) {
    if (ctx.mounted) {
      showToast('Gagal: ' + (err?.message || 'Terjadi kesalahan'), 'error');
    }
  } finally {
    restore();
    ctx.saving = false;
    ctx.state.isProcessing = false;
    ctx.state.pendingDeleteId = null;
  }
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
    'ID Peserta',
    'Sesi',
    'ID Sesi',
    'Waktu Absen',
    'Drive TTD',
  ];
  const rows = data.map((item, i) => {
    const namaSesi = item.namaSesi || getNamaSesi(item.sesiId, ctx.state.sesiList);
    return [
      i + 1,
      item.nama || '',
      getLokasiPKD(item),
      item.pesertaId || '',
      namaSesi,
      item.sesiId || '',
      formatDateTimeID(item.timestamp),
      item.signatureDriveId || '',
    ];
  });

  const fileName = `data_absensi_${getLocalDateOnly(new Date())}.csv`;
  if (downloadCSV(rows, headers, fileName)) {
    showToast(`Berhasil mengekspor ${data.length} data`, 'success');
  } else {
    showToast('Gagal ekspor data', 'error');
  }
}

export default { mount, unmount };