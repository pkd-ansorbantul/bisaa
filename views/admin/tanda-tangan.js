// ============================================================
// VIEW: tanda-tangan.js — v49.1.0 FULL FIX EDITION
// ============================================================
// CHANGELOG v49.1.0 (dari v49.0.4):
//   🔥 FIX: AddQueue "notFound" — nama dibersihkan (cleanName) + kirim
//           alias field (peserta_nama, nama_lengkap, nama, nama_peserta, id)
//   🔥 FIX: AddQueue auto-retry 1x dengan nama mentah (raw) jika server
//           menjawab notFound / tidak ada yang masuk
//   🔥 FIX: Pesan error menampilkan daftar nama notFound dari server
//   🔥 FIX: groupApprovals — cocokkan peserta via ID lalu nama; approval
//           yatim (tanpa peserta) tidak lagi menggandakan baris (92 vs 90)
//   🔥 FIX: renderTable aman bila data belum siap; escape semua atribut
//   ✅ KEEP: semua fitur v49.0.4 (cache password, parser fleksibel,
//           verifikasi state aktual, QR role + sertifikat, delete TTD)
// ============================================================

import {
  callApi, showToast, escapeHtml, formatDateTimeID,
  addBulkToSignatureQueue, getSignatureQueue, removeFromSignatureQueue, clearSignatureQueue,
} from '../../js/core/api.js';
import { BASE_PATH } from '../../js/core/config.js';
import { AdminModule } from '../../js/modules/admin.js';
import {
  getEl, debounce, setBtnLoading, createViewContext,
  cleanupBootstrapArtifacts, SEARCH_DEBOUNCE,
} from '../../js/core/view-helpers.js';

// ============================================================
//   CONSTANTS
// ============================================================
const ROLE_LABELS = { ketua_pc: 'Ketua PC', sekretaris: 'Sekretaris', instruktur: 'Instruktur' };
const ROLE_ORDER = ['ketua_pc', 'sekretaris', 'instruktur'];
const ROLE_INPUT_MAP = { ketua_pc: 'passKetua', sekretaris: 'passSekretaris', instruktur: 'passInstruktur' };
const ROLE_STATUS_MAP = { ketua_pc: 'statusKetua', sekretaris: 'statusSekretaris', instruktur: 'statusInstruktur' };

const QUEUE_TIMEOUT_MS        = 45000;
const PASSWORD_TIMEOUT_MS     = 45000;
const QUEUE_MAX_RETRY         = 3;
const PESERTA_WAIT_MAX_RETRY  = 15;
const PASSWORD_MAX_RETRY      = 3;
const CERT_FETCH_TIMEOUT_MS   = 20000;

const ADD_QUEUE_BATCH_SIZE        = 10;
const ADD_QUEUE_BATCH_TIMEOUT_MS  = 20000;
const ADD_QUEUE_MIN_TIMEOUT_MS    = 40000;
const ADD_QUEUE_MAX_TIMEOUT_MS    = 200000;

const PW_CACHE_KEY = 'ttd_pw_status_v1';

// ============================================================
//   UTILITY HELPERS
// ============================================================
function withTimeout(promise, ms, label = 'API') {
  let timeoutId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(
      () => reject(new Error(`Timeout ${label} after ${ms}ms`)),
      ms
    );
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
}

function normalizeKey(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// 🔥 Bersihkan spasi ganda / spasi ujung / karakter tak terlihat
function cleanName(s) {
  return String(s || '')
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getPesertaLokasi(p) {
  return String((p && (p.lokasi_pkd || p.utusan || p.angkatan)) || '').trim();
}

function safeFileName(s) {
  return String(s || 'peserta').replace(/[^a-zA-Z0-9_\-\s]/g, '_').replace(/\s+/g, '_');
}

function copyTextToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard.writeText(text);
  }
  return new Promise((resolve, reject) => {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) resolve();
      else reject(new Error('Copy gagal'));
    } catch (e) {
      reject(e);
    }
  });
}

function readPwCache() {
  try {
    const raw = localStorage.getItem(PW_CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}

function writePwCache(obj) {
  try {
    localStorage.setItem(PW_CACHE_KEY, JSON.stringify(obj || {}));
  } catch (e) { /* ignore */ }
}

// ============================================================
//   RESPONSE PARSERS (AddQueue)
// ============================================================
function getNotFound(res) {
  if (!res || typeof res !== 'object') return [];
  const data = (res.data && typeof res.data === 'object') ? res.data : {};
  const nf = data.notFound || data.not_found || res.notFound || res.not_found;
  return Array.isArray(nf) ? nf.map(String) : [];
}

function extractAddResult(res) {
  const out = { added: 0, skipped: 0, failed: 0, aborted: false, reason: '', notFound: [] };
  if (!res || typeof res !== 'object') return out;

  const data = (res.data && typeof res.data === 'object') ? res.data : {};

  const pickNumber = (fields) => {
    for (const f of fields) {
      if (data[f] !== undefined && data[f] !== null && data[f] !== '') {
        const n = Number(data[f]);
        if (!isNaN(n)) return n;
      }
    }
    for (const f of fields) {
      if (res[f] !== undefined && res[f] !== null && res[f] !== '') {
        const n = Number(res[f]);
        if (!isNaN(n)) return n;
      }
    }
    return 0;
  };

  const pickBool = (fields) => {
    for (const f of fields) if (data[f] !== undefined) return !!data[f];
    for (const f of fields) if (res[f] !== undefined) return !!res[f];
    return false;
  };

  const pickString = (fields) => {
    for (const f of fields) {
      if (typeof data[f] === 'string' && data[f].length > 0) return data[f];
    }
    for (const f of fields) {
      if (typeof res[f] === 'string' && res[f].length > 0) return res[f];
    }
    return '';
  };

  out.added   = pickNumber(['added', 'queued', 'peserta_added', 'success_count', 'successCount',
                            'ok', 'count', 'done', 'processed', 'inserted', 'created', 'succeeded']);
  out.skipped = pickNumber(['skipped', 'duplicates', 'already_exists', 'alreadyExists',
                            'existing', 'skip', 'dupes', 'ignored']);
  out.failed  = pickNumber(['failed', 'errors_count', 'error_count', 'errorCount',
                            'fail', 'err', 'rejected']);
  out.aborted = pickBool(['aborted', 'budget_exceeded', 'timed_out', 'timeout',
                          'stopped', 'interrupted', 'partial']);
  out.reason  = pickString(['error', 'reason', 'message', 'detail', 'details',
                            'info', 'status', 'statusText', 'hint', 'warning', 'msg']);
  out.notFound = getNotFound(res);
  return out;
}

function extractHintFromResponse(res) {
  if (!res) return '';
  const data = (res.data && typeof res.data === 'object') ? res.data : {};

  // 🔥 notFound dari server
  const nf = getNotFound(res);
  if (nf.length) {
    return `${nf.length} peserta tidak ditemukan di server: ` +
           nf.slice(0, 3).join(', ') + (nf.length > 3 ? ', …' : '');
  }

  const strFields = ['error', 'reason', 'message', 'detail', 'details', 'info',
                     'status', 'statusText', 'hint', 'warning', 'msg'];
  for (const f of strFields) {
    if (typeof data[f] === 'string' && data[f].length > 0) return data[f];
    if (typeof res[f] === 'string' && res[f].length > 0) return res[f];
  }

  if (data.current !== undefined && data.limit !== undefined) {
    return `Queue ${data.current}/${data.limit}`;
  }
  if (data.queue_size !== undefined && data.max_size !== undefined) {
    return `Queue ${data.queue_size}/${data.max_size}`;
  }

  const diagFields = ['processed', 'total', 'attempted', 'current', 'limit', 'max', 'remaining'];
  const diag = {};
  diagFields.forEach(f => { if (data[f] !== undefined) diag[f] = data[f]; });
  if (Object.keys(diag).length > 0) return `Info: ${JSON.stringify(diag)}`;

  try {
    const keys = Object.keys(data);
    if (keys.length > 0) {
      const str = JSON.stringify(data);
      return `Data: ${str.length > 180 ? str.substring(0, 180) + '...' : str}`;
    }
  } catch (e) { /* ignore */ }

  return '';
}

// ============================================================
//   AUTO-INJECT DOM (MODAL & FILTER)
// ============================================================
const MODAL_QR_HTML = `
<div class="modal fade" id="qrModal" tabindex="-1" data-bs-backdrop="static" aria-labelledby="qrModalLabel" aria-hidden="true" data-dynamic="true">
  <div class="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
    <div class="modal-content border-0 shadow-lg">
      <div class="modal-header bg-info text-white border-0 rounded-top-4">
        <h5 class="modal-title" id="qrModalLabel">
          <i class="bi bi-qr-code me-2"></i>QR Tanda Tangan Digital — <span id="qrPesertaNama">—</span>
        </h5>
        <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Tutup"></button>
      </div>
      <div class="modal-body p-4">
        <div class="mb-3">
          <h6 class="fw-bold mb-1"><i class="bi bi-vector-pen text-primary me-2"></i>QR Verifikasi Tanda Tangan</h6>
          <p class="small text-muted mb-3">Setiap role memiliki QR sendiri. Scan QR untuk memverifikasi keaslian tanda tangan digital.</p>
        </div>
        <div class="row g-3 mb-4" id="qrRoleContainer"></div>

        <div id="qrSertifikatSection" style="display:none;">
          <hr class="my-4">
          <div class="alert alert-success small rounded-3 mb-3">
            <i class="bi bi-check-circle-fill me-1"></i>
            <strong>Tanda tangan lengkap!</strong> QR di bawah ini adalah <strong>QR verifikasi sertifikat</strong> yang digunakan sebagai TTD digital di sertifikat resmi.
          </div>
          <h6 class="fw-bold mb-3"><i class="bi bi-award-fill text-success me-2"></i>QR Verifikasi Sertifikat</h6>
          <div class="row g-3">
            <div class="col-md-6">
              <div class="border rounded-4 p-3 text-center bg-white h-100" style="border-color:#86efac !important;">
                <div id="qrSertifikatContainer" class="d-flex justify-content-center mb-3"></div>
                <div class="fw-semibold small mb-1">QR Verifikasi Sertifikat</div>
                <div class="text-muted" style="font-size:0.72rem;" id="qrSertifikatNomor">—</div>
                <div class="d-flex gap-2 justify-content-center mt-3 flex-wrap">
                  <button type="button" class="btn btn-sm btn-primary rounded-pill px-3" id="downloadQrSertifikatBtn">
                    <i class="bi bi-download me-1"></i>Download QR
                  </button>
                  <a href="#" target="_blank" rel="noopener" class="btn btn-sm btn-outline-secondary rounded-pill px-3" id="openQrSertifikatLink">
                    <i class="bi bi-box-arrow-up-right me-1"></i>Buka Link
                  </a>
                </div>
              </div>
            </div>
            <div class="col-md-6">
              <div class="border rounded-4 p-3 bg-white h-100">
                <div class="small text-muted mb-2 text-uppercase fw-bold" style="letter-spacing:0.04em;font-size:0.7rem;">Info Sertifikat</div>
                <div class="mb-2"><div class="small text-muted">Nama Peserta</div><div class="fw-semibold" id="qrSertNama">—</div></div>
                <div class="mb-2"><div class="small text-muted">Nomor Sertifikat</div><div class="fw-semibold"><code id="qrSertNomor">—</code></div></div>
                <div class="mb-2"><div class="small text-muted">Tanggal Terbit</div><div class="fw-semibold" id="qrSertTanggal">—</div></div>
                <div class="mb-0">
                  <div class="small text-muted">PDF Sertifikat</div>
                  <div class="fw-semibold">
                    <a href="#" target="_blank" rel="noopener" id="qrSertPdfLink" class="text-decoration-none d-none"><i class="bi bi-file-earmark-pdf me-1"></i>Buka PDF</a>
                    <span id="qrSertPdfEmpty" class="text-muted small">Belum digenerate</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div id="qrIncompleteSection" style="display:none;">
          <hr class="my-4">
          <div class="alert alert-warning small rounded-3 mb-0">
            <i class="bi bi-hourglass-split me-1"></i>
            <strong>TTD belum lengkap.</strong> QR verifikasi sertifikat akan muncul setelah <strong>Ketua PC + Sekretaris + Instruktur</strong> selesai menandatangani.
          </div>
        </div>
      </div>
      <div class="modal-footer border-0">
        <button type="button" class="btn btn-secondary rounded-pill px-4" data-bs-dismiss="modal">Tutup</button>
      </div>
    </div>
  </div>
</div>
`;

const MODAL_DELETE_HTML = `
<div class="modal fade" id="deleteConfirmModal" tabindex="-1" data-bs-backdrop="static" data-dynamic="true">
  <div class="modal-dialog modal-dialog-centered">
    <div class="modal-content border-0 shadow-lg">
      <div class="modal-header bg-danger text-white border-0 rounded-top-4">
        <h5 class="modal-title"><i class="bi bi-exclamation-triangle me-2"></i>Konfirmasi Hapus</h5>
        <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Tutup"></button>
      </div>
      <div class="modal-body p-4">
        <p>Apakah Anda yakin ingin menghapus <strong>seluruh tanda tangan digital</strong> untuk peserta:</p>
        <p class="fw-bold text-primary mb-0" id="deleteTargetName">—</p>
      </div>
      <div class="modal-footer border-0 justify-content-center pb-4">
        <button type="button" class="btn btn-secondary rounded-pill px-4" data-bs-dismiss="modal">Batal</button>
        <button type="button" class="btn btn-danger rounded-pill px-4" id="confirmDeleteBtn">Ya, Hapus Semua</button>
      </div>
    </div>
  </div>
</div>
`;

function ensureDOM() {
  if (!document.getElementById('qrModal')) {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = MODAL_QR_HTML.trim();
    document.body.appendChild(wrapper.firstElementChild);
  }

  if (!document.getElementById('deleteConfirmModal')) {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = MODAL_DELETE_HTML.trim();
    document.body.appendChild(wrapper.firstElementChild);
  }

  if (!document.getElementById('filterRekapPkd')) {
    const table = document.getElementById('signatureTable');
    if (table) {
      const cardBody = table.closest('.card-body');
      const headerRow = cardBody ? cardBody.querySelector('.d-flex.justify-content-between') : null;
      if (headerRow) {
        const rightControls = headerRow.querySelector('.d-flex.gap-2');
        const filterHtml = `<select class="form-select form-select-sm" id="filterRekapPkd" style="max-width:200px;"><option value="">Semua Lokasi PKD</option></select>`;
        if (rightControls) {
          rightControls.insertAdjacentHTML('afterbegin', filterHtml);
        } else {
          headerRow.insertAdjacentHTML('beforeend', `<div class="d-flex gap-2 flex-wrap">${filterHtml}</div>`);
        }
      }
    }
  }
}

// ============================================================
//   HELPER: PARSE & GROUP APPROVALS
// ============================================================
function parseApprovalRow(row, role) {
  const rawNama = String(row.nama || row.signer_name || '').trim();
  const rawDriveId = String(row.driveId || row.file_id || '').trim();
  const rawKegunaan = String(row.kegunaan || '').trim();
  const timestamp = row.timestamp || row.approved_at || '';

  if (rawNama.startsWith('data:image/')) {
    const parts = rawKegunaan.split(' | ');
    const signerName = parts.length > 1
      ? parts[parts.length - 1].trim()
      : (row.signer_name || ROLE_LABELS[role] || '');
    return { hasTtd: true, signerName, imgSrc: rawNama, driveId: '', timestamp };
  }

  const isDriveId = rawDriveId.length > 10 && !/^\d+$/.test(rawDriveId);
  return {
    hasTtd: isDriveId,
    signerName: rawNama,
    imgSrc: isDriveId ? `https://drive.google.com/thumbnail?id=${rawDriveId}&sz=w150` : '',
    driveId: isDriveId ? rawDriveId : '',
    timestamp,
  };
}

function emptyGroup(nama, id, lokasi) {
  return {
    peserta_nama: nama,
    peserta_id: String(id || ''),
    lokasi_pkd: lokasi || '—',
    ketua_pc_hasTtd: false, ketua_pc_nama: '', ketua_pc_imgSrc: '', ketua_pc_driveId: '', ketua_pc_timestamp: '',
    sekretaris_hasTtd: false, sekretaris_nama: '', sekretaris_imgSrc: '', sekretaris_driveId: '', sekretaris_timestamp: '',
    instruktur_hasTtd: false, instruktur_nama: '', instruktur_imgSrc: '', instruktur_driveId: '', instruktur_timestamp: '',
  };
}

function groupApprovals(rawList, pesertaList = []) {
  const map = {};
  const keyById = {};
  const hasPeserta = (pesertaList || []).length > 0;

  // 1) Basis: semua peserta aktif
  (pesertaList || []).forEach(p => {
    const status = String(p.status || '').toLowerCase().trim();
    if (status !== 'approved' && status !== 'active' && status !== '') return;
    const nama = cleanName(p.nama_lengkap);
    if (!nama) return;
    const key = normalizeKey(nama);
    if (!map[key]) map[key] = emptyGroup(nama, p.id, getPesertaLokasi(p));
    if (p.id !== undefined && p.id !== null && String(p.id).trim() !== '') {
      keyById[String(p.id).trim()] = key;
    }
  });

  // 2) Tempelkan approval
  let orphan = 0;
  (rawList || []).forEach(row => {
    let key = '';

    // cocokkan via ID dulu
    const pid = String(row.peserta_id || '').trim();
    if (pid && keyById[pid]) key = keyById[pid];

    // lalu via nama
    if (!key) {
      const nama = cleanName(row.peserta_nama || row.nama_peserta || '');
      if (nama) {
        const k = normalizeKey(nama);
        if (map[k]) key = k;
        else if (!hasPeserta) {
          // data peserta belum ada → buat baris sementara
          map[k] = emptyGroup(nama, pid, '—');
          key = k;
        }
      }
    }

    if (!key) { orphan++; return; }

    const role = String(row.role || '').toLowerCase().trim();
    if (!ROLE_ORDER.includes(role)) return;

    const parsed = parseApprovalRow(row, role);
    map[key][`${role}_hasTtd`] = parsed.hasTtd;
    map[key][`${role}_nama`] = parsed.signerName;
    map[key][`${role}_imgSrc`] = parsed.imgSrc;
    map[key][`${role}_driveId`] = parsed.driveId;
    map[key][`${role}_timestamp`] = parsed.timestamp;
  });

  if (orphan > 0) {
    console.warn(`[tanda-tangan] ${orphan} baris approval tidak cocok dengan peserta (diabaikan)`);
  }

  return Object.values(map);
}

function isCompleteTtd(g) {
  return !!(g && g.ketua_pc_hasTtd && g.sekretaris_hasTtd && g.instruktur_hasTtd);
}

function renderTTDColumn(hasTtd, nama, imgSrc, driveId, timestamp) {
  if (!hasTtd || !imgSrc) return '<span class="text-muted small">—</span>';
  const previewAttr = driveId
    ? `data-preview-ttd="${escapeHtml(driveId)}"`
    : `data-preview-base64="${escapeHtml(imgSrc)}"`;

  return `
    <div class="d-flex flex-column align-items-center">
      <img src="${escapeHtml(imgSrc)}" class="border rounded mb-1" style="max-height:40px;max-width:100px;object-fit:contain;background:#fff;padding:2px;cursor:zoom-in;" ${previewAttr} onerror="this.style.display='none'">
      <span class="small text-muted text-truncate" style="max-width:110px;">${escapeHtml(nama || '-')}</span>
      <span class="text-muted" style="font-size:0.65rem;">${timestamp ? formatDateTimeID(timestamp) : ''}</span>
    </div>`;
}

// ============================================================
//   CONTEXT
// ============================================================
const ctx = createViewContext(
  {
    grouped: [],
    searchQuery: '',
    rekapPkdFilter: '',
    deleteTarget: null,
    queueList: [],
    candidateList: [],
    selectedQueueCandidateIds: new Set(),
    qrRoleCanvases: {},
    qrSertifikatCanvas: null,
    retryCount: 0,
    pollingTimer: null,
    pesertaWaitTimer: null,
    pwRetryTimer: null,
    pesertaWaitRetryCount: 0,
    pwRetryCount: 0,
    isLoadingQueue: false,
    isLoadingPassword: false,
  },
  {
    watchTypes: ['all', 'ttd'],
    onDataChange: () => {
      if (ctx.mounted) {
        refreshFromCache();
        ctx.state.retryCount = 0;
        if (!ctx.saving && AdminModule.getPesertaList().length > 0) {
          loadSignatureQueue();
        }
      }
    },
  }
);

// ============================================================
//   MOUNT — NON-BLOCKING
// ============================================================
export async function mount() {
  if (ctx.mounted) return unmount;
  ctx.mounted = true;
  ctx.saving = false;

  ensureDOM();

  Object.assign(ctx.state, {
    grouped: [],
    searchQuery: '',
    rekapPkdFilter: '',
    deleteTarget: null,
    queueList: [],
    candidateList: [],
    selectedQueueCandidateIds: new Set(),
    qrRoleCanvases: {},
    qrSertifikatCanvas: null,
    retryCount: 0,
    pollingTimer: null,
    pesertaWaitTimer: null,
    pwRetryTimer: null,
    pesertaWaitRetryCount: 0,
    pwRetryCount: 0,
    isLoadingQueue: false,
    isLoadingPassword: false,
  });

  // Kartu halaman tanda tangan per role
  const signRow = getEl('signRoleCardsRow');
  if (signRow) {
    signRow.innerHTML = ROLE_ORDER.map((r, i) => {
      const colors = ['primary', 'warning', 'success'];
      const steps = ['Langkah 1 (Pertama)', 'Langkah 2', 'Langkah 3 (Terakhir)'];
      const pageUrl = `${BASE_PATH}sign_${r}.html`;
      return `
      <div class="col-md-4">
        <div class="border rounded-4 p-3 h-100 bg-white d-flex flex-column justify-content-between">
          <div class="d-flex justify-content-between align-items-center mb-3">
            <span class="badge bg-${colors[i]} ${i === 1 ? 'text-dark' : ''}">${steps[i]}</span>
            <span class="fw-semibold small text-dark">${ROLE_LABELS[r]}</span>
          </div>
          <div class="d-flex gap-2">
            <a href="${escapeHtml(pageUrl)}" target="_blank" rel="noopener" class="btn btn-${colors[i]} ${i === 1 ? 'text-dark' : ''} flex-grow-1 rounded-pill btn-sm">
              <i class="bi bi-box-arrow-up-right me-1"></i> Buka Halaman
            </a>
            <button type="button" class="btn btn-outline-secondary rounded-pill btn-sm px-3" data-copy-role="${r}" title="Salin Link">
              <i class="bi bi-clipboard"></i>
            </button>
          </div>
        </div>
      </div>`;
    }).join('');
  }

  applyPasswordCache();
  refreshFromCache();
  bindEvents();

  try {
    await ctx.subscribeToData();
  } catch (e) {
    console.warn('[tanda-tangan] subscribeToData error:', e);
  }

  // Jangan await — jalan di background
  initData().catch(err => {
    console.warn('[tanda-tangan] initData error:', err);
  });

  return unmount;
}

// ============================================================
//   INIT DATA — SERIALIZED, NON-BLOCKING
// ============================================================
async function initData() {
  if (!AdminModule.hasData() && !AdminModule.getState().isLoading) {
    console.log('[tanda-tangan] initData: trigger loadAllData()');
    AdminModule.loadAllData().catch(e => {
      console.warn('[tanda-tangan] loadAllData error:', e);
    });
  }

  console.log('[tanda-tangan] initData: waiting for AdminModule data...');
  const ready = await AdminModule.ensureDataReady(90000);
  console.log(`[tanda-tangan] initData: data ready=${ready}`);

  if (!ctx.mounted) return;

  refreshFromCache();

  // Serial: queue dulu, baru password (hindari LockService Apps Script)
  try {
    await loadSignatureQueue(true);
  } catch (e) {
    console.warn('[tanda-tangan] loadSignatureQueue error:', e);
  }

  if (!ctx.mounted) return;

  loadPasswordStatus().catch(e => {
    console.warn('[tanda-tangan] loadPasswordStatus error:', e);
  });
}

// ============================================================
//   UNMOUNT
// ============================================================
export function unmount() {
  if (!ctx.mounted) return;
  ctx.mounted = false;
  ctx.saving = false;

  ['pollingTimer', 'pesertaWaitTimer', 'pwRetryTimer'].forEach(key => {
    if (ctx.state[key]) {
      clearTimeout(ctx.state[key]);
      ctx.state[key] = null;
    }
  });

  ctx.cleanup();
  cleanupBootstrapArtifacts();

  const qrM = document.getElementById('qrModal');
  if (qrM && qrM.getAttribute('data-dynamic') === 'true') qrM.remove();
  const delM = document.getElementById('deleteConfirmModal');
  if (delM && delM.getAttribute('data-dynamic') === 'true') delM.remove();

  document.querySelectorAll('.modal-backdrop').forEach(el => el.remove());
  document.body.classList.remove('modal-open');
}

// ============================================================
//   REFRESH FROM CACHE
// ============================================================
function refreshFromCache() {
  const state = AdminModule.getState();
  const pesertaList = AdminModule.getPesertaList() || [];
  const rawApprovals = AdminModule.getDigitalApprovals() || [];

  console.log(
    `[tanda-tangan] refreshFromCache: peserta=${pesertaList.length}, ` +
    `rawApprovals=${rawApprovals.length}, isLoading=${state.isLoading}`
  );

  if (pesertaList.length === 0 && state.isLoading) {
    const table = getEl('signatureTable');
    const tbody = table?.querySelector('tbody');
    if (tbody) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" class="text-center py-5 text-muted">
            <div class="spinner-border spinner-border-sm me-2" role="status"></div>
            Memuat data peserta...
          </td>
        </tr>`;
    }
    if (getEl('ttdParticipantCount')) getEl('ttdParticipantCount').textContent = '…';
    return;
  }

  ctx.state.grouped = groupApprovals(rawApprovals, pesertaList);
  console.log(`[tanda-tangan] grouped=${ctx.state.grouped.length}`);

  populateRekapPkdFilter(ctx.state.grouped);
  renderTable();
}

// ============================================================
//   FILTER REKAP PKD
// ============================================================
function populateRekapPkdFilter(grouped) {
  const selectEl = getEl('filterRekapPkd');
  if (!selectEl) return;

  const lokasiSet = new Set();
  grouped.forEach(g => {
    if (g.lokasi_pkd && g.lokasi_pkd !== '—') lokasiSet.add(g.lokasi_pkd);
  });

  const currentVal = selectEl.value;
  selectEl.innerHTML = '<option value="">Semua Lokasi PKD</option>' +
    Array.from(lokasiSet).sort().map(loc =>
      `<option value="${escapeHtml(loc)}">${escapeHtml(loc)}</option>`
    ).join('');

  if (lokasiSet.has(currentVal)) selectEl.value = currentVal;
  else {
    selectEl.value = '';
    ctx.state.rekapPkdFilter = '';
  }
}

// ============================================================
//   EVENT BINDING
// ============================================================
function bindEvents() {
  ctx.on(getEl('searchInput'), 'input', debounce(e => {
    ctx.state.searchQuery = e.target.value;
    renderTable();
  }, SEARCH_DEBOUNCE));

  ctx.on(getEl('filterRekapPkd'), 'change', e => {
    ctx.state.rekapPkdFilter = e.target.value;
    renderTable();
  });

  ctx.on(getEl('refreshBtn'), 'click', handleRefresh);

  ctx.on(getEl('adminClearQueueBtn'), 'click', handleClearQueue);
  ctx.on(getEl('adminSelectAllCandidatesBtn'), 'click', handleSelectAllCandidates);
  ctx.on(getEl('adminRefreshQueueBtn'), 'click', e => {
    const restore = setBtnLoading(e.currentTarget, true);
    ctx.state.retryCount = 0;
    ctx.state.pesertaWaitRetryCount = 0;
    loadSignatureQueue(true).finally(restore);
  });
  ctx.on(getEl('adminAddSelectedToQueueBtn'), 'click', handleAddSelectedToQueue);

  ctx.on(getEl('adminQueueSearchInput'), 'input', debounce(e => {
    renderAdminCandidateList(e.target.value.toLowerCase());
  }, SEARCH_DEBOUNCE));

  ctx.on(getEl('adminQueueLokasiFilter'), 'change', e => {
    const val = e.target.value;
    const selectBtn = getEl('adminSelectByLokasiBtn');
    if (selectBtn) selectBtn.disabled = !val;
    renderAdminCandidateList(getEl('adminQueueSearchInput')?.value.toLowerCase() || '');
  });

  ctx.on(getEl('adminSelectByLokasiBtn'), 'click', () => {
    const lokasi = getEl('adminQueueLokasiFilter')?.value;
    if (!lokasi) return;
    let count = 0;
    ctx.state.candidateList.forEach(p => {
      if (getPesertaLokasi(p).toLowerCase() === lokasi.toLowerCase()) {
        ctx.state.selectedQueueCandidateIds.add(String(p.id));
        count++;
      }
    });
    renderAdminCandidateList(getEl('adminQueueSearchInput')?.value.toLowerCase() || '');
    showToast(`${count} peserta dari ${lokasi} dipilih`, 'success');
  });

  ctx.on(getEl('adminCandidateList'), 'change', e => {
    const cb = e.target.closest('.queue-candidate-checkbox');
    if (!cb) return;
    if (cb.checked) ctx.state.selectedQueueCandidateIds.add(String(cb.dataset.id));
    else ctx.state.selectedQueueCandidateIds.delete(String(cb.dataset.id));
    updateAdminSelectedCount();
  });

  ctx.on(getEl('adminQueueList'), 'click', async e => {
    const btn = e.target.closest('[data-remove-queue]');
    if (!btn) return;
    const nama = btn.dataset.removeQueue;
    if (!confirm(`Hapus "${nama}" dari queue?`)) return;
    btn.disabled = true;

    const isStillInQueue = () => ctx.state.queueList.some(
      q => normalizeKey(q.peserta_nama) === normalizeKey(nama)
    );

    try {
      await withTimeout(removeFromSignatureQueue(nama), QUEUE_TIMEOUT_MS, 'RemoveQueue');
      await loadSignatureQueue(true);
      if (!isStillInQueue()) {
        showToast(`"${nama}" dihapus dari queue`, 'success');
      } else {
        showToast(`⚠️ "${nama}" masih ada di queue (server menolak)`, 'warning');
      }
      ctx.state.retryCount = 0;
    } catch (err) {
      console.warn('[RemoveQueue] error:', err);
      try {
        await loadSignatureQueue(true);
        if (!isStillInQueue()) {
          showToast(`"${nama}" dihapus (meski timeout)`, 'warning');
        } else {
          showToast(`❌ ${err.message}`, 'error');
        }
      } catch (e2) {
        showToast(`❌ ${err.message}`, 'error');
      }
    } finally {
      btn.disabled = false;
    }
  });

  ctx.on(getEl('signRoleCardsRow'), 'click', e => {
    const btn = e.target.closest('[data-copy-role]');
    if (!btn) return;
    const url = `${window.location.origin}${BASE_PATH}sign_${btn.dataset.copyRole}.html`;
    copyTextToClipboard(url).then(() => {
      showToast(`Link ${ROLE_LABELS[btn.dataset.copyRole] || ''} disalin`, 'success');
    }).catch(() => {
      showToast('Gagal menyalin link', 'warning');
    });
  });

  ctx.on(getEl('downloadQrSertifikatBtn'), 'click', downloadQRSertifikat);
  ctx.on(getEl('confirmDeleteBtn'), 'click', executeDelete);

  ROLE_ORDER.forEach(role => {
    const inputEl = getEl(ROLE_INPUT_MAP[role]);
    ctx.on(inputEl, 'keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const saveBtn = document.querySelector(`[data-save-role="${role}"]`);
        if (saveBtn) savePassword(role, saveBtn);
      }
    });

    const statusEl = getEl(ROLE_STATUS_MAP[role]);
    if (statusEl) {
      statusEl.style.cursor = 'pointer';
      statusEl.title = 'Klik untuk cek ulang status password';
      ctx.on(statusEl, 'click', () => {
        ctx.state.pwRetryCount = 0;
        loadPasswordStatus(true);
      });
    }
  });

  ctx.on(document, 'click', e => {
    const actionBtn = e.target.closest('[data-action]');
    if (actionBtn) {
      e.preventDefault();
      const action = actionBtn.dataset.action;
      const nama = actionBtn.dataset.nama;
      if (action === 'qr') showQRGroup(nama);
      else if (action === 'delete') confirmDelete(nama);
      return;
    }

    const imgDrive = e.target.closest('[data-preview-ttd]');
    if (imgDrive) {
      window.open(`https://drive.google.com/file/d/${imgDrive.dataset.previewTtd}/view`, '_blank', 'noopener');
      return;
    }

    const imgBase64 = e.target.closest('[data-preview-base64]');
    if (imgBase64) {
      const win = window.open('', '_blank');
      if (win) {
        const safeSrc = String(imgBase64.dataset.previewBase64 || '').replace(/"/g, '&quot;');
        win.document.write(`<html><head><title>Preview TTD</title></head><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#f8fafc;"><img src="${safeSrc}" style="max-width:90%;max-height:90vh;border:1px solid #cbd5e1;background:#fff;padding:16px;border-radius:12px;"></body></html>`);
        win.document.close();
      }
      return;
    }

    const toggleBtn = e.target.closest('[data-toggle-pass]');
    if (toggleBtn) {
      const input = getEl(toggleBtn.dataset.togglePass);
      if (input) {
        input.type = input.type === 'password' ? 'text' : 'password';
        const icon = toggleBtn.querySelector('i');
        if (icon) icon.className = input.type === 'password' ? 'bi bi-eye' : 'bi bi-eye-slash';
      }
      return;
    }

    const saveBtn = e.target.closest('[data-save-role]');
    if (saveBtn) {
      savePassword(saveBtn.dataset.saveRole, saveBtn);
      return;
    }

    const dismissBtn = e.target.closest('[data-bs-dismiss="modal"]');
    if (dismissBtn && (typeof bootstrap === 'undefined' || !bootstrap.Modal)) {
      const modalEl = dismissBtn.closest('.modal');
      if (modalEl) hideModalSafe(modalEl);
    }
  });
}

// ============================================================
//   LOAD SIGNATURE QUEUE — parser fleksibel
// ============================================================
async function loadSignatureQueue(force = false) {
  const el = getEl('adminCandidateList');
  if (!el) return;

  if (ctx.saving && !force) {
    console.log('[Queue] Skip load — saving in progress');
    return;
  }

  if (ctx.state.isLoadingQueue && !force) return;
  ctx.state.isLoadingQueue = true;

  if (ctx.state.pollingTimer) {
    clearTimeout(ctx.state.pollingTimer);
    ctx.state.pollingTimer = null;
  }

  if (ctx.state.queueList.length === 0 && ctx.state.candidateList.length === 0) {
    el.innerHTML = '<div class="col-12 text-center py-3 text-muted fw-bold"><i class="bi bi-hourglass-split me-2"></i>Memuat antrean dari server...</div>';
  }

  let queueData = null;
  let apiError = null;

  try {
    const res = await withTimeout(getSignatureQueue(), QUEUE_TIMEOUT_MS, 'SignatureQueue');
    if (Array.isArray(res)) {
      queueData = res;
    } else if (res && typeof res === 'object') {
      if (Array.isArray(res.data)) queueData = res.data;
      else if (res.data && typeof res.data === 'object') {
        if (Array.isArray(res.data.queue)) queueData = res.data.queue;
        else if (Array.isArray(res.data.items)) queueData = res.data.items;
        else if (Array.isArray(res.data.list)) queueData = res.data.list;
        else if (Array.isArray(res.data.data)) queueData = res.data.data;
      } else if (Array.isArray(res.queue)) queueData = res.queue;
      else if (Array.isArray(res.items)) queueData = res.items;

      if (queueData === null && res.success === true) queueData = [];
      if (queueData === null && res.error) apiError = res.error;
    }
  } catch (e) {
    apiError = e.message || 'Timeout';
    console.warn('[TandaTanganView] API Antrean gagal:', apiError);
  } finally {
    ctx.state.isLoadingQueue = false;
  }

  if (!ctx.mounted) return;

  if (queueData === null) {
    if (ctx.state.retryCount < QUEUE_MAX_RETRY) {
      ctx.state.retryCount++;
      el.innerHTML = `<div class="col-12 text-center py-3 text-warning fw-bold"><i class="bi bi-arrow-repeat me-2"></i>Gagal memuat antrean (${ctx.state.retryCount}/${QUEUE_MAX_RETRY}). Mencoba lagi...</div>`;
      ctx.state.pollingTimer = setTimeout(() => {
        if (ctx.mounted) loadSignatureQueue(true);
      }, 1500);
      return;
    }

    el.innerHTML = `
      <div class="col-12 text-center py-4 text-danger">
        <i class="bi bi-exclamation-triangle fs-3 d-block mb-2"></i>
        <div class="fw-bold">Gagal memuat antrean</div>
        <div class="small text-muted mb-2">${escapeHtml(apiError || 'Server tidak merespons')}</div>
        <button type="button" class="btn btn-sm btn-outline-primary rounded-pill" id="retryQueueInlineBtn">
          <i class="bi bi-arrow-clockwise me-1"></i>Coba Lagi
        </button>
      </div>`;
    getEl('retryQueueInlineBtn')?.addEventListener('click', () => {
      ctx.state.retryCount = 0;
      loadSignatureQueue(true);
    }, { once: true });

    if (getEl('adminQueueList')) {
      getEl('adminQueueList').innerHTML = '<div class="alert alert-warning small mb-0"><i class="bi bi-exclamation-triangle me-1"></i>Gagal memuat antrean. Klik "Segarkan Antrean".</div>';
    }
    return;
  }

  ctx.state.retryCount = 0;
  ctx.state.queueList = queueData;

  const queueSet = new Set(queueData.map(q => normalizeKey(q.peserta_nama)));
  const peserta = AdminModule.getPesertaList() || [];

  if (peserta.length === 0) {
    el.innerHTML = `
      <div class="col-12 text-center text-muted py-3">
        <div class="spinner-border spinner-border-sm me-2" role="status"></div>
        Menunggu data peserta...
      </div>`;

    ctx.state.pesertaWaitRetryCount = (ctx.state.pesertaWaitRetryCount || 0) + 1;

    if (ctx.state.pesertaWaitRetryCount <= PESERTA_WAIT_MAX_RETRY) {
      ctx.state.pesertaWaitTimer = setTimeout(() => {
        if (ctx.mounted && !ctx.saving) loadSignatureQueue(true);
      }, 2000);
    } else {
      el.innerHTML = `
        <div class="col-12 text-center text-danger py-3">
          <i class="bi bi-exclamation-triangle fs-4 d-block mb-2"></i>
          <div class="fw-bold">Data peserta belum tersedia</div>
          <div class="small text-muted mb-2">Klik "Segarkan Antrean" untuk mencoba lagi</div>
        </div>`;
    }
    return;
  }

  ctx.state.pesertaWaitRetryCount = 0;

  const candidates = peserta.filter(p => {
    const st = String(p.status || '').toLowerCase().trim();
    if (st !== 'approved' && st !== 'active' && st !== '') return false;
    return !queueSet.has(normalizeKey(p.nama_lengkap));
  });

  const validCandidateIds = new Set(candidates.map(p => String(p.id)));
  Array.from(ctx.state.selectedQueueCandidateIds).forEach(id => {
    if (!validCandidateIds.has(id)) ctx.state.selectedQueueCandidateIds.delete(id);
  });

  ctx.state.candidateList = candidates;

  populateAdminLokasiFilter(candidates);
  renderAdminCandidateList(getEl('adminQueueSearchInput')?.value.toLowerCase() || '');
  renderAdminQueueList();
  updateAdminQueueCount();
  updateAdminSelectedCount();
}

function getFilteredCandidates(searchQuery = '') {
  const lokasiFilter = (getEl('adminQueueLokasiFilter')?.value || '').toLowerCase();
  let candidates = ctx.state.candidateList;
  if (lokasiFilter) {
    candidates = candidates.filter(p => getPesertaLokasi(p).toLowerCase() === lokasiFilter);
  }
  if (searchQuery) {
    candidates = candidates.filter(p =>
      String(p.nama_lengkap || '').toLowerCase().includes(searchQuery)
    );
  }
  return candidates;
}

function populateAdminLokasiFilter(candidates) {
  const selectEl = getEl('adminQueueLokasiFilter');
  if (!selectEl) return;

  const lokasiSet = new Set();
  candidates.forEach(p => {
    const loc = getPesertaLokasi(p);
    if (loc) lokasiSet.add(loc);
  });

  const currentVal = selectEl.value;
  selectEl.innerHTML = '<option value="">Semua Lokasi PKD</option>' +
    Array.from(lokasiSet).sort().map(loc =>
      `<option value="${escapeHtml(loc)}">${escapeHtml(loc)}</option>`
    ).join('');

  if (lokasiSet.has(currentVal)) selectEl.value = currentVal;

  const btn = getEl('adminSelectByLokasiBtn');
  if (btn) btn.disabled = !selectEl.value;
}

function renderAdminQueueList() {
  const el = getEl('adminQueueList');
  if (!el) return;

  if (ctx.state.queueList.length === 0) {
    el.innerHTML = `<div class="alert alert-info small mb-0"><i class="bi bi-inbox me-1"></i>Belum ada peserta di queue.</div>`;
    return;
  }

  el.innerHTML = `<div class="d-flex flex-wrap gap-2">` + ctx.state.queueList.map(q => `
    <span class="badge bg-primary-subtle text-primary p-2 d-inline-flex align-items-center" style="font-size:0.75rem;">
      ${escapeHtml(q.peserta_nama)}
      <button type="button" class="btn-close ms-2" style="font-size:0.5rem;" data-remove-queue="${escapeHtml(q.peserta_nama)}" aria-label="Hapus"></button>
    </span>`).join('') + `</div>`;
}

function renderAdminCandidateList(searchQuery = '') {
  const el = getEl('adminCandidateList');
  const countEl = getEl('adminCandidateCount');
  if (!el) return;

  const candidates = getFilteredCandidates(searchQuery);
  if (countEl) countEl.textContent = candidates.length;

  if (ctx.state.candidateList.length === 0) {
    el.innerHTML = `<div class="col-12 text-center text-muted py-3"><i class="bi bi-check-circle-fill text-success me-2"></i>Semua peserta sudah ada di antrean atau TTD lengkap.</div>`;
    updateAdminSelectedCount();
    return;
  }

  if (candidates.length === 0) {
    el.innerHTML = `<div class="col-12"><div class="alert alert-secondary small mb-0"><i class="bi bi-search me-1"></i>Tidak ada kandidat tersedia pada filter ini.</div></div>`;
    updateAdminSelectedCount();
    return;
  }

  el.innerHTML = candidates.map(p => `
    <div class="col-md-6 col-lg-4">
      <label class="d-flex align-items-center gap-2 p-2 border rounded bg-light" style="cursor:pointer;">
        <input type="checkbox" class="form-check-input queue-candidate-checkbox" value="${escapeHtml(p.nama_lengkap)}" data-id="${escapeHtml(String(p.id))}" ${ctx.state.selectedQueueCandidateIds.has(String(p.id)) ? 'checked' : ''}>
        <div style="min-width:0;flex:1;">
          <div class="fw-semibold small text-truncate">${escapeHtml(p.nama_lengkap)}</div>
          <div class="text-muted text-truncate" style="font-size:0.7rem;">${escapeHtml(getPesertaLokasi(p) || '-')}</div>
        </div>
      </label>
    </div>`).join('');

  updateAdminSelectedCount();
}

function updateAdminQueueCount() {
  const countEl = getEl('adminQueueCount');
  const clearBtn = getEl('adminClearQueueBtn');
  if (countEl) countEl.textContent = `${ctx.state.queueList.length} di queue`;
  if (clearBtn) clearBtn.disabled = ctx.state.queueList.length === 0;
}

function updateAdminSelectedCount() {
  const badge = getEl('adminSelectedCountBadge');
  const addBtn = getEl('adminAddSelectedToQueueBtn');
  const count = ctx.state.selectedQueueCandidateIds.size;
  if (badge) badge.textContent = count;
  if (addBtn) addBtn.disabled = count === 0;
}

// ============================================================
//   HANDLER: ADD SELECTED TO QUEUE — v49.1.0
//   - nama dibersihkan + alias field
//   - auto-retry 1x dengan nama mentah bila notFound
//   - verifikasi state aktual
// ============================================================
function buildQueueItem(p, useRaw) {
  const raw = String(p.nama_lengkap || '');
  const nama = useRaw ? raw : cleanName(raw);
  const id = String(p.id).trim();
  return {
    peserta_nama: nama,
    nama_lengkap: nama,
    nama_peserta: nama,
    nama,
    peserta_id: id,
    id,
    selected_by: 'admin',
    notes: '',
  };
}

async function runAddBulk(items, btnEl) {
  const batchCount = Math.ceil(items.length / ADD_QUEUE_BATCH_SIZE);
  const dynamicTimeout = Math.min(
    ADD_QUEUE_MAX_TIMEOUT_MS,
    Math.max(ADD_QUEUE_MIN_TIMEOUT_MS, batchCount * ADD_QUEUE_BATCH_TIMEOUT_MS + 30000)
  );
  console.log(`[AddQueue] kirim ${items.length} item → ${batchCount} batch, timeout=${dynamicTimeout}ms`);

  const showProgress = (done, total) => {
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    btnEl.innerHTML = `<span class="spinner-border spinner-border-sm me-1"></span>${done}/${total} (${pct}%)`;
  };

  return withTimeout(
    addBulkToSignatureQueue(items, 'admin', (progress) => {
      if (progress) showProgress(progress.done, progress.total);
    }),
    dynamicTimeout,
    'AddBulkToSignatureQueue'
  );
}

async function handleAddSelectedToQueue(e) {
  if (ctx.saving) return;

  const selectionSnapshot = new Set(ctx.state.selectedQueueCandidateIds);

  const selectedPeserta = Array.from(selectionSnapshot)
    .map(id => ctx.state.candidateList.find(x => String(x.id) === String(id)))
    .filter(Boolean);

  if (!selectedPeserta.length) {
    showToast('Pilih minimal 1 peserta', 'warning');
    return;
  }

  const selectedNames = selectedPeserta.map(p => cleanName(p.nama_lengkap));

  const queueSizeBefore = ctx.state.queueList.length;
  const queueSetBefore = new Set(ctx.state.queueList.map(q => normalizeKey(q.peserta_nama)));

  const genuinelyNew = selectedNames.filter(n => !queueSetBefore.has(normalizeKey(n)));
  if (genuinelyNew.length === 0) {
    showToast('Semua peserta yang dipilih sudah ada di antrean', 'warning');
    ctx.state.selectedQueueCandidateIds.clear();
    renderAdminCandidateList();
    updateAdminSelectedCount();
    return;
  }

  ctx.saving = true;
  const btnEl = e.currentTarget;
  const originalHtml = btnEl.innerHTML;
  const restore = setBtnLoading(btnEl, true);

  console.log('[AddQueue] ═══════════════════════════════════');
  console.log(`[AddQueue] START: ${selectedPeserta.length} item, queue BEFORE: ${queueSizeBefore}`);

  const computeState = () => {
    const after = new Set(ctx.state.queueList.map(q => normalizeKey(q.peserta_nama)));
    return {
      added: selectedNames.filter(n => after.has(normalizeKey(n))),
      notAdded: selectedNames.filter(n => !after.has(normalizeKey(n))),
    };
  };

  try {
    // ---- Percobaan 1: nama dibersihkan ----
    let res = await runAddBulk(selectedPeserta.map(p => buildQueueItem(p, false)), btnEl);
    console.log('[AddQueue] Response #1:', res);

    await loadSignatureQueue(true);
    let { added, notAdded } = computeState();

    // ---- Percobaan 2: nama mentah (untuk yang gagal & notFound) ----
    const nf1 = getNotFound(res);
    if (notAdded.length > 0 && (nf1.length > 0 || added.length === 0)) {
      console.warn('[AddQueue] Retry dengan nama mentah untuk', notAdded.length, 'peserta');
      const retryPeserta = selectedPeserta.filter(p => notAdded.includes(cleanName(p.nama_lengkap)));
      if (retryPeserta.length) {
        try {
          const res2 = await runAddBulk(retryPeserta.map(p => buildQueueItem(p, true)), btnEl);
          console.log('[AddQueue] Response #2:', res2);
          // gabungkan notFound dari percobaan terakhir untuk pesan
          res = res2;
        } catch (retryErr) {
          console.warn('[AddQueue] Retry error:', retryErr);
        }
        await loadSignatureQueue(true);
        ({ added, notAdded } = computeState());
      }
    }

    const parsed = extractAddResult(res);
    const addedCount = added.length;
    const notAddedCount = notAdded.length;

    console.log('[AddQueue] VERIFY STATE:', {
      queueSizeBefore,
      queueSizeAfter: ctx.state.queueList.length,
      addedCount,
      notAddedCount,
      notAddedNames: notAdded,
      parsed,
    });

    if (addedCount > 0 && notAddedCount === 0) {
      ctx.state.selectedQueueCandidateIds.clear();
      const mismatchHint = res?.success === false ? ' (server melaporkan gagal tapi data masuk)' : '';
      showToast(
        `✅ ${addedCount} peserta berhasil ditambahkan${mismatchHint}`,
        res?.success === false ? 'warning' : 'success'
      );
      ctx.state.retryCount = 0;

    } else if (addedCount > 0 && notAddedCount > 0) {
      // sisakan hanya yang gagal sebagai pilihan
      const failedIds = new Set(
        selectedPeserta
          .filter(p => notAdded.includes(cleanName(p.nama_lengkap)))
          .map(p => String(p.id))
      );
      ctx.state.selectedQueueCandidateIds = failedIds;
      renderAdminCandidateList();
      updateAdminSelectedCount();

      let msg = `⚠️ ${addedCount} ditambahkan, ${notAddedCount} gagal`;
      if (parsed.aborted) msg += ' (dihentikan: budget)';
      const hint = extractHintFromResponse(res);
      if (hint) msg += ` — ${hint}`;
      showToast(msg, 'warning');
      ctx.state.retryCount = 0;

    } else {
      const errHint = extractHintFromResponse(res);
      const errMsg = errHint
        || 'Server tidak mengembalikan detail. Kemungkinan: quota Apps Script habis, LockService conflict, atau request ditolak.';

      showToast(`❌ Tidak ada peserta ditambahkan. ${errMsg}`, 'error');
      console.error('[AddQueue] ❌ TRUE FAILURE:', { response: res, parsed, errHint });

      ctx.state.selectedQueueCandidateIds = selectionSnapshot;
      renderAdminCandidateList();
      updateAdminSelectedCount();
      ctx.state.retryCount = 0;
    }

  } catch (err) {
    console.error('[AddQueue] ❌ Exception:', err);

    let verified = false;
    let actuallyAdded = [];
    try {
      await loadSignatureQueue(true);
      actuallyAdded = computeState().added;
      verified = true;
    } catch (verifyErr) {
      console.warn('[AddQueue] Verify failed:', verifyErr);
    }

    if (verified && actuallyAdded.length > 0 && actuallyAdded.length === selectedNames.length) {
      ctx.state.selectedQueueCandidateIds.clear();
      showToast(`⚠️ Timeout, tapi semua ${actuallyAdded.length} berhasil masuk`, 'success');
    } else if (verified && actuallyAdded.length > 0) {
      ctx.state.selectedQueueCandidateIds.clear();
      showToast(`⚠️ Timeout, ${actuallyAdded.length}/${selectedNames.length} berhasil masuk`, 'warning');
    } else {
      showToast(`❌ ${err.message || 'Timeout'} — tidak ada yang berhasil`, 'error');
      ctx.state.selectedQueueCandidateIds = selectionSnapshot;
      renderAdminCandidateList();
      updateAdminSelectedCount();
    }
    ctx.state.retryCount = 0;

  } finally {
    ctx.saving = false;
    btnEl.innerHTML = originalHtml;
    restore();
    updateAdminSelectedCount();
    console.log('[AddQueue] ═══════════════════════════════════');
  }
}

// ============================================================
//   HANDLER: CLEAR QUEUE — verifikasi state
// ============================================================
async function handleClearQueue(e) {
  if (ctx.saving || !ctx.state.queueList.length) return;
  if (!confirm(`Kosongkan seluruh antrian (${ctx.state.queueList.length} peserta)?`)) return;

  ctx.saving = true;
  const restore = setBtnLoading(e.currentTarget, true);

  try {
    await withTimeout(clearSignatureQueue(), QUEUE_TIMEOUT_MS, 'ClearQueue');
    await loadSignatureQueue(true);
    if (ctx.state.queueList.length === 0) {
      showToast('✅ Antrean berhasil dikosongkan', 'success');
    } else {
      showToast(`⚠️ Antrean masih berisi ${ctx.state.queueList.length} peserta`, 'warning');
    }
    ctx.state.retryCount = 0;
  } catch (err) {
    console.error('[ClearQueue] Error:', err);
    try {
      await loadSignatureQueue(true);
      if (ctx.state.queueList.length === 0) {
        showToast('✅ Antrean kosong (meski timeout)', 'warning');
      } else {
        showToast(`❌ ${err.message || 'Timeout'}`, 'error');
      }
    } catch (e2) {
      showToast(`❌ ${err.message || 'Timeout'}`, 'error');
    }
  } finally {
    ctx.saving = false;
    restore();
  }
}

// ============================================================
//   HANDLER: SELECT ALL CANDIDATES
// ============================================================
function handleSelectAllCandidates() {
  const searchQuery = getEl('adminQueueSearchInput')?.value.toLowerCase() || '';
  const visibleCandidates = getFilteredCandidates(searchQuery);

  if (visibleCandidates.length === 0) {
    showToast('Tidak ada kandidat untuk dipilih', 'warning');
    return;
  }

  const allVisibleSelected = visibleCandidates.every(p =>
    ctx.state.selectedQueueCandidateIds.has(String(p.id))
  );

  if (allVisibleSelected) {
    visibleCandidates.forEach(p => ctx.state.selectedQueueCandidateIds.delete(String(p.id)));
    showToast('Pilihan pada daftar ini dihapus', 'info');
  } else {
    visibleCandidates.forEach(p => ctx.state.selectedQueueCandidateIds.add(String(p.id)));
    showToast(`${visibleCandidates.length} peserta dipilih`, 'success');
  }

  renderAdminCandidateList(searchQuery);
}

// ============================================================
//   RENDER TABLE REKAP
// ============================================================
function renderTable() {
  const table = getEl('signatureTable');
  if (!table) return;

  try {
    let tbody = table.querySelector('tbody');
    if (!tbody) {
      tbody = document.createElement('tbody');
      table.appendChild(tbody);
    }

    let arr = ctx.state.grouped.slice();

    if (ctx.state.searchQuery) {
      const q = ctx.state.searchQuery.toLowerCase();
      arr = arr.filter(g =>
        String(g.peserta_nama).toLowerCase().includes(q) ||
        String(g.lokasi_pkd || '').toLowerCase().includes(q)
      );
    }

    if (ctx.state.rekapPkdFilter) {
      arr = arr.filter(g => g.lokasi_pkd === ctx.state.rekapPkdFilter);
    }

    arr.sort((a, b) => String(a.peserta_nama).localeCompare(String(b.peserta_nama)));

    if (arr.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-center py-5 text-muted"><i class="bi bi-inbox fs-4 d-block mb-2"></i>Tidak ada data tanda tangan sesuai filter.</td></tr>`;
      if (getEl('ttdParticipantCount')) getEl('ttdParticipantCount').textContent = '0';
      return;
    }

    tbody.innerHTML = arr.map((g, i) => {
      const isComplete = isCompleteTtd(g);
      const statusBadge = isComplete
        ? '<span class="badge bg-success">✅ Lengkap</span>'
        : '<span class="badge bg-warning text-dark">⏳ Belum</span>';

      return `
      <tr>
        <td>${i + 1}</td>
        <td>
          <strong>${escapeHtml(g.peserta_nama)}</strong>
          <div class="small text-muted mt-1"><i class="bi bi-geo-alt-fill me-1"></i>${escapeHtml(g.lokasi_pkd || '-')}</div>
        </td>
        <td class="text-center">${renderTTDColumn(g.ketua_pc_hasTtd, g.ketua_pc_nama, g.ketua_pc_imgSrc, g.ketua_pc_driveId, g.ketua_pc_timestamp)}</td>
        <td class="text-center">${renderTTDColumn(g.sekretaris_hasTtd, g.sekretaris_nama, g.sekretaris_imgSrc, g.sekretaris_driveId, g.sekretaris_timestamp)}</td>
        <td class="text-center">${renderTTDColumn(g.instruktur_hasTtd, g.instruktur_nama, g.instruktur_imgSrc, g.instruktur_driveId, g.instruktur_timestamp)}</td>
        <td class="text-center">${statusBadge}</td>
        <td class="text-center">
          <button type="button" class="btn btn-sm btn-outline-info me-1" data-action="qr" data-nama="${escapeHtml(g.peserta_nama)}" title="QR TTD"><i class="bi bi-qr-code"></i></button>
          <button type="button" class="btn btn-sm btn-outline-danger" data-action="delete" data-nama="${escapeHtml(g.peserta_nama)}" title="Hapus TTD"><i class="bi bi-trash"></i></button>
        </td>
      </tr>`;
    }).join('');

    if (getEl('ttdParticipantCount')) getEl('ttdParticipantCount').textContent = arr.length;
  } catch (err) {
    console.error('[TandaTanganView] Gagal render tabel:', err);
  }
}

// ============================================================
//   HANDLER: REFRESH — NON-BLOCKING PASSWORD
// ============================================================
async function handleRefresh(e) {
  const restore = setBtnLoading(e.currentTarget, true);
  try {
    ctx.state.retryCount = 0;
    ctx.state.pesertaWaitRetryCount = 0;
    await AdminModule.loadAllData(true);
    refreshFromCache();
    await loadSignatureQueue(true);

    loadPasswordStatus(true).catch(() => {});

    showToast('Data berhasil diperbarui', 'success');
  } catch (err) {
    showToast(`❌ ${err.message}`, 'error');
  } finally {
    restore();
  }
}

// ============================================================
//   MODAL HELPERS
// ============================================================
function showModalSafe(modalEl) {
  if (!modalEl) return;
  try {
    if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
      const modal = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl, { backdrop: 'static', keyboard: false });
      modal.show();
      return;
    }
  } catch (e) {
    console.warn('Bootstrap modal fallback:', e.message);
  }

  modalEl.style.display = 'block';
  modalEl.style.backgroundColor = 'rgba(0,0,0,0.5)';
  modalEl.style.zIndex = '99999';
  modalEl.classList.add('show');
  modalEl.setAttribute('aria-hidden', 'false');
  document.body.classList.add('modal-open');

  if (!document.querySelector('.modal-backdrop')) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop fade show';
    backdrop.style.zIndex = '99998';
    document.body.appendChild(backdrop);
  }
}

function hideModalSafe(modalEl) {
  if (!modalEl) return;
  try {
    if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
      bootstrap.Modal.getInstance(modalEl)?.hide();
      return;
    }
  } catch (e) { /* fallback */ }

  modalEl.style.display = 'none';
  modalEl.classList.remove('show');
  modalEl.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('modal-open');
  document.querySelectorAll('.modal-backdrop').forEach(el => el.remove());
}

// ============================================================
//   MODAL: QR TTD
// ============================================================
function showQRGroup(pesertaNama) {
  if (!pesertaNama) return;

  ensureDOM();
  ctx.state.qrRoleCanvases = {};
  ctx.state.qrSertifikatCanvas = null;

  const titleEl = getEl('qrPesertaNama');
  if (titleEl) titleEl.textContent = pesertaNama;

  const targetKey = normalizeKey(pesertaNama);
  const grouped = ctx.state.grouped.find(g => normalizeKey(g.peserta_nama) === targetKey);

  const data = grouped || emptyGroup(pesertaNama, '', '—');

  try {
    renderQRRoleCards(data);
    renderQRSertifikat(data).catch(err => console.warn('[QR] Sertifikat Error:', err));
  } catch (err) {
    console.error('[QR] Gagal render konten:', err);
  }

  showModalSafe(getEl('qrModal'));
}

function renderQRRoleCards(grouped) {
  const container = getEl('qrRoleContainer');
  if (!container) return;

  const baseUrl = window.location.origin + BASE_PATH;
  const certList = AdminModule.getSertifikatList() || [];
  const cert = certList.find(c =>
    normalizeKey(c.nama_peserta) === normalizeKey(grouped.peserta_nama)
  );
  const nomorSertifikat = (cert && cert.nomor_sertifikat) ? cert.nomor_sertifikat : '';

  const roles = [
    { key: 'ketua_pc', label: 'Ketua PC', icon: 'bi-shield-fill-check', color: '#2563eb', hasTtd: grouped.ketua_pc_hasTtd, nama: grouped.ketua_pc_nama, timestamp: grouped.ketua_pc_timestamp },
    { key: 'sekretaris', label: 'Sekretaris', icon: 'bi-journal-text', color: '#16a34a', hasTtd: grouped.sekretaris_hasTtd, nama: grouped.sekretaris_nama, timestamp: grouped.sekretaris_timestamp },
    { key: 'instruktur', label: 'Instruktur', icon: 'bi-mortarboard-fill', color: '#7c3aed', hasTtd: grouped.instruktur_hasTtd, nama: grouped.instruktur_nama, timestamp: grouped.instruktur_timestamp },
  ];

  let html = '';

  roles.forEach(role => {
    if (!role.hasTtd) {
      html += `
        <div class="col-md-4">
          <div class="border rounded-4 p-3 text-center bg-light h-100" style="border-color:#e2e8f0 !important;">
            <div class="mb-2"><span class="badge" style="background:${role.color};"><i class="bi ${role.icon} me-1"></i>${role.label}</span></div>
            <div class="d-flex justify-content-center align-items-center" style="height:140px;">
              <div class="text-muted small text-center"><i class="bi bi-hourglass-split fs-3 d-block mb-2"></i>Belum menandatangani</div>
            </div>
            <div class="text-muted small">—</div>
          </div>
        </div>`;
      return;
    }

    const params = new URLSearchParams({ role: role.key, nama: grouped.peserta_nama || '' });
    if (nomorSertifikat) params.set('nomor', nomorSertifikat);
    const verifyUrl = `${baseUrl}verifikasi_qr.html?${params.toString()}`;

    html += `
      <div class="col-md-4">
        <div class="border rounded-4 p-3 text-center bg-white h-100" style="border-color:${role.color}33 !important;">
          <div class="mb-2"><span class="badge" style="background:${role.color};"><i class="bi ${role.icon} me-1"></i>${role.label}</span></div>
          <div id="qrRole-${role.key}" class="d-flex justify-content-center mb-2" data-role="${role.key}" data-url="${escapeHtml(verifyUrl)}"></div>
          <div class="fw-semibold small mb-1">${escapeHtml(role.nama || '-')}</div>
          <div class="text-muted" style="font-size:0.7rem;">${escapeHtml(role.timestamp ? formatDateTimeID(role.timestamp) : '')}</div>
          <div class="d-flex gap-1 justify-content-center mt-2 flex-wrap">
            <button type="button" class="btn btn-sm btn-outline-primary rounded-pill px-2 py-0" style="font-size:0.72rem;" data-download-role-qr="${role.key}"><i class="bi bi-download"></i> QR</button>
            <a href="${escapeHtml(verifyUrl)}" target="_blank" rel="noopener" class="btn btn-sm btn-outline-secondary rounded-pill px-2 py-0" style="font-size:0.72rem;"><i class="bi bi-box-arrow-up-right"></i></a>
          </div>
        </div>
      </div>`;
  });

  container.innerHTML = html;

  roles.forEach(role => {
    if (!role.hasTtd) return;
    const cardEl = container.querySelector(`#qrRole-${role.key}`);
    if (!cardEl) return;
    try {
      const canvas = generateQRCanvas(cardEl.dataset.url, { cellSize: 4, margin: 10, maxWidth: 160 });
      cardEl.innerHTML = '';
      cardEl.appendChild(canvas);
      ctx.state.qrRoleCanvases[role.key] = canvas;
    } catch (err) {
      console.warn('[TandaTanganView] QR role error:', err);
    }
  });

  container.querySelectorAll('[data-download-role-qr]').forEach(btn => {
    btn.addEventListener('click', () => {
      const roleKey = btn.dataset.downloadRoleQr;
      const canvas = ctx.state.qrRoleCanvases[roleKey];
      const role = roles.find(r => r.key === roleKey);
      if (!canvas || typeof canvas.toDataURL !== 'function') {
        showToast('QR belum siap', 'warning');
        return;
      }
      const safeRole = safeFileName(role.label || roleKey);
      const safeNama = safeFileName(grouped.peserta_nama || 'peserta');
      downloadCanvasAsPNG(canvas, `QR_${safeRole}_${safeNama}.png`);
      showToast(`QR ${role.label} diunduh`, 'success');
    });
  });
}

async function renderQRSertifikat(grouped) {
  const sectionEl = getEl('qrSertifikatSection');
  const incompleteEl = getEl('qrIncompleteSection');
  if (!sectionEl || !incompleteEl) return;

  if (!isCompleteTtd(grouped)) {
    sectionEl.style.display = 'none';
    incompleteEl.style.display = 'block';
    return;
  }

  sectionEl.style.display = 'block';
  incompleteEl.style.display = 'none';

  const targetKey = normalizeKey(grouped.peserta_nama);
  let certList = AdminModule.getSertifikatList() || [];
  let cert = certList.find(c => normalizeKey(c.nama_peserta) === targetKey);

  if (!cert || !cert.nomor_sertifikat) {
    try {
      const res = await withTimeout(
        callApi('getUploadedCertificates', {}, 'GET'),
        CERT_FETCH_TIMEOUT_MS,
        'GetCertificates'
      );
      let list = [];
      if (Array.isArray(res)) list = res;
      else if (res && Array.isArray(res.data)) list = res.data;
      else if (res && res.data && Array.isArray(res.data.list)) list = res.data.list;
      cert = list.find(c => normalizeKey(c.nama_peserta) === targetKey);
    } catch (e) {
      console.warn('[TandaTanganView] Fetch cert error:', e);
    }
  }

  const baseUrl = window.location.origin + BASE_PATH;
  let qrUrl = '', nomorSertifikat = '', tanggalTerbit = '', pdfUrl = '';

  if (cert && cert.nomor_sertifikat) {
    nomorSertifikat = cert.nomor_sertifikat;
    tanggalTerbit = cert.createdAt || '';
    pdfUrl = cert.pdf_url || '';
    qrUrl = `${baseUrl}verifikasi_qr.html?nomor=${encodeURIComponent(cert.nomor_sertifikat)}`;
  } else {
    qrUrl = `${baseUrl}verifikasi.html`;
  }

  const qrContainer = getEl('qrSertifikatContainer');
  if (qrContainer) {
    qrContainer.innerHTML = '';
    try {
      const canvas = generateQRCanvas(qrUrl, { cellSize: 5, margin: 12, maxWidth: 200 });
      qrContainer.appendChild(canvas);
      ctx.state.qrSertifikatCanvas = canvas;
    } catch (err) {
      console.warn('[TandaTanganView] QR sertifikat error:', err);
    }
  }

  const setText = (id, val) => {
    const el = getEl(id);
    if (el) el.textContent = val;
  };
  setText('qrSertifikatNomor', nomorSertifikat ? `Nomor: ${nomorSertifikat}` : 'Belum digenerate');
  setText('qrSertNama', grouped.peserta_nama || '-');
  setText('qrSertNomor', nomorSertifikat || '(Belum digenerate)');
  setText('qrSertTanggal', tanggalTerbit ? formatDateTimeID(tanggalTerbit) : '—');

  const pdfLink = getEl('qrSertPdfLink');
  const pdfEmpty = getEl('qrSertPdfEmpty');
  if (pdfLink && pdfEmpty) {
    if (pdfUrl) {
      pdfLink.href = pdfUrl;
      pdfLink.classList.remove('d-none');
      pdfEmpty.classList.add('d-none');
    } else {
      pdfLink.classList.add('d-none');
      pdfEmpty.classList.remove('d-none');
    }
  }

  const openLink = getEl('openQrSertifikatLink');
  if (openLink) openLink.href = qrUrl;
}

function generateQRCanvas(url, opts = {}) {
  if (typeof qrcode !== 'function') {
    const txt = document.createElement('span');
    txt.className = 'text-danger small';
    txt.textContent = 'Library QR Missing';
    return txt;
  }

  const cellSize = opts.cellSize || 5;
  const margin = opts.margin || 12;
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const moduleCount = qr.getModuleCount();
  const size = moduleCount * cellSize + margin * 2;

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const c2d = canvas.getContext('2d');
  c2d.fillStyle = '#ffffff';
  c2d.fillRect(0, 0, size, size);

  for (let r = 0; r < moduleCount; r++) {
    for (let c = 0; c < moduleCount; c++) {
      if (qr.isDark(r, c)) {
        c2d.fillStyle = '#000000';
        c2d.fillRect(margin + c * cellSize, margin + r * cellSize, cellSize, cellSize);
      }
    }
  }

  canvas.style.border = '1px solid #e2e8f0';
  canvas.style.borderRadius = '8px';
  canvas.style.padding = '6px';
  canvas.style.background = '#fff';
  canvas.style.maxWidth = (opts.maxWidth || 200) + 'px';
  canvas.style.width = '100%';
  return canvas;
}

function downloadCanvasAsPNG(canvas, fileName) {
  if (!canvas || typeof canvas.toDataURL !== 'function') return false;
  try {
    const link = document.createElement('a');
    link.download = fileName || `qr_${Date.now()}.png`;
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch (e) {
    console.warn('[TandaTanganView] downloadCanvas error:', e);
    return false;
  }
}

function downloadQRSertifikat() {
  const canvas = ctx.state.qrSertifikatCanvas;
  if (!canvas) {
    showToast('QR sertifikat belum tersedia', 'warning');
    return;
  }
  const namaPeserta = safeFileName(getEl('qrPesertaNama')?.textContent || 'peserta');
  if (downloadCanvasAsPNG(canvas, `QR_Sertifikat_${namaPeserta}.png`)) {
    showToast('QR sertifikat berhasil diunduh', 'success');
  } else {
    showToast('Gagal unduh QR', 'error');
  }
}

// ============================================================
//   MODAL: DELETE CONFIRM
// ============================================================
function confirmDelete(pesertaNama) {
  ensureDOM();
  ctx.state.deleteTarget = pesertaNama;
  const el = getEl('deleteTargetName');
  if (el) el.textContent = pesertaNama;
  showModalSafe(getEl('deleteConfirmModal'));
}

async function executeDelete(e) {
  const target = ctx.state.deleteTarget;
  if (!target || ctx.saving) return;

  ctx.saving = true;
  const restore = setBtnLoading(e.currentTarget, true);

  try {
    const res = await withTimeout(
      callApi('deleteDigitalApprovalByPeserta', { peserta_nama: target }, 'POST'),
      QUEUE_TIMEOUT_MS,
      'DeleteDigitalApproval'
    );
    if (res && res.success) {
      hideModalSafe(getEl('deleteConfirmModal'));
      ctx.state.deleteTarget = null;
      showToast(`TTD "${target}" dihapus`, 'success');

      await AdminModule.loadAllData(true);
      refreshFromCache();
      ctx.state.retryCount = 0;
      await loadSignatureQueue(true);
    } else {
      showToast(`❌ ${res?.error || 'Gagal hapus'}`, 'error');
    }
  } catch (err) {
    showToast(`❌ ${err.message}`, 'error');
  } finally {
    ctx.saving = false;
    restore();
  }
}

// ============================================================
//   PASSWORD STATUS — CACHE + RETRY + NON-BLOCKING
// ============================================================
function applyPasswordCache() {
  const cache = readPwCache();
  if (!cache) return;

  Object.keys(ROLE_STATUS_MAP).forEach(r => {
    const el = getEl(ROLE_STATUS_MAP[r]);
    if (!el) return;
    const configured = !!cache[r];
    el.textContent = configured ? '✅ Tersimpan' : '⚠ Belum diset';
    el.className = configured ? 'text-success ms-2' : 'text-warning ms-2';
  });
}

function extractPasswordPayload(res) {
  if (!res || typeof res !== 'object') return null;

  const candidates = [];
  if (res.data && typeof res.data === 'object') candidates.push(res.data);
  if (res.passwords && typeof res.passwords === 'object') candidates.push(res.passwords);
  if (res.signPasswords && typeof res.signPasswords === 'object') candidates.push(res.signPasswords);
  if (res.data?.passwords && typeof res.data.passwords === 'object') candidates.push(res.data.passwords);
  if (res.data?.signPasswords && typeof res.data.signPasswords === 'object') candidates.push(res.data.signPasswords);
  candidates.push(res);

  for (const payload of candidates) {
    if (!payload || typeof payload !== 'object') continue;

    const hasRoleKey = ROLE_ORDER.some(r => payload[r] !== undefined);
    const hasConfigured = payload.configured && typeof payload.configured === 'object';
    if (!hasRoleKey && !hasConfigured) continue;

    const out = {};
    ROLE_ORDER.forEach(r => {
      let val = payload[r];
      if (val === undefined && hasConfigured) val = payload.configured[r];
      if (val === undefined) {
        out[r] = false;
        return;
      }
      if (val && typeof val === 'object') {
        out[r] = !!(val.configured ?? val.is_set ?? val.isSet ?? val.exists ?? val.status);
      } else if (typeof val === 'string') {
        const lower = val.toLowerCase();
        out[r] = !(lower === '' || lower === 'false' || lower === '0' || lower === 'no' || lower === 'unset');
      } else {
        out[r] = !!val;
      }
    });
    return out;
  }
  return null;
}

function renderPasswordStatus(statusMap, opts = {}) {
  const { cached = false, error = false } = opts;
  Object.keys(ROLE_STATUS_MAP).forEach(r => {
    const el = getEl(ROLE_STATUS_MAP[r]);
    if (!el) return;

    const configured = !!statusMap[r];
    if (error && !cached) {
      el.textContent = '⚠ Gagal cek (klik)';
      el.className = 'text-muted ms-2';
    } else {
      el.textContent = configured ? '✅ Tersimpan' : '⚠ Belum diset';
      el.className = configured ? 'text-success ms-2' : 'text-warning ms-2';
    }
    if (cached) el.title = 'Status dari cache (klik untuk cek ulang)';
    else if (error) el.title = 'Klik untuk coba cek ulang';
    else el.title = 'Klik untuk cek ulang status password';
  });
}

async function loadPasswordStatus(force = false) {
  if (ctx.state.isLoadingPassword) {
    console.log('[TandaTanganView] loadPasswordStatus: already loading, skip');
    return;
  }

  ctx.state.isLoadingPassword = true;

  if (ctx.state.pwRetryTimer) {
    clearTimeout(ctx.state.pwRetryTimer);
    ctx.state.pwRetryTimer = null;
  }

  let payload = null;
  let apiError = null;

  try {
    const res = await withTimeout(
      callApi('getSignPasswords', {}, 'GET'),
      PASSWORD_TIMEOUT_MS,
      'GetSignPasswords'
    );

    console.log('[TandaTanganView] getSignPasswords response:', res);

    payload = extractPasswordPayload(res);
    if (payload) {
      writePwCache(payload);
      renderPasswordStatus(payload);
      ctx.state.pwRetryCount = 0;
    } else if (res && res.success === true) {
      const empty = { ketua_pc: false, sekretaris: false, instruktur: false };
      writePwCache(empty);
      renderPasswordStatus(empty);
      ctx.state.pwRetryCount = 0;
    } else {
      apiError = (res && res.error) || 'Respons tidak dikenali';
    }
  } catch (e) {
    apiError = e.message || 'Timeout';
    console.warn('[TandaTanganView] loadPasswordStatus error:', apiError);
  } finally {
    ctx.state.isLoadingPassword = false;
  }

  if (!ctx.mounted) return;

  if (apiError) {
    const cache = readPwCache();
    if (cache) {
      renderPasswordStatus(cache, { cached: true });
    } else {
      renderPasswordStatus({ ketua_pc: false, sekretaris: false, instruktur: false }, { error: true });
    }

    if (ctx.state.pwRetryCount < PASSWORD_MAX_RETRY) {
      ctx.state.pwRetryCount++;
      const delay = 2000 * Math.pow(2, ctx.state.pwRetryCount - 1); // 2s, 4s, 8s
      console.log(`[TandaTanganView] Password status retry ${ctx.state.pwRetryCount}/${PASSWORD_MAX_RETRY} in ${delay}ms`);
      ctx.state.pwRetryTimer = setTimeout(() => {
        if (ctx.mounted) loadPasswordStatus();
      }, delay);
    } else {
      console.warn('[TandaTanganView] Password status max retry reached. Klik status untuk cek ulang.');
    }
  }
}

async function savePassword(role, btn) {
  if (ctx.saving) return;
  const input = getEl(ROLE_INPUT_MAP[role]);
  if (!input) return;

  const val = input.value.trim();
  if (val.length < 4) {
    showToast('Minimal 4 karakter', 'warning');
    return;
  }

  ctx.saving = true;
  const restore = setBtnLoading(btn, true);

  try {
    const res = await withTimeout(
      callApi('updateSignPassword', { role, newPassword: val }, 'POST'),
      PASSWORD_TIMEOUT_MS,
      'UpdateSignPassword'
    );

    const isSuccess = res && (res.success === true || res.updated === true || res.data?.updated === true);
    if (isSuccess) {
      showToast(`Password ${ROLE_LABELS[role] || ''} berhasil diubah`, 'success');
      input.value = '';

      const cache = readPwCache() || {};
      cache[role] = true;
      writePwCache(cache);
      renderPasswordStatus(cache);

      ctx.state.pwRetryCount = 0;
      loadPasswordStatus().catch(() => {});
    } else {
      const errMsg = (res && res.error) || extractHintFromResponse(res) || 'Gagal simpan password';
      showToast(`❌ ${errMsg}`, 'error');
    }
  } catch (err) {
    showToast(`❌ ${err.message}`, 'error');
  } finally {
    ctx.saving = false;
    restore();
  }
}

// ============================================================
//   EXPORT
// ============================================================
export default { mount, unmount };