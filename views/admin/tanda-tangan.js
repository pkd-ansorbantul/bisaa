// ============================================================
// VIEW: tanda-tangan.js — v46.0.0 ABSOLUTE FINAL
// Auto-Inject Filter & Modal | Tampil PKD di Bawah Nama | Anti-Stuck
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

const ROLE_LABELS = { ketua_pc: 'Ketua PC', sekretaris: 'Sekretaris', instruktur: 'Instruktur' };
const ROLE_ORDER = ['ketua_pc', 'sekretaris', 'instruktur'];
const ROLE_INPUT_MAP = { ketua_pc: 'passKetua', sekretaris: 'passSekretaris', instruktur: 'passInstruktur' };
const ROLE_STATUS_MAP = { ketua_pc: 'statusKetua', sekretaris: 'statusSekretaris', instruktur: 'statusInstruktur' };

const withTimeout = (promise, ms) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), ms))
]);

function normalizeKey(s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(); }
function getPesertaLokasi(p) { return String((p && (p.lokasi_pkd || p.utusan || p.angkatan)) || '').trim(); }

// ============================================================
// 🛡️ AUTO-INJECT DOM (MODAL & FILTER)
// ============================================================
const MODAL_QR_HTML = `
<div class="modal fade" id="qrModal" tabindex="-1" data-bs-backdrop="static" aria-labelledby="qrModalLabel" aria-hidden="true">
  <div class="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
    <div class="modal-content border-0 shadow-lg">
      <div class="modal-header bg-info text-white border-0 rounded-top-4">
        <h5 class="modal-title" id="qrModalLabel">
          <i class="bi bi-qr-code me-2"></i>QR Tanda Tangan Digital — <span id="qrPesertaNama">—</span>
        </h5>
        <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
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
<div class="modal fade" id="deleteConfirmModal" tabindex="-1" data-bs-backdrop="static">
  <div class="modal-dialog modal-dialog-centered">
    <div class="modal-content border-0 shadow-lg">
      <div class="modal-header bg-danger text-white border-0 rounded-top-4">
        <h5 class="modal-title"><i class="bi bi-exclamation-triangle me-2"></i>Konfirmasi Hapus</h5>
        <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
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
  // 1. Inject Modal QR jika hilang
  if (!document.getElementById('qrModal')) {
    console.log('[DOM Injection] Membuat Modal QR...');
    const wrapper = document.createElement('div');
    wrapper.innerHTML = MODAL_QR_HTML.trim();
    document.body.appendChild(wrapper.firstElementChild);
    const dlBtn = document.getElementById('downloadQrSertifikatBtn');
    if (dlBtn) dlBtn.onclick = downloadQRSertifikat;
  }
  
  // 2. Inject Modal Hapus jika hilang
  if (!document.getElementById('deleteConfirmModal')) {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = MODAL_DELETE_HTML.trim();
    document.body.appendChild(wrapper.firstElementChild);
    const delBtn = document.getElementById('confirmDeleteBtn');
    if (delBtn) delBtn.onclick = executeDelete;
  }

  // 3. Inject Filter PKD di Rekap jika hilang
  if (!document.getElementById('filterRekapPkd')) {
    const table = document.getElementById('signatureTable');
    if (table) {
      const headerRow = table.closest('.card-body').querySelector('.d-flex.justify-content-between');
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
//   HELPER FUNCTIONS
// ============================================================
function groupApprovals(rawList, pesertaList = []) {
  const map = {};
  
  // Map Lokasi PKD dari data peserta
  const lokasiMap = {};
  (pesertaList || []).forEach(p => {
    if (p.nama_lengkap) {
      lokasiMap[p.nama_lengkap.toLowerCase()] = getPesertaLokasi(p) || '—';
    }
  });

  (rawList || []).forEach(row => {
    const peserta = String(row.peserta_nama || row.nama_peserta || '').trim();
    if (!peserta) return;
    
    const key = peserta.toLowerCase();
    if (!map[peserta]) {
      map[peserta] = { 
        peserta_nama: peserta, 
        lokasi_pkd: lokasiMap[key] || '—', 
        ketua_pc_nama: '', ketua_pc_driveId: '', ketua_pc_timestamp: '', 
        sekretaris_nama: '', sekretaris_driveId: '', sekretaris_timestamp: '', 
        instruktur_nama: '', instruktur_driveId: '', instruktur_timestamp: '' 
      };
    }
    const role = String(row.role || '').toLowerCase().trim();
    if (ROLE_ORDER.includes(role)) {
      map[peserta][`${role}_nama`] = row.nama || row.signer_name || '';
      map[peserta][`${role}_driveId`] = row.driveId || row.file_id || '';
      map[peserta][`${role}_timestamp`] = row.timestamp || row.approved_at || '';
    }
  });
  return Object.values(map);
}

function isCompleteTtd(g) { return !!(g.ketua_pc_driveId && g.sekretaris_driveId && g.instruktur_driveId); }

function renderTTDColumn(nama, driveId, timestamp) {
  if (!driveId) return '<span class="text-muted small">—</span>';
  const thumbUrl = `https://drive.google.com/thumbnail?id=${driveId}&sz=w150`;
  return `
    <div class="d-flex flex-column align-items-center">
      <img src="${thumbUrl}" class="border rounded mb-1" style="max-height:40px;max-width:100px;object-fit:contain;background:#fff;padding:2px;cursor:zoom-in;" data-preview-ttd="${driveId}" onerror="this.style.display='none'">
      <span class="small text-muted text-truncate" style="max-width:100px;">${escapeHtml(nama)}</span>
      <span class="text-muted" style="font-size:0.65rem;">${timestamp ? formatDateTimeID(timestamp) : ''}</span>
    </div>`;
}

// ============================================================
//   CONTEXT
// ============================================================
const ctx = createViewContext(
  { 
    grouped: [], searchQuery: '', rekapPkdFilter: '', deleteTarget: null, queueList: [], candidateList: [], 
    selectedQueueCandidateIds: new Set(), qrRoleCanvases: {}, qrSertifikatCanvas: null, 
    retryCount: 0, pollingTimer: null
  },
  { watchTypes: ['all', 'ttd'], onDataChange: () => { if (ctx.mounted) { refreshFromCache(); ctx.state.retryCount = 0; loadSignatureQueue(); } } }
);

export async function mount() {
  if (ctx.mounted) return unmount;
  ctx.mounted = true;
  ctx.saving = false;

  ensureDOM(); 

  Object.assign(ctx.state, { 
    grouped: [], searchQuery: '', rekapPkdFilter: '', deleteTarget: null, queueList: [], candidateList: [], 
    selectedQueueCandidateIds: new Set(), qrRoleCanvases: {}, qrSertifikatCanvas: null, retryCount: 0, pollingTimer: null
  });

  const signRow = getEl('signRoleCardsRow');
  if (signRow) {
    signRow.innerHTML = ROLE_ORDER.map((r, i) => {
      const colors = ['primary', 'warning', 'success'];
      const steps = ['Langkah 1 (Pertama)', 'Langkah 2', 'Langkah 3 (Terakhir)'];
      return `
      <div class="col-md-4">
        <div class="border rounded-4 p-3 h-100 bg-white">
          <div class="d-flex justify-content-between mb-2">
            <span class="badge bg-${colors[i]} ${i===1?'text-dark':''}">${steps[i]}</span>
            <span class="text-muted small">${ROLE_LABELS[r]}</span>
          </div>
          <button class="btn btn-outline-${colors[i]} w-100 rounded-pill mt-2" data-copy-role="${r}"><i class="bi bi-box-arrow-up-right me-1"></i> Buka Halaman</button>
        </div>
      </div>`;
    }).join('');
  }

  const cachedApprovals = AdminModule.getDigitalApprovals() || [];
  const pesertaList = AdminModule.getPesertaList() || [];
  ctx.state.grouped = groupApprovals(cachedApprovals, pesertaList);
  
  populateRekapPkdFilter(ctx.state.grouped);
  renderTable();

  bindEvents();
  await ctx.subscribeToData();
  
  loadSignatureQueue();
  loadPasswordStatus();
  
  return unmount;
}

export function unmount() {
  if (!ctx.mounted) return;
  ctx.mounted = false;
  if (ctx.state.pollingTimer) clearTimeout(ctx.state.pollingTimer);
  ctx.cleanup();
  cleanupBootstrapArtifacts();

  // Hapus modal dinamis jika kita yang membuatnya
  const qrM = document.getElementById('qrModal');
  if (qrM && qrM.getAttribute('data-dynamic') === 'true') qrM.remove();
  const delM = document.getElementById('deleteConfirmModal');
  if (delM && delM.getAttribute('data-dynamic') === 'true') delM.remove();
}

function refreshFromCache() {
  const pesertaList = AdminModule.getPesertaList() || [];
  ctx.state.grouped = groupApprovals(AdminModule.getDigitalApprovals() || [], pesertaList);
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
  grouped.forEach(g => { if (g.lokasi_pkd && g.lokasi_pkd !== '—') lokasiSet.add(g.lokasi_pkd); });
  
  const currentVal = selectEl.value;
  selectEl.innerHTML = '<option value="">Semua Lokasi PKD</option>' + 
    Array.from(lokasiSet).sort().map(loc => `<option value="${escapeHtml(loc)}">${escapeHtml(loc)}</option>`).join('');
    
  if (lokasiSet.has(currentVal)) selectEl.value = currentVal;
}

// ============================================================
//   EVENT BINDING
// ============================================================
function bindEvents() {
  ctx.on(getEl('searchInput'), 'input', debounce(e => { ctx.state.searchQuery = e.target.value; renderTable(); }, SEARCH_DEBOUNCE));
  
  ctx.on(getEl('filterRekapPkd'), 'change', (e) => {
    ctx.state.rekapPkdFilter = e.target.value;
    renderTable();
  });

  ctx.on(getEl('refreshBtn'), 'click', handleRefresh);
  
  ctx.on(getEl('adminClearQueueBtn'), 'click', handleClearQueue);
  ctx.on(getEl('adminSelectAllCandidatesBtn'), 'click', handleSelectAllCandidates);
  ctx.on(getEl('adminRefreshQueueBtn'), 'click', (e) => { const restore = setBtnLoading(e.currentTarget, true); ctx.state.retryCount = 0; loadSignatureQueue().finally(restore); });
  ctx.on(getEl('adminAddSelectedToQueueBtn'), 'click', handleAddSelectedToQueue);
  ctx.on(getEl('adminQueueSearchInput'), 'input', debounce(e => renderAdminCandidateList(e.target.value.toLowerCase()), SEARCH_DEBOUNCE));

  ctx.on(getEl('adminQueueLokasiFilter'), 'change', (e) => {
    const val = e.target.value;
    if (getEl('adminSelectByLokasiBtn')) getEl('adminSelectByLokasiBtn').disabled = !val;
    renderAdminCandidateList(getEl('adminQueueSearchInput')?.value.toLowerCase() || '');
  });

  ctx.on(getEl('adminSelectByLokasiBtn'), 'click', () => {
    const lokasi = getEl('adminQueueLokasiFilter')?.value;
    if (!lokasi) return;
    let count = 0;
    ctx.state.candidateList.forEach(p => {
      if (getPesertaLokasi(p).toLowerCase() === lokasi.toLowerCase()) { ctx.state.selectedQueueCandidateIds.add(String(p.id)); count++; }
    });
    renderAdminCandidateList(getEl('adminQueueSearchInput')?.value.toLowerCase() || '');
    showToast(`${count} peserta dipilih`, 'success');
  });

  ctx.on(getEl('adminCandidateList'), 'change', e => {
    const cb = e.target.closest('.queue-candidate-checkbox');
    if (!cb) return;
    cb.checked ? ctx.state.selectedQueueCandidateIds.add(String(cb.dataset.id)) : ctx.state.selectedQueueCandidateIds.delete(String(cb.dataset.id));
    updateAdminSelectedCount();
  });

  ctx.on(getEl('adminQueueList'), 'click', async e => {
    const btn = e.target.closest('[data-remove-queue]');
    if (!btn || !confirm(`Hapus "${btn.dataset.removeQueue}" dari queue?`)) return;
    try { await removeFromSignatureQueue(btn.dataset.removeQueue); loadSignatureQueue(); } catch (err) { showToast(err.message, 'error'); }
  });

  ctx.on(getEl('signRoleCardsRow'), 'click', e => {
    const btn = e.target.closest('[data-copy-role]');
    if (!btn) return;
    navigator.clipboard.writeText(`${window.location.origin}${BASE_PATH}sign_${btn.dataset.copyRole}.html`).then(() => showToast('Link disalin', 'success'));
  });

  ctx.on(document, 'click', e => {
    const btn = e.target.closest('[data-action]');
    if (btn) {
      e.preventDefault();
      const action = btn.dataset.action;
      const nama = btn.dataset.nama;
      if (action === 'qr') {
        showQRGroup(nama);
      } else if (action === 'delete') {
        confirmDelete(nama);
      }
      return;
    }

    const img = e.target.closest('[data-preview-ttd]');
    if (img) {
      window.open(`https://drive.google.com/file/d/${img.dataset.previewTtd}/view`, '_blank');
      return;
    }

    const toggleBtn = e.target.closest('[data-toggle-pass]');
    if (toggleBtn) {
      const input = getEl(toggleBtn.dataset.togglePass);
      if (input) {
        input.type = input.type === 'password' ? 'text' : 'password';
        toggleBtn.querySelector('i').className = input.type === 'password' ? 'bi bi-eye' : 'bi bi-eye-slash';
      }
      return;
    }

    const saveBtn = e.target.closest('[data-save-role]');
    if (saveBtn) {
      savePassword(saveBtn.dataset.saveRole, saveBtn);
      return;
    }
  });
}

// ============================================================
//   LOGIKA QUEUE (ANTI-STUCK)
// ============================================================
async function loadSignatureQueue() {
  const el = getEl('adminCandidateList');
  if (!el) return;

  if (ctx.state.pollingTimer) clearTimeout(ctx.state.pollingTimer);
  el.innerHTML = '<div class="col-12 text-center py-3 text-muted fw-bold"><i class="bi bi-hourglass-split me-2"></i>Menunggu data dari server...</div>';

  let queueData = [];
  try {
    const res = await withTimeout(getSignatureQueue(), 2000);
    if (res && res.success && res.data) queueData = res.data;
  } catch (e) {
    console.warn('[TandaTanganView] Timeout API Antrean.');
  }

  ctx.state.queueList = queueData;
  const queueSet = new Set(queueData.map(q => normalizeKey(q.peserta_nama)));
  const peserta = AdminModule.getPesertaList() || [];
  
  if (peserta.length === 0) {
    if (ctx.state.retryCount >= 20) {
      el.innerHTML = '<div class="col-12 text-center text-danger py-3 fw-bold"><i class="bi bi-exclamation-triangle me-1"></i>Gagal memuat data. Server terlalu lama merespons.</div>';
      return;
    }
    ctx.state.retryCount++;
    if (ctx.mounted) ctx.state.pollingTimer = setTimeout(loadSignatureQueue, 1000);
    return;
  }

  ctx.state.retryCount = 0;

  const candidates = peserta.filter(p => {
    const st = String(p.status || '').toLowerCase();
    if (st !== 'approved' && st !== 'active') return false;
    return !queueSet.has(normalizeKey(p.nama_lengkap));
  });

  ctx.state.candidateList = candidates;

  if (candidates.length === 0) {
    el.innerHTML = '<div class="col-12 text-center text-muted py-3">Semua peserta sudah ada di antrean atau TTD lengkap.</div>';
  } else {
    el.innerHTML = candidates.map(p => `
      <div class="col-md-6 col-lg-4">
        <label class="d-flex align-items-center gap-2 p-2 border rounded bg-light" style="cursor:pointer;">
          <input type="checkbox" class="form-check-input queue-candidate-checkbox" value="${escapeHtml(p.nama_lengkap)}" data-id="${p.id}" ${ctx.state.selectedQueueCandidateIds.has(String(p.id)) ? 'checked' : ''}>
          <div class="text-truncate fw-semibold small">${escapeHtml(p.nama_lengkap)}</div>
        </label>
      </div>
    `).join('');
  }
  
  populateAdminLokasiFilter(candidates);
  renderAdminQueueList();
  updateAdminQueueCount();
}

function populateAdminLokasiFilter(candidates) {
  const selectEl = getEl('adminQueueLokasiFilter');
  if (!selectEl) return;
  
  const lokasiSet = new Set();
  candidates.forEach(p => { const loc = getPesertaLokasi(p); if (loc) lokasiSet.add(loc); });
  
  const currentVal = selectEl.value;
  selectEl.innerHTML = '<option value="">Semua Lokasi PKD</option>' + 
    Array.from(lokasiSet).sort().map(loc => `<option value="${escapeHtml(loc)}">${escapeHtml(loc)}</option>`).join('');
    
  if (lokasiSet.has(currentVal)) selectEl.value = currentVal;
}

function renderAdminQueueList() {
  const el = getEl('adminQueueList');
  if (!el) return;
  if (ctx.state.queueList.length === 0) {
    return el.innerHTML = `<div class="alert alert-info small mb-0"><i class="bi bi-inbox me-1"></i>Belum ada peserta di queue.</div>`;
  }
  el.innerHTML = `<div class="d-flex flex-wrap gap-2">` + ctx.state.queueList.map(q => `
    <span class="badge bg-primary-subtle text-primary p-2" style="font-size:0.75rem;">
      ${escapeHtml(q.peserta_nama)} <button class="btn-close ms-1" style="font-size:0.5rem;" data-remove-queue="${escapeHtml(q.peserta_nama)}"></button>
    </span>
  `).join('') + `</div>`;
}

function renderAdminCandidateList(searchQuery = '') {
  const el = getEl('adminCandidateList');
  const countEl = getEl('adminCandidateCount');
  if (!el) return;
  
  const lokasiFilter = (getEl('adminQueueLokasiFilter')?.value || '').toLowerCase();
  let candidates = ctx.state.candidateList;
  
  if (lokasiFilter) candidates = candidates.filter(p => getPesertaLokasi(p).toLowerCase() === lokasiFilter);
  if (searchQuery) candidates = candidates.filter(p => String(p.nama_lengkap || '').toLowerCase().includes(searchQuery));
  
  if (countEl) countEl.textContent = candidates.length;

  if (candidates.length === 0) {
    el.innerHTML = `<div class="col-12"><div class="alert alert-success small mb-0"><i class="bi bi-check-circle me-1"></i>Tidak ada kandidat tersedia pada filter ini.</div></div>`;
    return;
  }
  
  el.innerHTML = candidates.map(p => `
    <div class="col-md-6 col-lg-4">
      <label class="d-flex align-items-center gap-2 p-2 border rounded bg-light" style="cursor:pointer;">
        <input type="checkbox" class="form-check-input queue-candidate-checkbox" value="${escapeHtml(p.nama_lengkap)}" data-id="${p.id}" ${ctx.state.selectedQueueCandidateIds.has(String(p.id)) ? 'checked' : ''}>
        <div style="min-width:0;flex:1;">
          <div class="fw-semibold small text-truncate">${escapeHtml(p.nama_lengkap)}</div>
          <div class="text-muted" style="font-size:0.7rem;">${escapeHtml(getPesertaLokasi(p) || '-')}</div>
        </div>
      </label>
    </div>
  `).join('');
  updateAdminSelectedCount();
}

function updateAdminQueueCount() {
  if (getEl('adminQueueCount')) getEl('adminQueueCount').textContent = `${ctx.state.queueList.length} di queue`;
  if (getEl('adminClearQueueBtn')) getEl('adminClearQueueBtn').disabled = ctx.state.queueList.length === 0;
}

function updateAdminSelectedCount() {
  if (getEl('adminSelectedCountBadge')) getEl('adminSelectedCountBadge').textContent = ctx.state.selectedQueueCandidateIds.size;
  if (getEl('adminAddSelectedToQueueBtn')) getEl('adminAddSelectedToQueueBtn').disabled = ctx.state.selectedQueueCandidateIds.size === 0;
}

async function handleAddSelectedToQueue(e) {
  const items = Array.from(ctx.state.selectedQueueCandidateIds).map(id => {
    const p = ctx.state.candidateList.find(x => String(x.id) === id);
    return p ? { peserta_nama: p.nama_lengkap, peserta_id: id } : null;
  }).filter(Boolean);
  if (!items.length) return;
  
  const restore = setBtnLoading(e.currentTarget, true);
  try {
    const res = await addBulkToSignatureQueue(items, 'admin');
    if (res.success) { ctx.state.selectedQueueCandidateIds.clear(); loadSignatureQueue(); showToast(`${res.added || items.length} ditambahkan`, 'success'); }
  } finally { restore(); }
}

async function handleClearQueue() {
  if (!confirm('Kosongkan seluruh antrian?')) return;
  await clearSignatureQueue(); loadSignatureQueue();
}

function handleSelectAllCandidates() {
  const all = ctx.state.candidateList.every(p => ctx.state.selectedQueueCandidateIds.has(String(p.id)));
  ctx.state.selectedQueueCandidateIds.clear();
  if (!all) ctx.state.candidateList.forEach(p => ctx.state.selectedQueueCandidateIds.add(String(p.id)));
  renderAdminCandidateList(getEl('adminQueueSearchInput')?.value.toLowerCase() || '');
}

// ============================================================
//   LOGIKA TABEL REKAP (TAMPILKAN LOKASI DI BAWAH NAMA)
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
      arr = arr.filter(g => String(g.peserta_nama).toLowerCase().includes(ctx.state.searchQuery.toLowerCase()));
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
          <!-- ⭐ TAMPILKAN LOKASI PKD DI BAWAH NAMA -->
          <div class="small text-muted mt-1"><i class="bi bi-geo-alt-fill me-1"></i>${escapeHtml(g.lokasi_pkd || '-')}</div>
        </td>
        <td class="text-center">${renderTTDColumn(g.ketua_pc_nama, g.ketua_pc_driveId, g.ketua_pc_timestamp)}</td>
        <td class="text-center">${renderTTDColumn(g.sekretaris_nama, g.sekretaris_driveId, g.sekretaris_timestamp)}</td>
        <td class="text-center">${renderTTDColumn(g.instruktur_nama, g.instruktur_driveId, g.instruktur_timestamp)}</td>
        <td class="text-center">${statusBadge}</td>
        <td class="text-center">
          <button class="btn btn-sm btn-outline-info me-1" data-action="qr" data-nama="${escapeHtml(g.peserta_nama)}" title="QR TTD"><i class="bi bi-qr-code"></i></button>
          <button class="btn btn-sm btn-outline-danger" data-action="delete" data-nama="${escapeHtml(g.peserta_nama)}" title="Hapus TTD"><i class="bi bi-trash"></i></button>
        </td>
      </tr>`;
    }).join('');
    
    if (getEl('ttdParticipantCount')) getEl('ttdParticipantCount').textContent = arr.length;

  } catch (err) {
    console.error('[TandaTanganView] Gagal render tabel:', err);
  }
}

async function handleRefresh(e) {
  const restore = setBtnLoading(e.currentTarget, true);
  await AdminModule.loadAllData(true); 
  refreshFromCache(); 
  ctx.state.retryCount = 0;
  await loadSignatureQueue(); 
  restore();
}

// ============================================================
//   MODAL QR & HAPUS (FORCE SHOW & FALLBACK)
// ============================================================
function showQRGroup(pesertaNama) {
  if (!pesertaNama) return;
  
  ensureDOM(); 

  ctx.state.qrRoleCanvases = {};
  ctx.state.qrSertifikatCanvas = null;

  const titleEl = getEl('qrPesertaNama');
  if (titleEl) titleEl.textContent = pesertaNama;

  const grouped = ctx.state.grouped.find(g => String(g.peserta_nama).toLowerCase() === String(pesertaNama).toLowerCase());
  
  const data = grouped || {
    peserta_nama: pesertaNama, ketua_pc_nama: '-', ketua_pc_driveId: '', ketua_pc_timestamp: '',
    sekretaris_nama: '-', sekretaris_driveId: '', sekretaris_timestamp: '',
    instruktur_nama: '-', instruktur_driveId: '', instruktur_timestamp: ''
  };

  try {
    renderQRRoleCards(data);
    renderQRSertifikat(data).catch(err => console.warn('[QR] Sertifikat Error:', err));
  } catch (err) {
    console.error('[QR] Gagal render konten:', err);
  }

  const modalEl = getEl('qrModal');
  if (modalEl) {
    try {
      if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        let modal = bootstrap.Modal.getInstance(modalEl);
        if (!modal) modal = new bootstrap.Modal(modalEl, { backdrop: 'static', keyboard: false });
        modal.show();
      } else {
        throw new Error('Bootstrap tidak terdeteksi');
      }
    } catch (e) {
      console.warn('⚠️ Bootstrap gagal, memaksa modal via CSS manual:', e.message);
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
  }
}

function renderQRRoleCards(grouped) {
  const container = getEl('qrRoleContainer');
  if (!container) return;

  const baseUrl = window.location.origin + BASE_PATH;
  const certList = AdminModule.getSertifikatList() || [];
  const cert = certList.find(c => String(c.nama_peserta || '').toLowerCase() === String(grouped.peserta_nama).toLowerCase());
  const nomorSertifikat = (cert && cert.nomor_sertifikat) ? cert.nomor_sertifikat : '';

  const roles = [
    { key: 'ketua_pc', label: 'Ketua PC', icon: 'bi-shield-fill-check', color: '#2563eb', nama: grouped.ketua_pc_nama, driveId: grouped.ketua_pc_driveId, timestamp: grouped.ketua_pc_timestamp },
    { key: 'sekretaris', label: 'Sekretaris', icon: 'bi-journal-text', color: '#16a34a', nama: grouped.sekretaris_nama, driveId: grouped.sekretaris_driveId, timestamp: grouped.sekretaris_timestamp },
    { key: 'instruktur', label: 'Instruktur', icon: 'bi-mortarboard-fill', color: '#7c3aed', nama: grouped.instruktur_nama, driveId: grouped.instruktur_driveId, timestamp: grouped.instruktur_timestamp },
  ];

  let html = '';

  roles.forEach(role => {
    const hasTtd = role.driveId && String(role.driveId).trim() !== '';

    if (!hasTtd) {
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
    if (!role.driveId || String(role.driveId).trim() === '') return;
    const cardEl = container.querySelector(`#qrRole-${role.key}`);
    if (!cardEl) return;
    const verifyUrl = cardEl.dataset.url;
    try {
      const canvas = generateQRCanvas(verifyUrl, { cellSize: 4, margin: 10, maxWidth: 160 });
      cardEl.innerHTML = '';
      cardEl.appendChild(canvas);
      ctx.state.qrRoleCanvases[role.key] = canvas;
    } catch (err) { console.warn('[TandaTanganView] QR role error:', err); }
  });

  container.querySelectorAll('[data-download-role-qr]').forEach(btn => {
    btn.addEventListener('click', () => {
      const roleKey = btn.dataset.downloadRoleQr;
      const canvas = ctx.state.qrRoleCanvases[roleKey];
      const role = roles.find(r => r.key === roleKey);
      if (!canvas) { showToast('QR belum siap', 'warning'); return; }

      const safeRole = (role.label || roleKey).replace(/\s+/g, '_');
      const safeNama = String(grouped.peserta_nama || 'peserta').replace(/\s+/g, '_');
      downloadCanvasAsPNG(canvas, `QR_${safeRole}_${safeNama}.png`);
      showToast(`QR ${role.label} diunduh`, 'success');
    });
  });
}

async function renderQRSertifikat(grouped) {
  const sectionEl = getEl('qrSertifikatSection');
  const incompleteEl = getEl('qrIncompleteSection');
  if (!sectionEl || !incompleteEl) return;

  const isComplete = isCompleteTtd(grouped);

  if (!isComplete) {
    sectionEl.style.display = 'none';
    if (incompleteEl) incompleteEl.style.display = 'block';
    return;
  }

  sectionEl.style.display = 'block';
  if (incompleteEl) incompleteEl.style.display = 'none';

  let certList = AdminModule.getSertifikatList() || [];
  let cert = certList.find(c => String(c.nama_peserta || '').toLowerCase() === String(grouped.peserta_nama).toLowerCase());

  if (!cert || !cert.nomor_sertifikat) {
    try {
      const res = await callApi('getUploadedCertificates', {}, 'GET');
      const list = (res && res.data) ? res.data : (Array.isArray(res) ? res : []);
      cert = list.find(c => String(c.nama_peserta || '').toLowerCase() === String(grouped.peserta_nama).toLowerCase());
    } catch (e) { console.warn('[TandaTanganView] Fetch cert error:', e); }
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
    } catch (err) { console.warn('[TandaTanganView] QR sertifikat error:', err); }
  }

  const setText = (id, val) => { const el = getEl(id); if (el) el.textContent = val; };
  setText('qrSertifikatNomor', nomorSertifikat ? `Nomor: ${nomorSertifikat}` : 'Belum digenerate');
  setText('qrSertNama', grouped.peserta_nama || '-');
  setText('qrSertNomor', nomorSertifikat || '(Belum digenerate)');
  setText('qrSertTanggal', tanggalTerbit ? formatDateTimeID(tanggalTerbit) : '—');

  const pdfLink = getEl('qrSertPdfLink');
  const pdfEmpty = getEl('qrSertPdfEmpty');
  if (pdfLink && pdfEmpty) {
    if (pdfUrl) { pdfLink.href = pdfUrl; pdfLink.classList.remove('d-none'); pdfEmpty.classList.add('d-none'); }
    else { pdfLink.classList.add('d-none'); pdfEmpty.classList.remove('d-none'); }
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
  } catch (e) { console.warn('[TandaTanganView] downloadCanvas error:', e); return false; }
}

function downloadQRSertifikat() {
  const canvas = ctx.state.qrSertifikatCanvas;
  if (!canvas) { showToast('QR sertifikat belum tersedia', 'warning'); return; }
  const namaPeserta = (getEl('qrPesertaNama')?.textContent || 'peserta').replace(/\s+/g, '_');
  if (downloadCanvasAsPNG(canvas, `QR_Sertifikat_${namaPeserta}.png`)) {
    showToast('QR sertifikat berhasil diunduh', 'success');
  } else {
    showToast('Gagal unduh QR', 'error');
  }
}

function confirmDelete(pesertaNama) {
  ensureDOM();
  ctx.state.deleteTarget = pesertaNama;
  const el = getEl('deleteTargetName');
  if (el) el.textContent = pesertaNama;
  
  const modalEl = getEl('deleteConfirmModal');
  if (modalEl) {
    try {
      if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        const bModal = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
        bModal.show();
      } else {
        throw new Error('Bootstrap missing');
      }
    } catch(e) {
      modalEl.style.display = 'block';
      modalEl.style.backgroundColor = 'rgba(0,0,0,0.5)';
      modalEl.style.zIndex = '99999';
      modalEl.classList.add('show');
      document.body.classList.add('modal-open');
    }
  }
}

async function executeDelete(e) {
  const restore = setBtnLoading(e.currentTarget, true);
  try {
    const res = await callApi('deleteDigitalApprovalByPeserta', { peserta_nama: ctx.state.deleteTarget }, 'POST');
    if (res.success) { 
      const modal = getEl('deleteConfirmModal');
      if (modal) {
        if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
          bootstrap.Modal.getInstance(modal)?.hide();
        } else {
          modal.style.display = 'none';
          modal.classList.remove('show');
        }
      }
      await AdminModule.loadAllData(true); 
      refreshFromCache(); 
      loadSignatureQueue(); 
    }
  } finally { restore(); }
}

async function loadPasswordStatus() {
  try {
    const res = await callApi('getSignPasswords', {}, 'GET');
    if (res.success && res.data) {
      Object.keys(ROLE_STATUS_MAP).forEach(r => {
        const el = getEl(ROLE_STATUS_MAP[r]);
        if (el) { el.textContent = res.data[r] ? '✅ Tersimpan' : '⚠ Belum diset'; el.className = res.data[r] ? 'text-success ms-2' : 'text-warning ms-2'; }
      });
    }
  } catch (e) {}
}

async function savePassword(role, btn) {
  const input = getEl(ROLE_INPUT_MAP[role]);
  if (!input) return;
  if (input.value.length < 4) return showToast('Minimal 4 karakter', 'warning');
  const restore = setBtnLoading(btn, true);
  try {
    const res = await callApi('updateSignPassword', { role, newPassword: input.value.trim() }, 'POST');
    if (res.success) { showToast('Password diubah', 'success'); input.value = ''; loadPasswordStatus(); }
  } finally { restore(); }
}

export default { mount, unmount };